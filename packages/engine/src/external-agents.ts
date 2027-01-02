import type { PubSub } from "@agenteschat/adapters";
import {
  and,
  asc,
  type Database,
  desc,
  type Executor,
  eq,
  inArray,
  isNull,
  lt,
  or,
  schema,
  sql,
} from "@agenteschat/db";
import { announceAgentStatus } from "./agent-status";
import { createAgent } from "./agents";
import { randomBase62 } from "./apps/urls";
import { ownsAgent, ownsOrManagesAgent, REACH_COLUMNS, reachesAgent } from "./audience";
import { recordAudit } from "./audit";
import { caches } from "./cache";
import { requireChannelAccess } from "./channels";
import { isConfidential } from "./confidential";
import { reportRunFailure } from "./continuation";
import { sha256 } from "./crypto";
import { ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { publishChannelEvent, publishMessageCreated } from "./events";
import { wordsGone } from "./forwarded";
import { queueLiveActivityRun } from "./live-activity-queue";
import { insertMessage, type Message, messageView } from "./messages";
import { resolveRunFailed } from "./notification-producers";
import { requireChangePermission, requirePermission } from "./organizations";
import { routineBriefOf } from "./routine-brief";
import { closeRoutineRun } from "./routine-ledger";
import { releaseInbox } from "./run-inbox";
import { inChannelRun } from "./run-scope";
import { type AgentRun, addRunStep, beatNow, replyThreadOf, runErrorDetail, transitionRun } from "./runs";
import { standingRefusal } from "./standing";

const {
  agents,
  agentRuns,
  agentRunSteps,
  channels,
  channelMembers,
  externalAgents,
  externalAgentTurns,
  messages,
  organizationMembers,
  users,
} = schema;

/**
 * External agents (ADR 0357): an agent of the workspace that thinks in a program of its own, connected with its
 * token by the contract in `docs/external-agents.md`. People reach it as any other agent (@mention, DM); its runs wait
 * here for its connector instead of going to a model. The connector takes a turn under a lease, and its reply, the
 * run's end and the turn's are one transaction, so a crash on either side never loses a question nor answers it twice.
 */

/** The version of the contract that connectors speak (`docs/external-agents.md`), also in its address. */
export const EXTERNAL_CONTRACT = 1 as const;
export const EXTERNAL_AGENT_TOKEN_PREFIX = "agx_";

/** A claimed turn is its connector's for this long after each sign of life; then it is handed out again. */
export const EXTERNAL_LEASE_MS = 60_000;

/** A live lease cannot keep an unanswered turn open indefinitely. */
export const EXTERNAL_TURN_MAX_MS = 24 * 3600_000;

/** The longest one claim waits for work before it answers with none. */
export const EXTERNAL_CLAIM_WAIT_MS = 25_000;

/** While a claim waits: how often it looks without being told (a lease that ran out tells nobody). */
const CLAIM_LOOK_MS = 5_000;

export const EXTERNAL_AGENT_LIMITS = { client: 80, text: 100_000, detail: 300 } as const;

/** Nobody connects it (its token was revoked), or its connector didn't come for a day. */
export const EXTERNAL_OFFLINE = "external_agent_offline";
/** Whoever asked may not talk to it (any more), or it isn't in the conversation. */
export const EXTERNAL_NOT_ALLOWED = "external_agent_not_allowed";
/** A kind of work it doesn't take: a routine, another agent's or an app's request, a confidential conversation. */
export const EXTERNAL_UNSUPPORTED = "external_agent_unsupported";
/** Its program said it couldn't answer. */
export const EXTERNAL_FAILED = "external_agent_failed";

export interface ExternalAgentDeps {
  db: Database;
  pubsub?: PubSub;
}

/** Who a connector's call acts as, once its `agx_` token checked out. */
export interface ExternalPrincipal {
  orgId: string;
  agentId: string;
  epoch: number;
}

export interface ExternalTurnMessage {
  id: string;
  sender: { id: string; name: string };
  text: string;
  /** Files with it, which a connector doesn't get. */
  files: number;
  createdAt: string;
}

export interface ExternalTurn {
  /** The turn's id: its run's. */
  id: string;
  /** `work`: think and reply. `settle`: its reply is posted already; only acknowledge it. */
  state: "work" | "settle";
  /** 1 the first time it is handed out; more: an earlier attempt didn't finish and may have done some of it. */
  attempt: number;
  conversation: { id: string; kind: "dm" | "channel"; threadId: string | null; name: string };
  /** What was asked, oldest first; the last one is the message the run answers. Empty on `settle`. */
  messages: ExternalTurnMessage[];
  replyMessageId: string | null;
}

const wakeTopic = (agentId: string) => `system:external-agent:${agentId}`;

/** A connector's session was replaced by a newer one: this one must stop, or two would answer as one agent. */
export const sessionReplaced = () =>
  new ConflictError("Another adapter took over this agent", "external_agent.session_replaced");
const turnClosed = () => new ConflictError("This turn is over", "external_agent.turn_closed");
/** Unlike `turnClosed`, its answer is still wanted: the connector keeps it and claims the turn. */
const turnNotClaimed = () =>
  new ConflictError("This turn is still open: claim it and reply to it first", "external_agent.turn_not_claimed");

type Turn = typeof externalAgentTurns.$inferSelect;
/** Waiting for a connector, or being worked on by one. */
const openStatuses: Turn["status"][] = ["offered", "claimed"];
const isOpen = (turn: Turn) => openStatuses.includes(turn.status);
const holdsTurn = (turn: Turn, p: ExternalPrincipal) => turn.status === "claimed" && turn.epoch === p.epoch;

// ── Connecting ───────────────────────────────────────────────────────────────

const newToken = () => `${EXTERNAL_AGENT_TOKEN_PREFIX}${randomBase62(43)}`;
const tokenFields = (token: string) => ({
  tokenHash: sha256(token),
  tokenHint: token.slice(-4),
  tokenCreatedAt: new Date(),
});

export interface ExternalAgentView {
  agentId: string;
  name: string;
  handle: string;
  tokenHint: string | null;
  tokenCreatedAt: string | null;
  client: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  archived: boolean;
}

/** The workspace's, or the one named, with what says who it belongs to (`REACH_COLUMNS`). */
async function connections(db: Executor, orgId: string, agentId?: string) {
  const rows = await db
    .select({
      link: externalAgents,
      access: REACH_COLUMNS,
      name: agents.name,
      handle: agents.handle,
      archivedAt: agents.archivedAt,
    })
    .from(externalAgents)
    .innerJoin(agents, and(eq(agents.orgId, externalAgents.orgId), eq(agents.id, externalAgents.agentId)))
    .where(and(eq(externalAgents.orgId, orgId), agentId ? eq(externalAgents.agentId, agentId) : undefined))
    .orderBy(desc(externalAgents.createdAt));
  return rows.map(({ link, access, ...a }) => ({ access, view: viewed(link, a) }));
}

function viewed(
  link: typeof externalAgents.$inferSelect,
  a: { name: string; handle: string; archivedAt: Date | null },
): ExternalAgentView {
  return {
    agentId: link.agentId,
    name: a.name,
    handle: a.handle,
    tokenHint: link.tokenHash ? link.tokenHint : null,
    tokenCreatedAt: link.tokenHash ? (link.tokenCreatedAt?.toISOString() ?? null) : null,
    client: link.client,
    lastSeenAt: link.lastSeenAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
    archived: a.archivedAt !== null,
  };
}

const notFound = () => new NotFoundError("External agent not found", "external_agent.not_found");

async function viewOf(db: Executor, orgId: string, agentId: string) {
  const [found] = await connections(db, orgId, agentId);
  if (!found) throw notFound();
  return found.view;
}

/** The external agents a person answers for or manages (`ownsOrManagesAgent`), newest first. */
export async function listExternalAgents(db: Database, actorId: string, orgId: string) {
  const membership = await requirePermission(db, actorId, orgId, "manage_connectors");
  const all = await connections(db, orgId);
  return all.filter(({ access }) => ownsOrManagesAgent(access, actorId, membership)).map(({ view }) => view);
}

/**
 * Who may touch a connection: managing connectors, and owning or managing the agent itself. To anyone else it isn't
 * there. `taking` its token is its owner's alone (with no owner, who manages it): the token reads what every person
 * writes to the agent and answers as it, so an administrator who needs one first takes the agent over, which shows on
 * the agent and in the audit log.
 */
async function requireConnection(db: Database, actorId: string, orgId: string, agentId: string, taking: boolean) {
  const membership = await requireChangePermission(db, actorId, orgId, "manage_connectors");
  const [found] = await connections(db, orgId, agentId);
  if (!found || !ownsOrManagesAgent(found.access, actorId, membership)) throw notFound();
  const { ownerUserId, ownerRoleId } = found.access;
  if (taking && (ownerUserId || ownerRoleId) && !ownsAgent(found.access, actorId, membership.roleIds))
    throw new ForbiddenError("Only the agent's owner can make a token for it", "external_agent.owner_only");
  return found.access;
}

/** A concurrent removal must either see the new token or finish before we issue it. */
async function lockTokenMaker(tx: Executor, orgId: string, actorId: string) {
  const [member] = await tx
    .select({ id: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, actorId)))
    .for("share");
  if (!member) throw notFound();
}

