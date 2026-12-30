import { and, type Executor, eq, inArray, ne, rowsOf, schema, sql } from "@agenteschat/db";
import { type RootAt, rootAt, rootMessageId, runTrigger, UUID } from "../authority";
import { caches } from "../cache";
import { callAskOf } from "../notices";
import { guestHere, heldHere, visitedIn, workChannels } from "./seats";

const { agentRuns, artifacts, callParticipants, calls, channels, codeSessions, issues, messages } = schema;

type RunRef = { orgId: string; agentId: string; triggerMessageId: string };

/**
 * The ask said out loud in a call that a run works on: its own trigger (`call_ask`), or the one its work began with
 * when another agent's reply woke it (`consult_reply`), in the same conversation. The second counts only
 * while the call hears the agent. `askedAt`: when it was said. `meta`: the trigger's, when the caller has it: any other
 * message costs no read. `unheard`: also when the call no longer hears the agent. `later`: the second.
 */
export async function callAskBehind(
  db: Executor,
  run: RunRef,
  meta?: Record<string, unknown> | null,
  options: { unheard?: boolean } = {},
) {
  // A background task's own tools come with no message (`triggerMessageId` is empty): nobody asked for it in a call.
  if (!run.triggerMessageId || (meta !== undefined && !callAskOf(meta) && !isReply(meta))) return null;
  const ask = await caches.callAsks.getOrLoad(`${run.orgId}:${run.triggerMessageId}`, () => follow(db, run));
  if (ask?.agentId !== run.agentId) return null;
  if (ask.later && !options.unheard && !(await callHears(db, ask.callId, run.agentId))) return null;
  return { callId: ask.callId, personId: ask.personId, askedAt: ask.askedAt, later: ask.later };
}

/**
 * Whether this work was asked before a guest who hears the call now came in: what it is on, what it found and what it
 * waits for are the conversation's, and nobody says them there. Work whose ask isn't known counts as such.
 */
export async function askedBeforeGuest(db: Executor, callId: string, run: RunRef | null, now = new Date()) {
  const [call] = await db.select({ freshAt: calls.freshAt }).from(calls).where(eq(calls.id, callId));
  if (!call?.freshAt || !(await guestHere(db, callId, now))) return false;
  const ask = run && (await callAskBehind(db, run, undefined, { unheard: true }));
  return !ask || ask.askedAt < call.freshAt;
}

/**
 * The call a run's work was asked for in: the run a `call_ask` woke, and any its work led to, another agent's too (a
 * consult, an answer that came back, a follow-up). Null for other work, a run that only read the ask while at work on
 * something else included.
 */
export const callBehindRun = async (db: Executor, orgId: string, runId: string) =>
  (await rootOfRun(db, orgId, runId))?.callId ?? null;

async function rootOfRun(db: Executor, orgId: string, runId: string) {
  const run = UUID.test(runId) ? await runTrigger(db, orgId, runId) : undefined;
  return run && !run.background ? rootAt(db, orgId, run.triggerMessageId) : null;
}

/**
 * A visit: work asked in a direct call of the agent that only came into it (`visitedPerson`). `agentIds`: that
 * conversation's own agents. Null for any other work, which costs no query once its root is known.
 */
async function visitAt(db: Executor, orgId: string, root: RootAt | null) {
  if (!root?.callId) return null;
  const [asked] = await db
    .select({ channelId: channels.id, key: channels.dmKey, agentId: messages.authorAgentId })
    .from(calls)
    .innerJoin(channels, and(eq(channels.id, calls.channelId), eq(channels.kind, "dm")))
    .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, root.messageId)))
    .where(and(eq(calls.id, root.callId), heldHere));
  if (!asked?.agentId || !visitedIn(asked.key, asked.agentId)) return null;
  const agentIds = (asked.key ?? "").split("|").flatMap((p) => (p.startsWith("a:") ? [p.slice(2)] : []));
  return { callId: root.callId, agentId: asked.agentId, channelId: asked.channelId, agentIds };
}

/** The visit a run works for, its own agent's or any its work led to: this work gets nothing of that conversation. */
export const visitedBehindRun = async (db: Executor, orgId: string, runId: string) =>
  visitAt(db, orgId, await rootOfRun(db, orgId, runId));

/**
 * The conversations a run reads nothing kept in, whoever it reads for: the one its work visits (`visitedBehindRun`), with
 * those of the tasks, the live files and the code sessions that belong to it. None for any other run.
 */
