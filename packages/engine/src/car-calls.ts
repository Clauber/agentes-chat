import { and, type Database, eq, inArray, schema } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { type CallsDeps, callPresence, callsAvailable, liveCalls } from "./calls/calls";
import { type DmSummary, listDms, noDmRefusal } from "./dms";
import { memberPresence, memberStatus } from "./member-status";
import { listMembers, listMemberships } from "./organizations";
import { listPersonBlocks, withoutBlockers } from "./person-blocks";
import type { PushLocale } from "./push-messages";
import { accountClosed } from "./standing";
import { type WatchAgent, type WatchLook, watchTeams } from "./watch";

const { agents, channelMembers, channels } = schema;

/**
 * Who a person can call from their car (ADR 0356): what CarPlay's screen lists, worded here in their language, so the
 * car's side only draws the rows and calls. A line says who somebody is or what they do, never what a message says.
 */
export interface CarSnapshot {
  v: 1;
  /** Calls are on in a workspace of theirs. */
  available: boolean;
  /** The calls going on in their channels, to come into. */
  live: CarRow[];
  /** Whoever they talked to last comes first, after whoever is on a call with them now. */
  agents: CarRow[];
  people: CarRow[];
}

export interface CarRow {
  /** The same while the row is about the same thing. */
  id: string;
  kind: "call" | "agent" | "person";
  orgId: string;
  orgName: string;
  /** The conversation the call is in; null: they have none yet, and calling opens it. */
  channelId: string | null;
  /** Whom it calls; null: a call going on. */
  whoId: string | null;
  name: string;
  line: string;
  /** An agent's face. */
  look: WatchLook | null;
  /** A person's photo: an app path, read with the session, or an outside address. */
  photo: string | null;
}

/** Rows of each list, unless asked for more: more than anybody scrolls at the wheel, and some cars take twelve. */
export const CAR_ROWS = 24;
/** As many as Siri is told the names of. */
export const CAR_ROWS_MAX = 500;
const NAME_MAX = 40;
const LINE_MAX = 80;

const clip = (s: string, max: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};

type Membership = Awaited<ReturnType<typeof listMemberships>>[number];
/** A row and where it goes among the others. */
type Placed = { row: Omit<CarRow, "orgName">; calling: boolean; at: number };

export interface CarOptions {
  now?: Date;
  /** How many of each. */
  rows?: number;
  /** Who is connected in a workspace (the presence adapter). */
  online?: (orgId: string) => Promise<string[]>;
}

/** What `userId`'s car lists now, worded in `locale`. `calls` null: this server has no calls. */
export async function carSnapshotOf(
  db: Database,
  calls: CallsDeps | null,
  userId: string,
  locale: PushLocale,
  options: CarOptions = {},
): Promise<CarSnapshot> {
  const now = options.now ?? new Date();
  const nobody: CarSnapshot = { v: 1, available: false, live: [], agents: [], people: [] };
  if (!calls || (await accountClosed(db, userId))) return nobody;
  // A call is one more way of posting.
  const mine = (await listMemberships(db, userId)).filter(
    (m) => m.permissions.has("read") && m.permissions.has("post"),
  );
  const on = await Promise.all(mine.map((m) => callsAvailable(calls, m.orgId)));
  const memberships = mine.filter((_, i) => on[i]);
  if (memberships.length === 0) return nobody;

  const { teams } = await watchTeams(db, userId, memberships, locale, now);
  const read = await Promise.all(
    // A workspace that fails to read leaves only its own out.
    memberships.map((m, i) =>
      placeRows(db, calls, userId, m, teams[i] ?? [], locale, { ...options, now }).catch(() => null),
    ),
  );
  const several = memberships.length > 1;
  const all = (pick: (place: PlaceRows) => Placed[]) => {
    const seen = new Set<string>();
    return read
      .flatMap((place) => (place ? pick(place).map((p) => ({ ...p, org: place.orgName })) : []))
      .sort((a, b) => Number(b.calling) - Number(a.calling) || b.at - a.at || a.row.name.localeCompare(b.row.name))
      .filter(({ row }) => !seen.has(row.id) && Boolean(seen.add(row.id)))
      .slice(0, options.rows ?? CAR_ROWS)
      .map(({ row, org }) => ({
        ...row,
        orgName: org,
        name: clip(row.name, NAME_MAX),
        line: clip(several ? [row.line, org].filter(Boolean).join(" · ") : row.line, LINE_MAX),
      }));
  };
  return {
    v: 1,
    available: true,
    live: all((p) => p.live),
    agents: all((p) => p.agents),
    people: all((p) => p.people),
  };
}

interface PlaceRows {
  orgName: string;
  live: Placed[];
  agents: Placed[];
  people: Placed[];
}