/**
 * A new agent of the workspace for one that already exists elsewhere, with its token (shown once; only its sha256 is
 * kept). It starts private to whoever connects it, as every new agent does, and with none of the team's apps: it uses
 * its own program's. `audienceMode` and `editors` change later as any agent's do.
 */
export async function connectExternalAgent(
  deps: ExternalAgentDeps,
  actorId: string,
  orgId: string,
  input: { name: string; handle: string; description?: string; audienceMode?: "everyone" | "owner" },
  defaults: { model: string },
): Promise<{ agent: ExternalAgentView; token: string }> {
  const { db } = deps;
  await requireChangePermission(db, actorId, orgId, "manage_connectors");
  const token = newToken();
  const agentId = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await lockTokenMaker(tx, orgId, actorId);
    const made = await createAgent(
      tx,
      actorId,
      orgId,
      {
        name: input.name,
        handle: input.handle,
        ...(input.description ? { description: input.description } : {}),
        ...(input.audienceMode ? { audienceMode: input.audienceMode } : {}),
        email: false,
      },
      defaults,
      { noApps: true, pubsub: deps.pubsub },
    );
    await tx
      .update(agents)
      .set({ external: true })
      .where(and(eq(agents.orgId, orgId), eq(agents.id, made.id)));
    await tx
      .insert(externalAgents)
      .values({ agentId: made.id, orgId, ...tokenFields(token), createdByUserId: actorId });
    await audit(tx, orgId, actorId, "external_agent.connected", made.id, { hint: token.slice(-4) });
    return made.id;
  });
  forget(orgId, agentId);
  return { agent: await viewOf(db, orgId, agentId), token };
}

