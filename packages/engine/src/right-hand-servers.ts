import { LOCAL_MCP_LIMITS, type LocalMcpServerInfo, OWN_MCP_TOOLS_PROTOCOL } from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, isNull, schema, sql } from "@agenteschat/db";
import { getAgentCached } from "./agents";
import { audienceSql, OWNER_COLUMNS } from "./audience";
import { recordAudit } from "./audit";
import { NotFoundError } from "./errors";
import { getMachine, type MachineRow } from "./machines";
import { getMembership, requirePermission } from "./organizations";
import { rightHandId, soleReader, thinkingAgent } from "./right-hand";
import { rightHandReach } from "./right-hand-reach";
import { seatToolServers, setSeatToolServer } from "./right-hand-seats";
import {
  currentPicks,
  linkedKeys,
  type OwnMcpPick,
  type OwnMcpTurn,
  ownersComputer,
  reportedServers,
  vaultKeysFor,
} from "./sandbox";
import { type GivenKey, keysOutOfReach, runMayUseKeys } from "./vault";

const { agentRunSteps, agents } = schema;

/**
 * The MCP servers of a computer's owner, for the right hand (ADR 0137, addendum of 2026-12-29). Nobody picks them for
 * it: where it thinks, it has the ones that agents which answer its person use there, and the ones its person adds on a
 * computer they connected. Each comes from one agent, whole: with that agent's keys, hidden tools and approvals, never
 * the keys of one with the tools of another.
 */

/** An agent a server comes from. */
interface Lender {
  id: string;
  name: string;
  ownerUserId: string | null;
  ownerRoleId: string | null;
}

/** A server someone's right hand may have, and what it has of it. `from` null: its person's own, on their computer. */
export interface LentServer {
  server: LocalMcpServerInfo;
  from: Lender | null;
  pick: OwnMcpPick;
  /** Its person has it on: unless they turned it off, and for one of their own once they added it. */
  on: boolean;
  /** They turned it on themselves: it starts with the turn whatever else does. */
  asked: boolean;
}

/**
 * What a turn starts by itself. Claude Code starts servers three at a time and waits for them, so each three more make
 * a conversation's first answer wait for one more start; and the right hand's turn has no search for tools, so every
 * one goes whole with each of its model calls. Past either, the servers with fewer tools start and the others wait
 * until some are turned off.
 */
const STARTS = { servers: 10, tools: 300 };

/** Claude Code's name for a server in its tools' names: each character outside `[A-Za-z0-9_-]` becomes `_`. */
export const toolServerName = (server: string) => server.replace(/[^A-Za-z0-9_-]/g, "_");

/** The servers of a computer that agents may lend: its owner's, on a computer they brought. */
const lendable = (machine: MachineRow | null): LocalMcpServerInfo[] =>
  machine &&
  machine.executors?.mode !== "system" &&
  ownersComputer(machine) &&
  // Before it the program can't keep a hidden tool from the turn (`OWN_MCP_TOOLS_PROTOCOL`).
  machine.protocol >= OWN_MCP_TOOLS_PROTOCOL
    ? (reportedServers(machine) ?? [])
    : [];

/**
 * Every way `personId`'s right hand may have a server of `machine` now, the preferred one of each server first: from
 * their own agent, then the one that hides least. An agent gives while it uses the server there itself and answers them
 * (`audienceSql`, its plan included): archived, held (`standing.ts`), moved or on another AI, it gives nothing.
 */
