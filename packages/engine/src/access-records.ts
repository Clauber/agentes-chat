import {
  and,
  asc,
  type Database,
  desc,
  type Executor,
  eq,
  gt,
  gte,
  lt,
  ne,
  notInArray,
  rowsOf,
  schema,
  sql,
} from "@agenteschat/db";
import { openAccessAddress, sealAccessAddress } from "./crypto";
import { emailLocale, queueEmail } from "./email";
import { isRefusedValue } from "./errors";
import { type NotificationDeps, notify } from "./notifications";
import { recordAccessViewed } from "./operator-events";

/**
 * From where and with what each account was used (ADR 0353). A signed-in request only notes itself in this process's
 * memory (`noteAccess`); once a minute one statement writes what is new (`writeAccess`), so no request waits for a query
 * and none is added per request. A sign-in is written as it happens (`recordSignIn`).
 */

const { accessRecords, organizationMembers, organizationSettings, sessions, users } = schema;
type AccessWay = schema.AccessWay;
type AccessClient = schema.AccessClient;

const DAY_MS = 86_400_000;
/** How often a use already on record is written again: only its last time moved. */
export const ACCESS_REWRITE_MS = 15 * 60_000;
/** Rows an account may add in a day by one way (`used`, `failed`): a client that changes what it says of itself stops there. */
export const ACCESS_ROWS_A_DAY = 500;
const WRITE_BATCH = 1000;
/** Whole characters: an app names itself, and half of one is refused by Postgres. */
const PROGRAM_CHARS = 80;
/** Your account's `?account=` that opens the recent sign-ins (mirrored in packages/client notifications.ts). */
const RECENT_SIGN_INS_OPEN = "sign-ins";

/** Where a request came from and what made it. */
export interface AccessFrom {
  address: string | null;
  client: AccessClient;
  program: string | null;
  os: string | null;
  country: string | null;
}

type Program = Pick<AccessFrom, "client" | "program" | "os">;

interface AccessUse extends AccessFrom {
  userId: string;
  day: string;
  firstAt: number;
  lastAt: number;
  writtenAt: number;
}

let kept: { secret: string; countries: boolean } | null = null;
const uses = new Map<string, AccessUse>();

/**
 * Off with 0 days: nothing is noted or written, and the daily prune takes what there was. `countries`: a request's
 * country comes from a proxy this server trusts for it. Without it, whoever asks could have written it: none is kept.
 */
export function keepAccessRecords(days: number, secret: string, countries = false) {
  kept = days > 0 ? { secret, countries } : null;
  if (!kept) uses.clear();
}

const countryKept = (from: AccessFrom) => (kept?.countries ? from.country : null);

/** As its row keeps it: two names that are cut the same are one use. */
const programKept = (program: string | null) => program && [...program].slice(0, PROGRAM_CHARS).join("");

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A signed-in request of `userId`: only noted here, never a query. */
export function noteAccess(userId: string, from: AccessFrom, now = Date.now()) {
  if (!kept) return;
  const day = dayOf(now);
  const program = programKept(from.program);
  const key = JSON.stringify([userId, day, from.address ?? "", from.client, program ?? "", from.os ?? ""]);
  const use = uses.get(key);
  if (use) use.lastAt = now;
  else uses.set(key, { ...from, program, userId, day, firstAt: now, lastAt: now, writtenAt: 0 });
}

type Row = AccessFrom & {
  userId: string;
  way: AccessWay;
  firstAt: number;
  lastAt: number;
  times: number;
  told?: boolean;
};