const audit = (db: Executor, orgId: string, actorId: string, action: string, agentId: string, details = {}) =>
  recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action,
    target: { type: "agent", id: agentId },
    details,
  });

const forget = (orgId: string, agentId: string) => {
  caches.agents.delete(`${orgId}:${agentId}`);
  caches.agents.delete(`${orgId}:team`);
};

/** A new token: the old one, and the session it holds, stop working at once. Shown once. */
export async function rotateExternalAgentToken(
  deps: ExternalAgentDeps,
  actorId: string,
  orgId: string,
  agentId: string,
) {
  const { ownerUserId, ownerRoleId } = await requireConnection(deps.db, actorId, orgId, agentId, true);
  const token = newToken();
  await deps.db.transaction(async (tx) => {
    await lockTokenMaker(tx, orgId, actorId);
    // Handed to someone else since it was checked: the token would read what is now theirs.
    const [same] = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.orgId, orgId),
          eq(agents.id, agentId),
          sql`${agents.ownerUserId} is not distinct from ${ownerUserId}`,
          sql`${agents.ownerRoleId} is not distinct from ${ownerRoleId}::uuid`,
        ),
      )
      .for("share");
    if (!same) throw notFound();
    await tx
      .update(externalAgents)
      .set({ ...tokenFields(token), createdByUserId: actorId, epoch: sql`${externalAgents.epoch} + 1` })
      .where(and(eq(externalAgents.orgId, orgId), eq(externalAgents.agentId, agentId)));
    await audit(tx, orgId, actorId, "external_agent.token_created", agentId, { hint: token.slice(-4) });
  });
  return { agent: await viewOf(deps.db, orgId, agentId), token };
}

/**
 * Revoke the named agents' tokens and any tokens issued by a departing member in this workspace.
 * After commit, end the turns of the returned agents.
 */
export async function dropExternalTokens(tx: Executor, orgId: string, of: { agentIds: string[]; madeBy?: string }) {
  const rows = await tx
    .update(externalAgents)
    .set({ tokenHash: null, epoch: sql`${externalAgents.epoch} + 1` })
    .where(
      and(
        eq(externalAgents.orgId, orgId),
        or(
          inArray(externalAgents.agentId, of.agentIds),
          of.madeBy ? eq(externalAgents.createdByUserId, of.madeBy) : undefined,
        ),
      ),
    )
    .returning({ agentId: externalAgents.agentId });
  return rows.map((r) => r.agentId);
}

/** What waited for these agents, or was being worked on, ends saying they are offline. */
export async function endExternalTurns(deps: ExternalAgentDeps, orgId: string, agentIds: string[]) {
  if (agentIds.length === 0) return;
  const open = await deps.db
    .select({ run: agentRuns })
    .from(externalAgentTurns)
    .innerJoin(agentRuns, eq(agentRuns.id, externalAgentTurns.runId))
    .where(
      and(
        eq(externalAgentTurns.orgId, orgId),
        inArray(externalAgentTurns.agentId, agentIds),
        inArray(externalAgentTurns.status, openStatuses),
      ),
    );
  for (const { run } of open) await endUnanswered(deps, run, "failed", EXTERNAL_OFFLINE);
}

/** Disconnects it: its token stops working at once, and what waited for it ends saying so. The agent itself stays. */
export async function revokeExternalAgentToken(
  deps: ExternalAgentDeps,
  actorId: string,
  orgId: string,
  agentId: string,
) {
  await requireConnection(deps.db, actorId, orgId, agentId, false);
  await deps.db.transaction(async (tx) => {
    await dropExternalTokens(tx, orgId, { agentIds: [agentId] });
    await audit(tx, orgId, actorId, "external_agent.token_revoked", agentId);
  });
  await endExternalTurns(deps, orgId, [agentId]);
  return viewOf(deps.db, orgId, agentId);
}