async function lentServers(
  db: Executor,
  orgId: string,
  personId: string,
  machine: MachineRow | null,
): Promise<LentServer[]> {
  const reported = lendable(machine);
  if (!machine || machine.orgId !== orgId || reported.length === 0 || !(await getMembership(db, personId, orgId)))
    return [];
  const [lenders, picked] = await Promise.all([
    db
      .select({
        id: agents.id,
        name: agents.name,
        ...OWNER_COLUMNS,
        ownMcpMachineId: agents.ownMcpMachineId,
        ownMcpServers: agents.ownMcpServers,
      })
      .from(agents)
      .where(
        and(
          eq(agents.orgId, orgId),
          eq(agents.machineId, machine.id),
          eq(agents.ownMcpMachineId, machine.id),
          eq(agents.brain, "claude_code"),
          isNull(agents.builtin),
          isNull(agents.archivedAt),
          isNull(agents.operatorHoldAt),
          audienceSql("agents", sql`${personId}::text`),
        ),
      )
      .orderBy(agents.createdAt, agents.id),
    seatToolServers(db, orgId, personId),
  ]);
  const lent = lenders.flatMap(({ ownMcpMachineId, ownMcpServers, ...from }) =>
    currentPicks({ ownMcpMachineId, ownMcpServers }, machine).flatMap((pick) => {
      const server = reported.find((s) => s.name === pick.name);
      const said = server && picked[server.name];
      return server ? [{ server, from, pick, on: said !== false, asked: said === true }] : [];
    }),
  );
  const own =
    machine.pairedByUserId === personId
      ? reported.map((server) => ({
          server,
          from: null,
          pick: { name: server.name },
          on: picked[server.name] === true,
          asked: true,
        }))
      : [];
  const mine = (s: LentServer) => (s.from?.ownerUserId === personId ? 0 : 1);
  lent.sort((a, b) => mine(a) - mine(b) || (a.pick.hidden?.length ?? 0) - (b.pick.hidden?.length ?? 0));
  return [...lent, ...own];
}

/** One way for each server, the first: two whose tools would read as one server's (`toolServerName`) are one. */
function oneEach(servers: LentServer[]): LentServer[] {
  const seen = new Set<string>();
  return servers.filter(({ server }) => {
    const name = toolServerName(server.name);
    return !seen.has(name) && seen.add(name);
  });
}

/** Of the servers that are on, those a turn starts with and those that wait for room (`STARTS`). */
function starting(servers: LentServer[]): { now: LentServer[]; later: LentServer[] } {
  const on = servers.filter((s) => s.on);
  const tools = (s: LentServer) => Math.max(0, (s.server.tools?.length ?? 0) - (s.pick.hidden?.length ?? 0));
  const now = new Set(on.filter((s) => s.asked).slice(0, LOCAL_MCP_LIMITS.servers));
  let sum = [...now].reduce((n, s) => n + tools(s), 0);
  for (const s of on.filter((x) => !x.asked).sort((a, b) => tools(a) - tools(b))) {
    if (now.size >= STARTS.servers || sum + tools(s) > STARTS.tools) break;
    now.add(s);
    sum += tools(s);
  }
  return { now: on.filter((s) => now.has(s)), later: on.filter((s) => !now.has(s)) };
}

/** Where a run's servers came from, kept on its trail (`ownMcpFrom`): what every later call of theirs is held to. */
export interface LoadedFrom {
  machineId: string;
  servers: { name: string; agentId: string | null; keys: GivenKey[] }[];
}

/**
 * What a turn of the right hand loads for `personId` (`ownMcpFields`), the agent each is of (`from`), and what it
 * doesn't start by itself (`later`), with the agent that has it.
 */
export type RightHandServers = Extract<OwnMcpTurn, { servers: unknown }> & {
  personId: string;
  from: Map<string, string | null>;
  later: { name: string; agent: string }[];
};