/** Adds each row, or moves its times on the day's row there is: only the rows an account adds count against its day's most. */
async function upsert(db: Executor, secret: string, rows: Row[]) {
  const values = rows.map((r) => ({
    user_id: r.userId,
    day: dayOf(r.firstAt),
    address: sealAccessAddress(secret, r.userId, r.address ?? ""),
    client: r.client,
    program: programKept(r.program) ?? "",
    os: r.os ?? "",
    way: r.way,
    country: countryKept(r),
    times: r.times,
    told: r.told ?? false,
    first_at: new Date(r.firstAt).toISOString(),
    last_at: new Date(r.lastAt).toISOString(),
  }));
  await db.execute(sql`
    insert into ${accessRecords} (user_id, day, address, client, program, os, way, country, times, told, first_at, last_at)
    select v.user_id, v.day, v.address, v.client, v.program, v.os, v.way, v.country, v.times, v.told, v.first_at, v.last_at
    from (
      select r.*, a.user_id is not null as there,
        row_number() over (partition by r.user_id, r.day, r.way, a.user_id is null) as nth
      from jsonb_to_recordset(${JSON.stringify(values)}::jsonb) as r(
        user_id text, day date, address text, client text, program text, os text, way text, country text,
        times int, told boolean, first_at timestamptz, last_at timestamptz)
      left join ${accessRecords} a on a.user_id = r.user_id and a.day = r.day and a.address = r.address
        and a.client = r.client and a.program = r.program and a.os = r.os and a.way = r.way
    ) v
    where v.way not in ('used', 'failed') or v.there or v.nth + (
      select count(*) from ${accessRecords} a where a.user_id = v.user_id and a.day = v.day and a.way = v.way
    ) <= ${ACCESS_ROWS_A_DAY}
    on conflict (user_id, day, address, client, program, os, way) do update set
      first_at = least(${accessRecords.firstAt}, excluded.first_at),
      last_at = greatest(${accessRecords.lastAt}, excluded.last_at),
      times = ${accessRecords.times} + excluded.times,
      told = ${accessRecords.told} or excluded.told,
      country = coalesce(excluded.country, ${accessRecords.country})`);
}

/**
 * Writes the uses noted here that are new, or whose last time moved and was written `ACCESS_REWRITE_MS` ago (`all`:
 * every one, as the server stops). Returns how many it wrote. With the database away they wait for the next call; a use
 * Postgres refuses for what it says is dropped alone, so nobody's name for an app stops everyone else's records.
 */
export async function writeAccess(db: Database, now = Date.now(), all = false): Promise<number> {
  const due: AccessUse[] = [];
  for (const [key, use] of uses) {
    const moved = use.lastAt > use.writtenAt;
    if (moved && (all || now - use.writtenAt >= ACCESS_REWRITE_MS)) due.push(use);
    else if (!moved && now - use.writtenAt >= ACCESS_REWRITE_MS) uses.delete(key);
  }
  if (!kept) return 0;
  const { secret } = kept;
  let dropped = 0;
  for (let i = 0; i < due.length; i += WRITE_BATCH) {
    const batch = due.slice(i, i + WRITE_BATCH);
    // What moves while the statement runs is still to write.
    const seen = batch.map((use) => use.lastAt);
    const rows = batch.map((use): Row => ({ ...use, way: "used", times: 0 }));
    const refused = (error: unknown) => {
      if (!isRefusedValue(error)) throw error;
      return true;
    };
    if (await upsert(db, secret, rows).then(() => false, refused))
      for (const row of rows) if (await upsert(db, secret, [row]).then(() => false, refused)) dropped++;
    batch.forEach((use, n) => {
      use.writtenAt = seen[n] as number;
    });
  }
  return due.length - dropped;
}

/**
 * A sign-in of `userId`, written now. Returns whether the person should hear of it: the account was used before, never
 * from this program (its client, name and system) in what is kept, and no other such sign-in was told in the last day.
 * `tell: false` for a way that tells by itself.
 */
export async function recordSignIn(
  db: Database,
  input: { userId: string; way: AccessWay; from: AccessFrom; tell: boolean },
  now = Date.now(),
): Promise<boolean> {
  if (!kept) return false;
  const { userId, way, from } = input;
  const same = and(
    eq(accessRecords.client, from.client),
    eq(accessRecords.program, from.program ?? ""),
    eq(accessRecords.os, from.os ?? ""),
  );
  const [before] = await db
    .select({
      any: sql<boolean>`count(*) > 0`,
      known: sql<boolean>`coalesce(bool_or(${same}), false)`,
      told: sql<boolean>`coalesce(bool_or(${accessRecords.told} and ${accessRecords.lastAt} > ${new Date(now - DAY_MS).toISOString()}::timestamptz), false)`,
    })
    .from(accessRecords)
    .where(and(eq(accessRecords.userId, userId), ne(accessRecords.way, "failed")));
  const told = Boolean(input.tell && before?.any && !before.known && !before.told);
  await upsert(db, kept.secret, [{ ...from, userId, way, firstAt: now, lastAt: now, times: 1, told }]);
  return told;
}