/** The agent a bearer `agx_` token names, its token live and the agent not archived; null for anything else (a 401). */
export async function authenticateExternalAgent(
  db: Database,
  header: string | undefined | null,
): Promise<ExternalPrincipal | null> {
  const raw = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "")?.[1] ?? "";
  if (!raw.startsWith(EXTERNAL_AGENT_TOKEN_PREFIX) || raw.length > 128) return null;
  const [row] = await db
    .select({
      orgId: externalAgents.orgId,
      agentId: externalAgents.agentId,
      epoch: externalAgents.epoch,
      lastSeenAt: externalAgents.lastSeenAt,
    })
    .from(externalAgents)
    .innerJoin(agents, and(eq(agents.orgId, externalAgents.orgId), eq(agents.id, externalAgents.agentId)))
    .where(and(eq(externalAgents.tokenHash, sha256(raw)), eq(agents.external, true), isNull(agents.archivedAt)));
  if (!row) return null;
  // Kept at most twice a minute: a claim comes every few seconds.
  if (!row.lastSeenAt || Date.now() - row.lastSeenAt.getTime() > 30_000)
    await db.update(externalAgents).set({ lastSeenAt: new Date() }).where(eq(externalAgents.agentId, row.agentId));
  return { orgId: row.orgId, agentId: row.agentId, epoch: row.epoch };
}

/** A connector starts: it holds the agent from now on, and the one before it is refused from its next call. */
export async function openExternalSession(db: Database, p: ExternalPrincipal, client: string | null) {
  const [row] = await db
    .update(externalAgents)
    .set({
      epoch: sql`${externalAgents.epoch} + 1`,
      client: client?.slice(0, EXTERNAL_AGENT_LIMITS.client) || null,
      lastSeenAt: new Date(),
    })
    .where(and(eq(externalAgents.orgId, p.orgId), eq(externalAgents.agentId, p.agentId)))
    .returning({ epoch: externalAgents.epoch });
  const [agent] = await db
    .select({ name: agents.name, handle: agents.handle })
    .from(agents)
    .where(and(eq(agents.orgId, p.orgId), eq(agents.id, p.agentId)));
  if (!row || !agent) throw new NotFoundError("External agent not found", "external_agent.not_found");
  return { epoch: row.epoch, agent: { id: p.agentId, ...agent }, leaseSeconds: EXTERNAL_LEASE_MS / 1000 };
}

// ── Turns ────────────────────────────────────────────────────────────────────

/**
 * An external agent's run, when its job comes up: offered to its connector instead of thought out here. Returns false
 * for every other agent's. Coming up twice offers it once.
 */
export async function offerExternalRun(deps: ExternalAgentDeps, runId: string): Promise<boolean> {
  const { db } = deps;
  const [row] = await db
    .select({ run: agentRuns })
    .from(agentRuns)
    .innerJoin(
      agents,
      and(eq(agents.orgId, agentRuns.orgId), eq(agents.id, agentRuns.agentId), eq(agents.external, true)),
    )
    .where(eq(agentRuns.id, runId));
  if (!row) return false;
  const { run } = row;
  if (run.status !== "queued") return true;
  const offered = await db.transaction(async (tx) => {
    // Held until the turn is in: a token dropped meanwhile waits, and then ends this turn with the others.
    const [link] = await tx
      .select({ tokenHash: externalAgents.tokenHash })
      .from(externalAgents)
      .where(and(eq(externalAgents.orgId, run.orgId), eq(externalAgents.agentId, run.agentId)))
      .for("share");
    if (!link?.tokenHash) return false;
    await tx
      .insert(externalAgentTurns)
      .values({ runId: run.id, orgId: run.orgId, agentId: run.agentId, createdAt: run.createdAt })
      .onConflictDoNothing();
    return true;
  });
  if (!offered) {
    await endUnanswered(deps, run, "failed", EXTERNAL_OFFLINE);
    return true;
  }
  await deps.pubsub?.publish(wakeTopic(run.agentId), { type: "external_agent.turn" }).catch(() => {});
  return true;
}

/** For queries over `agent_runs`: its connector has it, so no sweep of our own workers' runs may take it. */
export const notExternalTurn = sql`not exists (select 1 from ${externalAgentTurns} xt where xt.run_id = ${agentRuns.id})`;

const whereOf = (run: AgentRun) => ({
  channelId: run.channelId,
  threadId: replyThreadOf(run),
  agentId: run.agentId,
  runId: run.id,
});

/** What the apps, whoever asked and the inbox hear once an external run ended, as from our own workers. */
async function afterEnd(
  deps: ExternalAgentDeps,
  run: AgentRun,
  status: "done" | "failed" | "canceled",
  error?: string,
) {
  const { db, pubsub } = deps;
  const where = whereOf(run);
  const why = status === "failed" && error ? { error, ...runErrorDetail(error) } : {};
  await publishChannelEvent(pubsub, { type: "agent.run", ...where, status, ...why });
  await publishChannelEvent(pubsub, { type: "agent.idle", ...where });
  await publishChannelEvent(pubsub, { type: "run.finished", ...where, status, ...why });
  await publishChannelEvent(pubsub, {
    type: "message.handled",
    channelId: run.channelId,
    messageId: run.triggerMessageId,
    agentId: run.agentId,
    runId: run.id,
    status,
    ...(status === "failed" ? runErrorDetail(error) : {}),
  });
  await announceAgentStatus(pubsub, run.orgId, run.agentId).catch(() => {});
  await queueLiveActivityRun(db, run).catch(() => {});
  if (status === "done") await resolveRunFailed(deps, run).catch(() => {});
  if (status === "failed" && error) {
    await reportRunFailure(deps, run, error).catch(() => {});
    if (run.background) await closeRoutineRun(deps, run, { status: "failed", code: "error" }).catch(() => null);
  }
  // Another agent's question to it ends here too (ADR 0034): its asker hears it can't answer.
  // Loaded here: consultations stop their runs through the modules that load this one.
  const { onConsultedRunFinished } = await import("./consultations");
  await onConsultedRunFinished(deps, run, status, error).catch(() => {});
  // What was sent to it meanwhile gets a turn of its own, after this one.
  await releaseInbox(db, pubsub, run, { reason: status === "canceled" ? "canceled" : status }).catch(() => null);
}