/** What a turn takes of each server: the keys its pick gives it or links by their name (`linkedKeys`), and its hidden tools. */
async function withKeys(
  db: Database,
  orgId: string,
  rightHand: string,
  personId: string,
  machine: MachineRow | null,
  servers: LentServer[],
) {
  // Whose names link by themselves: the agent's with its computer's owner, as in its own turns.
  const names = new Map<string, Promise<string[] | null>>();
  const linkable = (agentId: string, viewer: string) => {
    if (!names.has(agentId)) names.set(agentId, vaultKeysFor(db, orgId, agentId, viewer));
    return names.get(agentId) as Promise<string[] | null>;
  };
  return Promise.all(
    servers.map(async ({ server, from, pick }) => {
      const vault = server.needs?.length
        ? await linkable(from?.id ?? rightHand, from ? (machine?.pairedByUserId ?? personId) : personId)
        : null;
      const keys = [...(pick.keys ?? []), ...linkedKeys(server, pick, vault)];
      return {
        name: server.name,
        ...(keys.length ? { keys } : {}),
        ...(pick.hidden?.length ? { hidden: pick.hidden } : {}),
        agentId: from?.id ?? null,
      };
    }),
  );
}

/**
 * The servers a turn of the right hand loads, or null for none: only while all its person may use is its to use
 * (`rightHandReach`), so never in a channel nor with anything behind the run but what that person did. A key linked by its name counts as picked: a server whose key this person may not use stays out.
 * `warm` with no run yet: whose conversation it is says whose servers its turn would load.
 */
export async function rightHandServers(
  db: Database,
  turn: { orgId: string; agentId: string; runId: string; channelId?: string; session?: { machineId: string } },
  warm = false,
): Promise<RightHandServers | null> {
  if (!turn.session) return null;
  const machine = await getMachine(db, turn.orgId, turn.session.machineId);
  // Most computers have none to lend: nothing behind the run is read for them.
  if (lendable(machine).length === 0) return null;
  const reach = await rightHandReach(db, turn);
  const typing = warm && !reach && turn.channelId ? await soleReader(db, turn.channelId, turn.agentId) : null;
  const personId = reach?.full ? reach.personId : typing;
  if (!personId) return null;
  const { now, later } = starting(oneEach(await lentServers(db, turn.orgId, personId, machine)));
  if (now.length === 0) return null;
  const servers = await withKeys(db, turn.orgId, turn.agentId, personId, machine, now);
  return {
    servers: servers.map(({ agentId: _, ...s }) => s),
    personId,
    from: new Map(servers.map((s) => [s.name, s.agentId])),
    later: later.flatMap((s) => (s.from ? [{ name: s.server.name, agent: s.from.name }] : [])),
  };
}

/**
 * The agent to ask for what a server left out would do: the one it comes from, by name, when that agent may use its
 * keys for this person though the right hand may not. Null when it may not either.
 */
export async function lenderInstead(
  db: Database,
  orgId: string,
  lent: RightHandServers,
  server: { name: string; keys?: string[] },
): Promise<string | null> {
  const agentId = lent.from.get(server.name);
  if (!agentId) return null;
  const closed = await keysOutOfReach(db, { orgId, agentId, userId: lent.personId }, server.keys ?? []);
  return closed.size > 0 ? null : ((await getAgentCached(db, orgId, agentId))?.name ?? null);
}

/** What the run's turn loaded, the last one's. */
async function loadedFrom(db: Executor, runId: string): Promise<LoadedFrom | null> {
  const [row] = await db
    .select({ from: sql<LoadedFrom>`${agentRunSteps.data}->'ownMcpFrom'` })
    .from(agentRunSteps)
    .where(
      and(
        eq(agentRunSteps.runId, runId),
        eq(agentRunSteps.kind, "context"),
        sql`${agentRunSteps.data}->'ownMcpFrom' is not null`,
      ),
    )
    .orderBy(desc(agentRunSteps.seq))
    .limit(1);
  return row?.from ?? null;
}

/**
 * The server behind a call the right hand makes, as its person may have it now, or null: read at every call, since the
 * server started with the turn and goes on running. The run is still theirs alone, the agent it came from still uses it
 * and answers them (or they still have it added), it is on, and its keys are ones they may still use. Held to the agent
 * the turn took it from: another that would give it now has other keys and other tools.
 */