/**
 * Tells the person of a sign-in `recordSignIn` found new: a row in the inbox of their first workspace, and an email
 * where the server sends any (`publicUrl`; null: it doesn't). It never names a method or anything secret.
 */
export async function tellNewProgram(
  deps: NotificationDeps,
  input: { userId: string; sessionId: string; from: AccessFrom },
  publicUrl: string | null,
  now = new Date(),
) {
  const { userId, sessionId, from } = input;
  const [person] = await deps.db
    .select({
      email: users.email,
      locale: users.locale,
      orgId: organizationMembers.orgId,
      timeZone: sql<string>`coalesce(${organizationMembers.timezone}, ${organizationSettings.timezone}, 'UTC')`,
    })
    .from(users)
    .leftJoin(organizationMembers, eq(organizationMembers.userId, users.id))
    .leftJoin(organizationSettings, eq(organizationSettings.orgId, organizationMembers.orgId))
    .where(eq(users.id, userId))
    .orderBy(asc(organizationMembers.createdAt))
    .limit(1);
  if (!person) return;
  if (person.orgId) {
    await notify(deps, {
      orgId: person.orgId,
      userIds: [userId],
      kind: "new_sign_in",
      groupKey: `new_sign_in:${sessionId}`,
      source: {},
      latest: {
        browser: from.client === "phone" ? "app" : from.client === "desktop" ? "desktop" : (from.program ?? undefined),
        os: from.os ?? undefined,
        ip: from.address ?? undefined,
      },
    });
  }
  if (!publicUrl) return;
  const page = person.orgId ? `/org/${person.orgId}/settings/account?account=${RECENT_SIGN_INS_OPEN}` : "/";
  await queueEmail(deps.db, {
    orgId: null,
    key: `new-sign-in:${sessionId}`,
    to: [person.email],
    template: {
      kind: "new_sign_in",
      locale: emailLocale(person.locale),
      at: now.toISOString(),
      timeZone: person.timeZone,
      ...from,
      country: countryKept(from),
      url: `${publicUrl.replace(/\/$/, "")}${page}`,
    },
  });
}

/** A sign-in refused for its password or code, on the account with this email. None: nothing is kept. */
export async function recordFailedSignIn(db: Database, email: string, from: AccessFrom, now = Date.now()) {
  if (!kept) return;
  const [account] = await db.select({ id: users.id }).from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!account) return;
  await upsert(db, kept.secret, [{ ...from, userId: account.id, way: "failed", firstAt: now, lastAt: now, times: 1 }]);
}

const opened = (secret: string, r: typeof accessRecords.$inferSelect) => ({
  address: openAccessAddress(secret, r.userId, r.address) || null,
  client: r.client,
  program: r.program || null,
  os: r.os || null,
  country: r.country,
  way: r.way,
  times: r.times,
  firstAt: r.firstAt,
  lastAt: r.lastAt,
});
export type AccessRecord = ReturnType<typeof opened>;

export const RECENT_SIGN_INS = 10;
/** A sign-in's record is written this soon after its session. */
const RECORDED_WITHIN_MS = 60_000;
/** Refused tries are counted over these days, apart from the list: many of them never push the sign-ins out of it. */
export const REFUSED_DAYS = 7;

/**
 * The person's own sign-ins, the latest first, and how many tries were refused lately. A session still open from before
 * the records (or past their time) stands in the list too, its way unknown. `current` marks the one that `here`, the
 * session asking and its program, came in by; none where that can't be told.
 */