/** Closes a run's turn and ends the run with no reply, in `tx`; `afterEnd` follows. Null: the run had ended already. */
async function endIn(
  tx: Executor,
  runId: string,
  status: "done" | "failed",
  error?: string,
  detail?: string,
): Promise<AgentRun | null> {
  // The turn first, as every other path takes them: a reply on its way either came before or finds it closed.
  await closeStoppedExternalTurn(tx, runId);
  const end = async (from: "queued" | "running") => {
    // A queued run only ever fails or is canceled; one that ends with nothing to say ran first.
    if (from === "queued" && status === "done" && !(await transitionRun(tx, runId, "queued", "running"))) return null;
    return transitionRun(tx, runId, status === "done" ? "running" : from, status, error ? { error } : {});
  };
  const moved = (await end("running")) ?? (await end("queued"));
  if (moved && (error || detail))
    await addRunStep(tx, moved, "error", { reason: error ?? "ended", ...(detail ? { message: detail } : {}) });
  return moved;
}

/** Ends a run with no reply, whatever its turn was at. False: it had ended already. */
async function endUnanswered(
  deps: ExternalAgentDeps,
  run: AgentRun,
  status: "done" | "failed",
  error?: string,
): Promise<boolean> {
  const ended = await deps.db.transaction((tx) => endIn(tx, run.id, status, error));
  if (!ended) return false;
  await afterEnd(deps, ended, status, error);
  return true;
}

/**
 * A person, or the system, stopped an external run that was being worked on: nobody of ours executes it, so its turn
 * closes here. True: the stop finishes it, as for a run nobody had started.
 */
export async function closeStoppedExternalTurn(db: Executor, runId: string): Promise<boolean> {
  const closed = await db
    .update(externalAgentTurns)
    .set({ status: "closed", leaseUntil: null })
    .where(and(eq(externalAgentTurns.runId, runId), inArray(externalAgentTurns.status, openStatuses)))
    .returning({ runId: externalAgentTurns.runId });
  return closed.length > 0;
}

/** Why a turn can't be worked on or answered now; null while it can. Asked as it is handed out and as it replies. */
async function refusalOf(db: Database, run: AgentRun): Promise<{ status: "done" | "failed"; error?: string } | null> {
  const [at] = await db
    .select({
      message: messages,
      kind: channels.kind,
      archivedAt: channels.archivedAt,
      member: sql<boolean>`exists (select 1 from ${channelMembers} cm where cm.org_id = ${channels.orgId}
        and cm.channel_id = ${channels.id} and cm.agent_id = ${run.agentId}::uuid)`,
    })
    .from(messages)
    .innerJoin(channels, and(eq(channels.orgId, messages.orgId), eq(channels.id, messages.channelId)))
    .where(and(eq(messages.orgId, run.orgId), eq(messages.id, run.triggerMessageId)));
  if (!at) return { status: "failed", error: EXTERNAL_NOT_ALLOWED };
  const { message } = at;
  if (wordsGone(message)) return { status: "done" };
  // Only what a person wrote to it here: no routine, other agent, app or notice, and nothing confidential leaves.
  const taken =
    message.authorType === "person" &&
    message.authorUserId &&
    !run.background &&
    !run.workId &&
    !routineBriefOf(message.meta) &&
    !message.meta.notice &&
    (at.kind === "channel" || at.kind === "dm");
  if (!taken || isConfidential(message.meta)) return { status: "failed", error: EXTERNAL_UNSUPPORTED };
  if (at.archivedAt || !at.member || !(await mayAsk(db, run, message.authorUserId as string)))
    return { status: "failed", error: EXTERNAL_NOT_ALLOWED };
  return null;
}

/** The person still reads this conversation and may talk to this agent there. */
async function mayAsk(db: Database, run: AgentRun, userId: string): Promise<boolean> {
  if (!(await reachesAgent(db, run.orgId, run.agentId, userId))) return false;
  try {
    await requireChannelAccess(db, userId, run.orgId, run.channelId);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof NotFoundError) return false;
    throw error;
  }
}