async function placeRows(
  db: Database,
  calls: CallsDeps,
  userId: string,
  membership: Membership,
  team: WatchAgent[],
  locale: PushLocale,
  options: CarOptions & { now: Date },
): Promise<PlaceRows> {
  const { orgId } = membership;
  const [dms, going, members, connected, inCalls, blocked, callable] = await Promise.all([
    listDms(db, userId, orgId),
    liveCalls(calls, userId, orgId),
    listMembers(db, orgId),
    options.online?.(orgId) ?? [],
    callPresence(calls, userId, orgId),
    listPersonBlocks(db, orgId, userId),
    dmAgents(db, membership, team),
  ]);
  const word = (key: string, vars?: Record<string, string>) => serverText(locale, key, vars);
  const talks = new Map(dms.map((d) => [d.with.id, d]));
  const busy = new Set(inCalls.map((p) => p.id));
  // Their direct calls going on, by whom each is with: that conversation may have nothing else in it yet.
  const withMe = new Map(
    going
      .filter((call) => call.kind === "dm" && !call.guest)
      .flatMap((call) => call.participants.filter((p) => !p.guest).map((p) => [p.id, call.channelId] as const)),
  );
  const placed = (row: Omit<CarRow, "orgId" | "orgName" | "channelId">): Placed => {
    const talk: DmSummary | undefined = talks.get(row.id);
    const calling = withMe.get(row.id);
    return {
      row: { ...row, orgId, channelId: calling ?? talk?.channelId ?? null },
      calling: calling !== undefined,
      at: (talk?.lastMessage?.createdAt ?? talk?.openedAt)?.getTime() ?? 0,
    };
  };

  // A direct conversation's call is its row's own. Nobody speaks in an outside meeting's: people only watch it.
  const rooms = going.filter((call) => call.kind === "channel" && !call.meetingId && !call.guest);
  const names = await joinedChannels(
    db,
    userId,
    orgId,
    rooms.map((call) => call.channelId),
  );
  const online = new Set(connected);
  const others = members.filter((p) => p.userId !== userId && !blocked.includes(p.userId));
  const reachable = new Set(
    await withoutBlockers(
      db,
      orgId,
      userId,
      others.map((p) => p.userId),
    ),
  );
  return {
    orgName: membership.orgName,
    live: rooms.flatMap((call): Placed[] => {
      const name = names.get(call.channelId);
      if (!name) return [];
      const line = word("call.people", { count: String(call.participants.filter((p) => p.state === "in").length) });
      const { id, channelId } = call;
      return [
        {
          row: { id, kind: "call", orgId, channelId, whoId: null, name: `#${name}`, line, look: null, photo: null },
          calling: true,
          at: Date.parse(call.startedAt),
        },
      ];
    }),
    agents: callable.map((a) => {
      const line = a.line ?? (a.working ? word("presence.working") : a.role);
      return placed({
        id: a.id,
        kind: "agent",
        whoId: a.id,
        name: a.name,
        line: busy.has(a.id) ? word("presence.inCall") : line,
        look: a.look,
        photo: null,
      });
    }),
    people: others
      .filter((p) => reachable.has(p.userId))
      .map((p) => {
        const presence = memberPresence(p, online.has(p.userId), false, options.now);
        const here = presence === "offline" || presence === "hidden" ? "" : word(`presence.${presence}`);
        return placed({
          id: p.userId,
          kind: "person",
          whoId: p.userId,
          name: p.name,
          line: busy.has(p.userId) ? word("presence.inCall") : (memberStatus(p, options.now)?.text ?? here),
          look: null,
          photo: p.image ?? null,
        });
      }),
  };
}

/** Of the agents they can talk to, the ones they can have a direct conversation with, which is where the call is. */
async function dmAgents(db: Database, membership: Membership, team: WatchAgent[]): Promise<WatchAgent[]> {
  if (team.length === 0) return [];
  const rows = await db
    .select({ id: agents.id, name: agents.name, builtin: agents.builtin })
    .from(agents)
    .where(
      and(
        eq(agents.orgId, membership.orgId),
        // An external agent takes no calls (ADR 0357).
        eq(agents.external, false),
        inArray(
          agents.id,
          team.map((a) => a.id),
        ),
      ),
    );
  const open = new Set(rows.filter((a) => !noDmRefusal(membership, a)).map((a) => a.id));
  return team.filter((a) => open.has(a.id));
}

/** Of these channels, the ones they are in, by name: an admin reads the others too, and joins no call there. */
async function joinedChannels(
  db: Database,
  userId: string,
  orgId: string,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: channels.id, name: channels.name })
    .from(channels)
    .innerJoin(channelMembers, and(eq(channelMembers.channelId, channels.id), eq(channelMembers.userId, userId)))
    .where(and(eq(channels.orgId, orgId), inArray(channels.id, ids)));
  return new Map(rows.map((r) => [r.id, r.name]));
}
