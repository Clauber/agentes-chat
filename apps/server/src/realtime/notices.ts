import { listenResumedTopic, type PubSub, personTopic, type Unsubscribe, userTopic } from "@agenteschat/adapters";
import { elsewhereWords, toldElsewhere } from "@agenteschat/client/lib/desktop-notice";
import type { Config } from "@agenteschat/config";
import { type Database, inArray, schema } from "@agenteschat/db";
import { noticeInWords, noticesSince, type PushLocale } from "@agenteschat/engine";
import { serverTranslator } from "@agenteschat/i18n";
import { type Auth, deviceAccountsOf } from "../auth";
import type { Logger } from "../logger";
import { allowedOrigins, requestOriginAllowed } from "../routes/app/context";

/**
 * `GET /api/notices` (ADR 0154): the notifications of everyone signed in on a desktop app, in every workspace of
 * theirs here, for an app whose window has another server or account open. One answer that never ends
 * (`text/event-stream`) for the app's native side, which asks as the phone app does (its session cookies, no `Origin`,
 * `X-Agentes-Client: mobile`): a page can't set that header to another site, so none reads this.
 *
 * It is not the app being open: no one is shown online for it, no push waits for it and no computer wakes.
 *
 * - `ready`, first: whose notifications these are (`people`, the window's own marked `current`), and what came since
 *   `Last-Event-ID`, told once: up to `MISSED_TOLD` as they are (`notices`), more only as how many in each workspace
 *   (`missed`), so nobody back after a night reads thirty. Nothing without a `Last-Event-ID`.
 * - `notice`: one of them, in the words of its push and named after its workspace, the moment it is written. What the
 *   person turned off, muted, read or snoozed there never comes (`alert`), nor what only waits in the inbox (after a gap,
 *   the row's `alerted_at` says so), nor what a workspace they left has.
 * - `ring_over`: a call that rang them stopped.
 * - `beat`, every `BEAT_MS`: proxies end a quiet answer after a minute, and the app takes silence for a dead line.
 *
 * Each says as its `id` up to when the app heard everything, by this server's clock: what it sends back.
 */
export const NOTICES_PATH = "/api/notices";

const BEAT_MS = 25_000;
/** Sessions that ended and workspaces joined or left: read for every stream together, this often. */
const CHECK_MS = 60_000;
/** A beat's `id` stays this far behind: what was written just before it may still be on its way here. */
const SETTLED_MS = 5_000;
/**
 * Longer than this process may go without hearing the others' events before it notices (its LISTEN's heartbeat): what
 * came since is read again, each stream within `CATCH_UP_MS`.
 */
const DEAF_MS = 2 * 60_000;
const CATCH_UP_MS = 10_000;
const MISSED_TOLD = 3;
/** Streams of one person in one process: a computer has one per server. */
const PER_PERSON = 20;
/** An app that reads nothing any more: its answer ends, and it asks again from what it heard. */
const BEHIND_BYTES = 256 * 1024;
const CHUNK = 500;

/** A call as the apps' own dialog says it. */
function ringWords({ locale, from, why }: { locale: PushLocale; from: string; why: string }) {
  const t = serverTranslator(locale);
  return { ...(from ? { title: t("call.ring.title", { name: from }) } : {}), body: why || t("call.ring.dm") };
}

interface Person {
  token: string;
  orgs: Map<string, Unsubscribe>;
  off: Unsubscribe;
}

export interface NoticeStreamsDeps {
  db: Database;
  auth: Auth;
  config: Config;
  pubsub: PubSub;
  log: Pick<Logger, "warn">;
  noticesBeatMs?: number;
  noticesCheckMs?: number;
  noticesCatchUpMs?: number;
}