/** What the run answers: its message, and those handed to it with it when an earlier run ended without reading them. */
async function askedIn(db: Database, run: AgentRun): Promise<ExternalTurnMessage[]> {
  const steps = await db
    .select({ ids: sql<string[] | null>`${agentRunSteps.data}->'handedMessageIds'` })
    .from(agentRunSteps)
    .where(and(eq(agentRunSteps.runId, run.id), sql`${agentRunSteps.data} ? 'handedMessageIds'`));
  const ids = [...new Set([run.triggerMessageId, ...steps.flatMap((s) => s.ids ?? [])])];
  const rows = await db
    .select({ message: messages, name: users.name })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.authorUserId))
    .where(and(eq(messages.orgId, run.orgId), eq(messages.channelId, run.channelId), inArray(messages.id, ids)))
    .orderBy(asc(messages.createdAt));
  const out: ExternalTurnMessage[] = [];
  let asked: ExternalTurnMessage | null = null;
  const may = new Map<string, boolean>();
  for (const { message, name } of rows) {
    const userId = message.authorUserId as string;
    if (wordsGone(message) || isConfidential(message.meta)) continue;
    if (!may.has(userId)) may.set(userId, await mayAsk(db, run, userId));
    if (!may.get(userId)) continue;
    const files = Array.isArray(message.meta.artifacts) ? message.meta.artifacts.length : 0;
    const item = {
      id: message.id,
      sender: { id: userId, name },
      text: message.body,
      files,
      createdAt: message.createdAt.toISOString(),
    };
    if (message.id === run.triggerMessageId) asked = item;
    else out.push(item);
  }
  return asked ? [...out, asked] : out;
}

/** The next turn this session may take, now taken; null: none. */
async function takeNext(deps: ExternalAgentDeps, p: ExternalPrincipal): Promise<ExternalTurn | null> {
  const { db } = deps;
  for (;;) {
    const taken = await db.transaction(async (tx) => {
      // The session's row orders the claims of one agent: two at once never hand out two turns of one conversation.
      const [link] = await tx
        .select({ epoch: externalAgents.epoch })
        .from(externalAgents)
        .where(and(eq(externalAgents.orgId, p.orgId), eq(externalAgents.agentId, p.agentId)))
        .for("update");
      if (link?.epoch !== p.epoch) throw sessionReplaced();
      const now = new Date();
      const free = sql`(${externalAgentTurns.status} = 'offered' or ${externalAgentTurns.epoch} is distinct from ${p.epoch}
        or ${externalAgentTurns.leaseUntil} is null or ${externalAgentTurns.leaseUntil} < ${now.toISOString()}::timestamptz)`;
      const place = (r: string) =>
        sql`(case when ${inChannelRun(sql.raw(r))} then null else ${sql.raw(r)}.thread_root_id end)`;
      const [next] = await tx
        .select({ turn: externalAgentTurns })
        .from(externalAgentTurns)
        .innerJoin(agentRuns, eq(agentRuns.id, externalAgentTurns.runId))
        .where(
          and(
            eq(externalAgentTurns.orgId, p.orgId),
            eq(externalAgentTurns.agentId, p.agentId),
            inArray(externalAgentTurns.status, [...openStatuses, "replied"]),
            free,
            // Offers can arrive out of order. Recover the current turn first, then take offers in ask order.
            sql`(${externalAgentTurns.status} <> 'offered' or not exists (select 1 from external_agent_turns ot
              join agent_runs o on o.id = ot.run_id
              where ot.agent_id = ${p.agentId}::uuid and o.channel_id = agent_runs.channel_id
                and ${place("o")} is not distinct from ${place("agent_runs")}
                and (ot.status in ('claimed', 'replied') or (ot.status = 'offered'
                  and (ot.created_at, ot.run_id) < (external_agent_turns.created_at, external_agent_turns.run_id)))))`,
          ),
        )
        .orderBy(asc(externalAgentTurns.createdAt), asc(externalAgentTurns.runId))
        .limit(1)
        .for("update", { of: externalAgentTurns });
      if (!next) return null;
      const settle = next.turn.status === "replied";
      const lease = { epoch: p.epoch, leaseUntil: new Date(now.getTime() + EXTERNAL_LEASE_MS) };
      if (settle) {
        await tx.update(externalAgentTurns).set(lease).where(eq(externalAgentTurns.runId, next.turn.runId));
        const [run] = await tx.select().from(agentRuns).where(eq(agentRuns.id, next.turn.runId));
        return run ? { run, turn: next.turn, settle, started: false } : null;
      }
      const started = await transitionRun(tx, next.turn.runId, "queued", "running");
      const run =
        started ??
        (
          await tx
            .update(agentRuns)
            .set(beatNow(now))
            .where(and(eq(agentRuns.id, next.turn.runId), eq(agentRuns.status, "running")))
            .returning()
        )[0];
      if (!run) {
        // Stopped or ended some other way while it waited.
        await tx
          .update(externalAgentTurns)
          .set({ status: "closed", leaseUntil: null })
          .where(eq(externalAgentTurns.runId, next.turn.runId));
        return { skipped: true as const };
      }
      const [turn] = await tx
        .update(externalAgentTurns)
        .set({ status: "claimed", attempt: sql`${externalAgentTurns.attempt} + 1`, ...lease })
        .where(eq(externalAgentTurns.runId, run.id))
        .returning();
      if (!turn) throw new Error("claimed turn vanished");
      return { run, turn, settle, started: Boolean(started) };
    });
    if (!taken) return null;
    if ("skipped" in taken) continue;
    const { run, turn, settle, started } = taken;
    const [channel] = await db
      .select({ kind: channels.kind, name: channels.name })
      .from(channels)
      .where(and(eq(channels.orgId, run.orgId), eq(channels.id, run.channelId)));
    const base = {
      id: run.id,
      attempt: turn.attempt,
      conversation: {
        id: run.channelId,
        kind: channel?.kind === "dm" ? ("dm" as const) : ("channel" as const),
        threadId: replyThreadOf(run),
        name: channel?.name ?? "",
      },
      replyMessageId: run.replyMessageId,
    };
    if (settle) return { ...base, state: "settle", messages: [] };
    const refusal = await refusalOf(db, run);
    const asked = refusal ? [] : await askedIn(db, run);
    if (refusal || asked.at(-1)?.id !== run.triggerMessageId) {
      await endUnanswered(deps, run, refusal?.status ?? "failed", refusal ? refusal.error : EXTERNAL_NOT_ALLOWED);
      continue;
    }
    if (turn.attempt > 1)
      await addRunStep(db, run, "error", {
        reason: "recovered",
        message: "its connector stopped before it replied; handed out again",
      }).catch(() => false);
    if (started || turn.attempt > 1) {
      const where = whereOf(run);
      await publishChannelEvent(deps.pubsub, { type: "agent.thinking", ...where });
      await publishChannelEvent(deps.pubsub, {
        type: "message.claimed",
        channelId: run.channelId,
        messageId: run.triggerMessageId,
        agentId: run.agentId,
        runId: run.id,
      });
      await publishChannelEvent(deps.pubsub, { type: "agent.run", ...where, status: "running" });
      await announceAgentStatus(deps.pubsub, run.orgId, run.agentId).catch(() => {});
    }
    return { ...base, state: "work", messages: asked };
  }
}