export async function recentSignIns(
  db: Database,
  secret: string,
  userId: string,
  here: Program & { sessionId: string },
  programOf: (userAgent: string) => Program,
): Promise<{ signIns: (Omit<AccessRecord, "way"> & { way: AccessWay | null; current: boolean })[]; refused: number }> {
  const ofSignIns = and(eq(accessRecords.userId, userId), notInArray(accessRecords.way, ["used", "failed"]));
  // When this device signed in: a session handed over keeps the other device's `createdAt`.
  const startedAt = sql<Date>`coalesce(${sessions.signedInAt}, ${sessions.createdAt})`.mapWith(sessions.createdAt);
  const [rows, [oldest], [tries], [session]] = await Promise.all([
    db.select().from(accessRecords).where(ofSignIns).orderBy(desc(accessRecords.lastAt)).limit(RECENT_SIGN_INS),
    db
      .select({ at: sql<Date | null>`min(${accessRecords.firstAt})`.mapWith(accessRecords.firstAt) })
      .from(accessRecords)
      .where(ofSignIns),
    db
      .select({ n: sql<number>`coalesce(sum(${accessRecords.times}), 0)::int` })
      .from(accessRecords)
      .where(
        and(
          eq(accessRecords.userId, userId),
          eq(accessRecords.way, "failed"),
          gte(accessRecords.lastAt, new Date(Date.now() - REFUSED_DAYS * DAY_MS)),
        ),
      ),
    db.select({ at: startedAt }).from(sessions).where(eq(sessions.id, here.sessionId)),
  ]);
  const refused = tries?.n ?? 0;
  // Recorded just after its session was made. Of two that fit (another way in that day), the one that ended nearer.
  const began = session?.at.getTime() ?? Number.NaN;
  const mine = rows
    .filter(
      (r) =>
        r.client === here.client &&
        r.program === (here.program ?? "") &&
        r.os === (here.os ?? "") &&
        r.firstAt.getTime() - RECORDED_WITHIN_MS <= began &&
        r.lastAt.getTime() >= began,
    )
    .sort((a, b) => a.lastAt.getTime() - b.lastAt.getTime())[0];
  const signIns = rows.map((r) => ({ ...opened(secret, r), current: r === mine }));
  if (signIns.length === RECENT_SIGN_INS) return { signIns, refused };
  const older = await db
    .select({ id: sessions.id, address: sessions.ipAddress, userAgent: sessions.userAgent, at: startedAt })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        gt(sessions.expiresAt, new Date()),
        oldest?.at
          ? lt(startedAt, sql`${new Date(oldest.at.getTime() - RECORDED_WITHIN_MS).toISOString()}::timestamptz`)
          : undefined,
      ),
    )
    .orderBy(desc(startedAt))
    .limit(RECENT_SIGN_INS - signIns.length);
  const all = [
    ...signIns,
    ...older.map((s) => ({
      ...programOf(s.userAgent ?? ""),
      address: s.address || null,
      country: null,
      way: null,
      times: 1,
      firstAt: s.at,
      lastAt: s.at,
      current: s.id === here.sessionId,
    })),
  ];
  return { signIns: all.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime()), refused };
}

export const ACCESS_PAGE_MAX = 5000;

/**
 * One account's records in a period, the oldest first, for whoever runs this server: a deleted account's too. The read
 * is recorded first (`access_records.viewed`), so none happens unseen.
 */
export async function operatorAccessRecords(
  db: Database,
  secret: string,
  input: { userId: string; from: Date; to: Date; reason: string; operator: string },
) {
  const { userId, from, to, reason, operator } = input;
  await recordAccessViewed(db, { userId, reason, operator, from: from.toISOString(), to: to.toISOString() });
  const rows = await db
    .select()
    .from(accessRecords)
    .where(and(eq(accessRecords.userId, userId), gte(accessRecords.lastAt, from), lt(accessRecords.firstAt, to)))
    .orderBy(accessRecords.firstAt)
    .limit(ACCESS_PAGE_MAX + 1);
  return {
    records: rows.slice(0, ACCESS_PAGE_MAX).map((r) => opened(secret, r)),
    truncated: rows.length > ACCESS_PAGE_MAX,
  };
}

/** Deletes the records past `days` days; with 0, every one from before today. Returns how many. */
export async function pruneAccessRecords(db: Executor, days: number, now = Date.now()): Promise<number> {
  const [row] = rowsOf<{ n: number }>(
    await db.execute(sql`
      with gone as (delete from ${accessRecords} where ${accessRecords.day} < ${dayOf(now - days * DAY_MS)}::date returning 1)
      select count(*)::int as n from gone`),
  );
  return row?.n ?? 0;
}