export function createNoticeStreams(deps: NoticeStreamsDeps) {
  const { db, pubsub } = deps;
  const origins = allowedOrigins(deps.config);
  const streams = new Set<Stream>();
  let timers: ReturnType<typeof setInterval>[] = [];
  let stopping = false;

  class Stream {
    readonly people = new Map<string, Person>();
    /** Told on this answer already: what came while `ready` was read is in both. */
    private told = new Set<string>();
    /** One at a time, in the order they came. */
    private line: Promise<unknown> = Promise.resolve();
    private ended = false;
    private opened = Date.now();
    constructor(
      readonly owner: string,
      private out: ReadableStreamDefaultController<Uint8Array>,
    ) {}

    send(event: string, id: Date | string, data: unknown) {
      if (this.ended) return;
      const at = typeof id === "string" ? id : id.toISOString();
      this.out.enqueue(new TextEncoder().encode(`id: ${at}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      if ((this.out.desiredSize ?? 0) < -BEHIND_BYTES) this.end();
    }

    next(step: () => Promise<unknown>) {
      this.line = this.line.then(step).catch((error) => {
        // What couldn't be read is still to be told: the app asks again from what it heard.
        deps.log.warn("a notification for a desktop app couldn't be read", { error: String(error) });
        this.end();
      });
    }

    async notice(userId: string, id: string) {
      const said = await noticeInWords(db, id);
      const n = said?.notice;
      const words = n && elsewhereWords({ ...n, ...(said.ring && ringWords(said.ring)) });
      if (!n || !words || !this.people.has(userId) || this.told.has(`${id} ${n.at}`)) return null;
      this.told.add(`${id} ${n.at}`);
      const { orgId, at, kind, waiting, phoneId } = n;
      return { user: userId, orgId, id, at, kind, waiting, ...words, phoneId };
    }

    /** Whose notifications it carries, and from which workspaces. */
    follow(userId: string, token: string, orgIds: ReadonlySet<string>) {
      const person: Person = this.people.get(userId) ?? {
        token,
        orgs: new Map(),
        off: pubsub.subscribe(personTopic(userId), (e) => {
          if (e.type !== "call.ring_over") return;
          // In its turn: before its own ring it would end nothing, and the ring would go on.
          this.next(async () => this.send("ring_over", ago(SETTLED_MS), { user: userId, id: e.ringId }));
        }),
      };
      this.people.set(userId, person);
      for (const [orgId, off] of person.orgs) {
        if (orgIds.has(orgId)) continue;
        off();
        person.orgs.delete(orgId);
      }
      for (const orgId of orgIds) {
        if (person.orgs.has(orgId)) continue;
        const off = pubsub.subscribe(userTopic(orgId, userId), (e) => {
          if (e.type !== "notification.upserted" || e.alert !== true) return;
          // A group tells once while unread, as its push does: what merges into it says nothing.
          const n = e.notification as { id?: unknown; count?: unknown } | undefined;
          if (typeof n?.id !== "string" || n.count !== 1) return;
          const { id } = n;
          this.next(async () => {
            const notice = await this.notice(userId, id);
            if (notice) this.send("notice", notice.at, notice);
          });
        });
        person.orgs.set(orgId, off);
      }
    }

    /** Says what this process never heard of; what was told already isn't again. */
    catchUp() {
      this.next(async () => {
        const since = new Date(Math.max(this.opened, Date.now() - DEAF_MS));
        for (const userId of [...this.people.keys()]) {
          for (const { id } of (await noticesSince(db, userId, since)).filter(toldElsewhere)) {
            const notice = await this.notice(userId, id);
            if (notice) this.send("notice", notice.at, notice);
          }
        }
      });
    }

    leave(userId: string) {
      const person = this.people.get(userId);
      this.people.delete(userId);
      person?.off();
      for (const off of person?.orgs.values() ?? []) off();
      if (this.people.size === 0) this.end();
    }

    end() {
      if (this.ended) return;
      this.ended = true;
      streams.delete(this);
      for (const userId of [...this.people.keys()]) this.leave(userId);
      if (streams.size === 0) tick(false);
      try {
        this.out.close();
      } catch {
        // The app closed it first.
      }
    }
  }

  const ago = (ms: number) => new Date(Date.now() - ms);

  async function workspacesOf(userIds: string[]) {
    const { organizationMembers } = schema;
    const found = new Map(userIds.map((id) => [id, new Set<string>()]));
    for (let i = 0; i < userIds.length; i += CHUNK) {
      const rows = await db
        .select({ userId: organizationMembers.userId, orgId: organizationMembers.orgId })
        .from(organizationMembers)
        .where(inArray(organizationMembers.userId, userIds.slice(i, i + CHUNK)));
      for (const r of rows) found.get(r.userId)?.add(r.orgId);
    }
    return found;
  }

  async function check() {
    const people = [...streams].flatMap((s) => [...s.people].map(([userId, p]) => ({ s, userId, token: p.token })));
    const tokens = [...new Set(people.map((p) => p.token))];
    const live = new Set<string>();
    for (let i = 0; i < tokens.length; i += CHUNK) {
      const rows = await db
        .select({ token: schema.sessions.token, expiresAt: schema.sessions.expiresAt })
        .from(schema.sessions)
        .where(inArray(schema.sessions.token, tokens.slice(i, i + CHUNK)));
      for (const r of rows) if (r.expiresAt.getTime() > Date.now()) live.add(r.token);
    }
    const orgs = await workspacesOf([...new Set(people.map((p) => p.userId))]);
    for (const { s, userId, token } of people) {
      if (!live.has(token)) s.leave(userId);
      else if (s.people.has(userId)) s.follow(userId, token, orgs.get(userId) ?? new Set());
    }
  }

  function tick(on: boolean) {
    if (!on) {
      timers.forEach(clearInterval);
      timers = [];
    } else if (timers.length === 0) {
      let checking = false;
      timers = [
        setInterval(() => {
          for (const s of [...streams]) s.send("beat", ago(SETTLED_MS), {});
        }, deps.noticesBeatMs ?? BEAT_MS),
        setInterval(() => {
          if (checking) return;
          checking = true;
          void check()
            .catch(() => {})
            .finally(() => {
              checking = false;
            });
        }, deps.noticesCheckMs ?? CHECK_MS),
      ];
      for (const timer of timers) timer.unref?.();
    }
  }

  pubsub.subscribe(listenResumedTopic, () => {
    for (const s of streams) setTimeout(() => s.catchUp(), Math.random() * (deps.noticesCatchUpMs ?? CATCH_UP_MS));
  });

  /** The first event: whose these are, and what they missed since `since`. */
  async function ready(s: Stream, accounts: { userId: string; current: boolean }[], since: Date | null) {
    const missed: { user: string; orgId: string; orgName: string; count: number }[] = [];
    const notices: unknown[] = [];
    const at = ago(SETTLED_MS);
    for (const { userId } of since ? accounts : []) {
      const rows = (await noticesSince(db, userId, since as Date)).filter(toldElsewhere);
      // A call that rings now is told as one, however much came before it.
      const few = rows.length <= MISSED_TOLD ? rows : rows.filter((r) => r.kind === "call_incoming");
      for (const { id } of few) {
        const notice = await s.notice(userId, id);
        if (notice) notices.push(notice);
      }
      if (few.length === rows.length) continue;
      const count = new Map<string, (typeof missed)[number]>();
      // The workspace that spoke last comes first.
      for (const { orgId, orgName, kind } of [...rows].reverse()) {
        if (kind === "call_incoming") continue;
        const one = count.get(orgId) ?? { user: userId, orgId, orgName, count: 0 };
        one.count++;
        count.set(orgId, one);
      }
      missed.push(...[...count.values()].slice(0, MISSED_TOLD));
    }
    const people = accounts.map(({ userId, current }) => ({ id: userId, current }));
    s.send("ready", since && since > at ? since : at, { people, notices, missed });
  }

  return {
    /** Open answers, one per app. */
    size: () => streams.size,

    async open(req: Request): Promise<Response> {
      if (stopping) return new Response("The server is restarting\n", { status: 503 });
      if (req.headers.get("origin") || !(await requestOriginAllowed(db, origins, req.headers))) {
        return new Response("Only the desktop app asks this\n", { status: 403 });
      }
      const listed = await deviceAccountsOf(deps.auth, req.headers);
      const accounts = listed.accounts.filter((a, i, all) => all.findIndex((b) => b.user.id === a.user.id) === i);
      const owner = accounts[0]?.user.id;
      if (!owner) return new Response("Sign in to continue\n", { status: 401 });
      if ([...streams].filter((s) => s.owner === owner).length >= PER_PERSON) {
        return new Response("Too many open connections\n", { status: 429 });
      }
      const said = Date.parse(req.headers.get("last-event-id") ?? "");
      const since = Number.isNaN(said) ? null : new Date(Math.min(said, Date.now()));
      const orgs = await workspacesOf(accounts.map((a) => a.user.id));
      let stream: Stream | undefined;
      const body = new ReadableStream<Uint8Array>(
        {
          start(out) {
            const s = new Stream(owner, out);
            stream = s;
            streams.add(s);
            tick(true);
            // Listening before what was missed is read, so nothing falls between the two; what comes waits its turn.
            s.next(() =>
              ready(
                s,
                accounts.map((a) => ({ userId: a.user.id, current: a.current })),
                since,
              ),
            );
            for (const a of accounts) s.follow(a.user.id, a.token, orgs.get(a.user.id) ?? new Set());
          },
          cancel: () => stream?.end(),
        },
        new ByteLengthQueuingStrategy({ highWaterMark: 0 }),
      );
      req.signal.addEventListener("abort", () => stream?.end());
      return new Response(body, {
        headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" },
      });
    },

    /** Shutdown: no new one, and those open end one by one over `ms`, each to ask the next process. */
    async leave(ms: number) {
      stopping = true;
      const leaving = [...streams];
      const began = Date.now();
      for (const [i, s] of leaving.entries()) {
        s.end();
        // By the clock: a sleep runs a little long, and one under 1 ms doesn't wait.
        const wait = began + (ms * (i + 1)) / leaving.length - Date.now();
        if (wait >= 1) await Bun.sleep(wait);
      }
    },
  };
}