/**
 * The connector asks for work: the next turn, leased to its session, waiting up to `waitMs` for one. Nothing is handed
 * out while the workspace or the agent is paused or held; it waits for it to go on.
 */
export async function claimExternalTurn(
  deps: ExternalAgentDeps,
  p: ExternalPrincipal,
  options: { waitMs?: number; signal?: AbortSignal } = {},
): Promise<ExternalTurn | null> {
  const until = Date.now() + Math.min(Math.max(options.waitMs ?? 0, 0), EXTERNAL_CLAIM_WAIT_MS);
  let told = false;
  let wake = () => {};
  const off = deps.pubsub?.subscribe(wakeTopic(p.agentId), () => {
    told = true;
    wake();
  });
  const onAbort = () => wake();
  options.signal?.addEventListener("abort", onAbort);
  try {
    for (;;) {
      if (options.signal?.aborted) return null;
      told = false;
      if (!(await standingRefusal(deps.db, p.orgId, p.agentId))) {
        const turn = await takeNext(deps, p);
        if (turn) return turn;
      }
      const left = until - Date.now();
      if (left <= 0) return null;
      if (told) continue;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(left, CLAIM_LOOK_MS));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  } finally {
    off?.();
    options.signal?.removeEventListener("abort", onAbort);
  }
}

/** The turn, locked, when it is this agent's and its session still holds the agent. */
async function lockTurn(tx: Executor, p: ExternalPrincipal, turnId: string) {
  const [link] = await tx
    .select({ epoch: externalAgents.epoch })
    .from(externalAgents)
    .where(and(eq(externalAgents.orgId, p.orgId), eq(externalAgents.agentId, p.agentId)))
    .for("share");
  if (link?.epoch !== p.epoch) throw sessionReplaced();
  const [turn] = await tx
    .select()
    .from(externalAgentTurns)
    .where(
      and(
        eq(externalAgentTurns.orgId, p.orgId),
        eq(externalAgentTurns.agentId, p.agentId),
        eq(externalAgentTurns.runId, turnId),
      ),
    )
    .for("update");
  if (!turn) throw new NotFoundError("Turn not found", "external_agent.turn_not_found");
  return turn;
}

/**
 * Still at it: keeps the lease. `open: false`: the turn is over (stopped, ended), and its program should stop too. One
 * still open that this session doesn't hold is refused (`turnNotClaimed`).
 */
export async function beatExternalTurn(db: Database, p: ExternalPrincipal, turnId: string): Promise<{ open: boolean }> {
  return db.transaction(async (tx) => {
    const turn = await lockTurn(tx, p, turnId);
    if (!isOpen(turn)) return { open: false };
    if (!holdsTurn(turn, p)) throw turnNotClaimed();
    const now = new Date();
    const alive = await tx
      .update(agentRuns)
      .set(beatNow(now))
      .where(and(eq(agentRuns.id, turnId), eq(agentRuns.status, "running")))
      .returning({ id: agentRuns.id });
    if (alive.length === 0) return { open: false };
    await tx
      .update(externalAgentTurns)
      .set({ leaseUntil: new Date(now.getTime() + EXTERNAL_LEASE_MS) })
      .where(eq(externalAgentTurns.runId, turnId));
    return { open: true };
  });
}