export async function rightHandServerInUse(
  db: Executor,
  run: { orgId: string; agentId: string; runId: string },
  /** The server as its tools name it (`toolServerName`). */
  tools: string,
): Promise<(LentServer & { personId: string }) | null> {
  const reach = await rightHandReach(db, run);
  if (!reach?.full) return null;
  const loaded = await loadedFrom(db, run.runId);
  const was = loaded?.servers.find((s) => toolServerName(s.name) === tools);
  if (!loaded || !was) return null;
  const machine = await getMachine(db, run.orgId, loaded.machineId);
  const now = (await lentServers(db, run.orgId, reach.personId, machine)).find(
    (s) => s.on && s.server.name === was.name && (s.from?.id ?? null) === was.agentId,
  );
  if (!now || !(await runMayUseKeys(db, run, was.keys, was.agentId))) return null;
  return { ...now, personId: reach.personId };
}

/** The tool servers of a person's own right hand, as its page shows them; null where it can have none. */
export interface RightHandToolServers {
  /** The computer they are on: the one it thinks on. */
  computer: string;
  /**
   * `on`: the person's own choice. `waits`: why one that is on doesn't start: the others leave no room (`STARTS`), or
   * it needs a key this person may not use. `from`: the agent it comes from, by name; null for one on their computer.
   */
  servers: { name: string; on: boolean; waits: "room" | "key" | null; from: string | null }[];
}

/** The servers `actorId`'s own right hand may have where it thinks for them now, and which are on and start. */
export async function rightHandToolServers(
  db: Database,
  actorId: string,
  orgId: string,
): Promise<RightHandToolServers | null> {
  await requirePermission(db, actorId, orgId, "read");
  const id = await rightHandId(db, orgId);
  const [agent] = id
    ? await db
        .select()
        .from(agents)
        .where(and(eq(agents.orgId, orgId), eq(agents.id, id)))
    : [];
  const thinks = agent ? await thinkingAgent(db, agent, actorId) : null;
  if (!agent || thinks?.brain !== "claude_code" || !thinks.machineId) return null;
  const machine = await getMachine(db, orgId, thinks.machineId);
  const servers = oneEach(await lentServers(db, orgId, actorId, machine));
  if (!machine || servers.length === 0) return null;
  const { now, later } = starting(servers);
  const keyed = (await withKeys(db, orgId, agent.id, actorId, machine, now)).filter((s) => s.keys);
  const seat = { orgId, agentId: agent.id, userId: actorId };
  const closed = await Promise.all(keyed.map((s) => keysOutOfReach(db, seat, s.keys ?? [], s.agentId)));
  const keyless = new Set(keyed.flatMap((s, i) => (closed[i]?.size ? [s.name] : [])));
  return {
    computer: machine.name,
    servers: servers.map((s) => ({
      name: s.server.name,
      on: s.on,
      waits: later.includes(s) ? "room" : keyless.has(s.server.name) ? "key" : null,
      from: s.from?.name ?? null,
    })),
  };
}

/**
 * A person turns one of their own right hand's servers on or off, for their own conversation with it alone. Only one it
 * may have (`rightHandToolServers`): nothing here gives a server that no agent and no computer of theirs does.
 */
export async function setRightHandToolServer(
  deps: { db: Database; told?: (orgId: string) => Promise<void> },
  actorId: string,
  orgId: string,
  server: string,
  on: boolean,
): Promise<RightHandToolServers> {
  const has = async () => {
    const all = await rightHandToolServers(deps.db, actorId, orgId);
    if (all?.servers.some((s) => s.name === server)) return all;
    throw new NotFoundError("Not a tool server your right hand has");
  };
  await has();
  await setSeatToolServer(deps.db, orgId, actorId, server, on, deps.told);
  await recordAudit(deps.db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "right_hand.tool_server",
    target: { type: "agent", id: await rightHandId(deps.db, orgId) },
    details: { server, on },
  });
  // Read again: one more or one less changes which of the others have room.
  return has();
}