export async function closedToRun(db: Executor, orgId: string, runId: string | null | undefined): Promise<string[]> {
  const visit = runId ? await visitedBehindRun(db, orgId, runId) : null;
  if (!visit) return [];
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`with recursive kept(id) as (
        select ${visit.channelId}::uuid
        union
        select o.id from kept cross join lateral (
          select conversation_channel_id as id from ${issues} where org_id = ${orgId}::uuid and channel_id = kept.id
          union all
          select conversation_channel_id from ${artifacts}
            where org_id = ${orgId}::uuid and channel_id = kept.id and share = 'conversation'
          union all
          select s.channel_id from ${codeSessions} s join ${messages} m on m.org_id = s.org_id and m.id = s.root_message_id
            where s.org_id = ${orgId}::uuid and m.meta->'codeSession'->'from'->>'channelId' = kept.id::text) o
          where o.id is not null)
      select id from kept`),
  );
  return rows.map((r) => r.id);
}

/** What a list that came out empty adds, so it never says there is none where the run may not look (`closedToRun`). */
export const thatItReads = async (db: Executor, orgId: string, runId: string) =>
  (await visitedBehindRun(db, orgId, runId)) ? " that you can read from here" : "";

/** Whether the agent a run's visit is of has this file before it now, on the call's stage. */
export async function onVisitStage(db: Executor, orgId: string, runId: string, fileId: string) {
  const visit = await visitedBehindRun(db, orgId, runId);
  if (!visit) return false;
  const [call] = await db.select({ fileId: calls.stageFileId }).from(calls).where(eq(calls.id, visit.callId));
  return call?.fileId === fileId && callHears(db, visit.callId, visit.agentId);
}

/**
 * Whether a message asks for work of a visit (`visitedBehindRun`) that this run isn't on: what a run may read goes by
 * what it began with, so work of a visit shares only a run of that visit.
 */
export async function otherVisit(db: Executor, orgId: string, messageId: string, runId: string) {
  const visit = await visitAt(db, orgId, await rootAt(db, orgId, messageId));
  if (!visit) return false;
  const run = await visitedBehindRun(db, orgId, runId);
  return run?.callId !== visit.callId || run.agentId !== visit.agentId;
}

function isReply(meta: Record<string, unknown> | null | undefined) {
  return (meta?.notice as { kind?: unknown } | undefined)?.kind === "consult_reply";
}

async function follow(db: Executor, run: RunRef) {
  const read = async (id: string) => {
    const [m] = await db
      .select({
        agentId: messages.authorAgentId,
        channelId: messages.channelId,
        meta: messages.meta,
        at: messages.createdAt,
      })
      .from(messages)
      .where(and(eq(messages.orgId, run.orgId), eq(messages.id, id)));
    return m;
  };
  const trigger = await read(run.triggerMessageId);
  const later = isReply(trigger?.meta);
  const rootId = later ? await rootMessageId(db, run.orgId, run.triggerMessageId) : null;
  const root = later ? rootId && (await read(rootId)) : trigger;
  const ask = root ? callAskOf(root.meta) : null;
  // A notice is its agent's own; asked in another conversation, it is that one's to answer.
  if (!root || !ask || !root.agentId || root.agentId !== trigger?.agentId || root.channelId !== trigger.channelId)
    return null;
  return { ...ask, agentId: root.agentId, askedAt: root.at, later };
}

/** Whether the call can say an agent's answer now: it is live, and the agent is in it. */
export async function callHears(db: Executor, callId: string, agentId: string) {
  const [p] = await db
    .select({ state: callParticipants.state })
    .from(callParticipants)
    .innerJoin(calls, eq(calls.id, callParticipants.callId))
    .where(and(eq(callParticipants.callId, callId), eq(callParticipants.agentId, agentId), eq(calls.state, "live")));
  return p?.state === "in";
}

/**
 * Another run of the agent at work, or about to be, where work of the call goes (`workChannels`): on what the call asked,
 * or with `any`, on anything there. `personId`: only on what they asked. `later`: only one another agent's reply woke.
 */
export async function otherWork(
  db: Executor,
  run: { orgId: string; agentId: string; callId: string; runId: string },
  only: { any?: boolean; personId?: string | null; later?: boolean } = {},
): Promise<string | null> {
  const busy = await db
    .select({
      id: agentRuns.id,
      orgId: agentRuns.orgId,
      agentId: agentRuns.agentId,
      triggerMessageId: agentRuns.triggerMessageId,
    })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.orgId, run.orgId),
        eq(agentRuns.agentId, run.agentId),
        inArray(agentRuns.channelId, await workChannels(db, run.callId, run.agentId)),
        ne(agentRuns.id, run.runId),
        inArray(agentRuns.status, ["queued", "running"]),
      ),
    )
    .orderBy(sql`${agentRuns.createdAt} desc`)
    .limit(20);
  for (const r of busy) {
    if (only.any) return r.id;
    const ask = await callAskBehind(db, r);
    if (ask?.callId !== run.callId || (only.later && !ask.later)) continue;
    if (only.personId === undefined || ask.personId === only.personId) return r.id;
  }
  return null;
}