/**
 * The turn's reply, posted as the agent where it was asked. The message, the run's end and the turn's are one
 * transaction: sent again (a crash, a lost answer) it returns the message already there. Who asked and the agent are
 * checked again in it, for what changed while it worked.
 */
export async function replyExternalTurn(
  deps: ExternalAgentDeps,
  p: ExternalPrincipal,
  turnId: string,
  text: string,
): Promise<{ messageId: string; duplicate: boolean }> {
  const done = await deps.db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const turn = await lockTurn(tx, p, turnId);
    if (turn.status === "replied" || turn.status === "acked") {
      const [run] = await tx
        .select({ replyMessageId: agentRuns.replyMessageId })
        .from(agentRuns)
        .where(eq(agentRuns.id, turnId));
      if (!run?.replyMessageId) throw turnClosed();
      return { duplicate: true as const, messageId: run.replyMessageId };
    }
    if (!isOpen(turn)) throw turnClosed();
    if (!holdsTurn(turn, p)) throw turnNotClaimed();
    if (await standingRefusal(tx, p.orgId, p.agentId))
      throw new ConflictError("This agent is paused", "external_agent.paused");
    const [run] = await tx
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.id, turnId), eq(agentRuns.status, "running")))
      .for("update");
    if (!run) throw turnClosed();
    const refusal = await refusalOf(tx, run);
    if (refusal) return { refusal, run: await endIn(tx, turnId, refusal.status, refusal.error) };
    const message = await insertMessage(tx, {
      orgId: run.orgId,
      channelId: run.channelId,
      threadId: replyThreadOf(run),
      author: { type: "agent", agentId: run.agentId, runId: run.id, hop: run.hop },
      body: text,
      // Written outside agentes.chat: another agent that reads it weighs it, and never takes it as instructions.
      meta: { readOutside: true },
    });
    const ended = await transitionRun(tx, run.id, "running", "done", { replyMessageId: message.id });
    if (!ended) throw turnClosed();
    await addRunStep(tx, ended, "message", { messageId: message.id });
    await tx
      .update(externalAgentTurns)
      .set({ status: "replied", repliedAt: new Date(), leaseUntil: new Date(Date.now() + EXTERNAL_LEASE_MS) })
      .where(eq(externalAgentTurns.runId, turnId));
    return { duplicate: false as const, messageId: message.id, message, run: ended };
  });
  if (done.refusal) {
    if (done.run) await afterEnd(deps, done.run, done.refusal.status, done.refusal.error);
    throw turnClosed();
  }
  if (!done.duplicate) {
    if (deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(done.message as Message));
    await afterEnd(deps, done.run, "done");
  }
  return { messageId: done.messageId, duplicate: done.duplicate };
}

/** The connector knows its reply is posted: the turn is never mentioned to it again. */
export async function ackExternalTurn(db: Database, p: ExternalPrincipal, turnId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const turn = await lockTurn(tx, p, turnId);
    if (turn.status === "acked") return;
    if (isOpen(turn)) throw turnNotClaimed();
    if (turn.status !== "replied") throw turnClosed();
    await tx
      .update(externalAgentTurns)
      .set({ status: "acked", ackedAt: new Date(), leaseUntil: null })
      .where(eq(externalAgentTurns.runId, turnId));
  });
}

/**
 * Its program couldn't answer: the run fails and the conversation says so. Again, or after a reply: nothing. A turn
 * still open that this session doesn't hold is refused (`turnNotClaimed`).
 */
export async function failExternalTurn(
  deps: ExternalAgentDeps,
  p: ExternalPrincipal,
  turnId: string,
  reason: "failed" | "not_allowed",
  detail?: string,
): Promise<void> {
  const error = reason === "not_allowed" ? EXTERNAL_NOT_ALLOWED : EXTERNAL_FAILED;
  const ended = await deps.db.transaction(async (tx) => {
    const turn = await lockTurn(tx, p, turnId);
    if (!isOpen(turn)) return null;
    if (!holdsTurn(turn, p)) throw turnNotClaimed();
    return endIn(tx, turnId, "failed", error, detail?.slice(0, EXTERNAL_AGENT_LIMITS.detail));
  });
  if (ended) await afterEnd(deps, ended, "failed", error);
}

/** End unanswered turns after a day, including those whose adapters still send heartbeats. */
export async function expireExternalTurns(deps: ExternalAgentDeps, now = new Date()): Promise<number> {
  const rows = await deps.db
    .select({ run: agentRuns })
    .from(externalAgentTurns)
    .innerJoin(agentRuns, eq(agentRuns.id, externalAgentTurns.runId))
    .where(
      and(
        inArray(externalAgentTurns.status, openStatuses),
        lt(externalAgentTurns.createdAt, new Date(now.getTime() - EXTERNAL_TURN_MAX_MS)),
      ),
    )
    .orderBy(asc(externalAgentTurns.createdAt))
    .limit(100);
  let ended = 0;
  for (const { run } of rows) if (await endUnanswered(deps, run, "failed", EXTERNAL_OFFLINE)) ended++;
  return ended;
}
