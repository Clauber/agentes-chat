import { and, type Database, desc, type Executor, eq, isNotNull, schema, sql } from "@agenteschat/db";
import { audienceSql } from "../audience";
import { threadIsConfidential } from "../confidential";
import { headsUpSql, reportsItselfSql } from "../consultations";
import { getChannelCached } from "../context";
import { isAgentOnlyDm } from "../dms";
import { runReadOutsideById } from "../outside";
import { askedBeforeGuest, callAskBehind } from "./asked";
import { outsideMeetingOf } from "./calls";
import { guestHere, JOIN_GRACE_MS, present } from "./seats";

const { agentConsultations, agents, agentRuns, calls, callParticipants } = schema;

/** The live call a run works for (`callAskBehind`), the agent still in it, or null. */
export const callOfRun = async (db: Executor, run: Parameters<typeof askedCallOf>[1]) =>
  (await askedCallOf(db, run))?.id ?? null;

/**
 * The live call that waits on what another agent asked or handed this run (`ask_agent`, `tell_agent`), one hop back:
 * that agent's work is the call's. Null for a run that answers none, with no read outside an agents' DM.
 */
export async function askingCallOf(db: Executor, run: { id: string; orgId: string; channelId: string }) {
  const channel = await getChannelCached(db as Database, run.orgId, run.channelId);
  if (!channel || !isAgentOnlyDm(channel)) return null;
  const askers = await db
    .select({
      orgId: agentRuns.orgId,
      agentId: agentRuns.agentId,
      triggerMessageId: agentRuns.triggerMessageId,
      threadRootId: agentRuns.threadRootId,
    })
    .from(agentConsultations)
    .innerJoin(agentRuns, eq(agentRuns.id, agentConsultations.askerRunId))
    .where(
      and(
        eq(agentConsultations.orgId, run.orgId),
        eq(agentConsultations.targetRunId, run.id),
        eq(agentConsultations.status, "open"),
        sql`not ${headsUpSql(sql`${agentConsultations}`)}`,
        sql`not ${reportsItselfSql}`,
      ),
    )
    .orderBy(desc(agentConsultations.createdAt));
  for (const asker of askers) {
    const call = await askedCallOf(db, asker);
    const personId = call && (await callAskBehind(db, asker))?.personId;
    if (call && personId)
      return { callId: call.id, speakerId: asker.agentId, personId, threadRootId: asker.threadRootId };
  }
  return null;
}

/** The live call that waits on a run, the agent whose voice it hears there (`speakerId`) and who asked. */
export interface WaitingCall {
  callId: string;
  speakerId: string;
  personId: string | null;
  /** The thread that agent was asked in. */
  threadRootId: string;
}

/** The live call that waits on the run: the one its own work was asked in, or another agent's (`askingCallOf`). */
export async function waitingCallOf(
  db: Executor,
  run: {
    id: string;
    orgId: string;
    channelId: string;
    agentId: string;
    triggerMessageId: string;
    threadRootId: string;
  },
): Promise<WaitingCall | null> {
  const callId = await callOfRun(db, run);
  if (!callId) return askingCallOf(db, run);
  const personId = (await callAskBehind(db, run))?.personId ?? null;
  return { callId, speakerId: run.agentId, personId, threadRootId: run.threadRootId };
}

/**
 * Why a line of the run may not be said in the call that waits on it before its answer, null when it may. Its own
 * work's goes where its answer does. Another agent's is checked by nobody, so everyone who hears it must be someone that
 * agent talks to (`heard`), and it is never of what it read outside (`kept`).
 */
export async function unsayable(
  db: Executor,
  run: { id: string; orgId: string; agentId: string; triggerMessageId: string; threadRootId: string },
  call: WaitingCall,
  now = new Date(),
): Promise<"heard" | "kept" | null> {
  for (const thread of new Set([run.threadRootId, call.threadRootId]))
    if (await threadIsConfidential(db, run.orgId, thread)) return "kept";
  if (call.speakerId === run.agentId) return (await askedBeforeGuest(db, call.callId, run, now)) ? "heard" : null;
  if (await outsideMeetingOf(db, { id: call.callId, orgId: run.orgId })) return "heard";
  if (await guestHere(db, call.callId, now)) return "heard";
  const [stranger] = await db
    .select({ id: callParticipants.userId })
    .from(callParticipants)
    .innerJoin(agents, eq(agents.id, run.agentId))
    .where(
      and(
        eq(callParticipants.callId, call.callId),
        isNotNull(callParticipants.userId),
        present(now, JOIN_GRACE_MS),
        sql`not ${audienceSql("agents", sql`${callParticipants.userId}`, { plan: false })}`,
      ),
    )
    .limit(1);
  if (stranger) return "heard";
  return (await runReadOutsideById(db, run.orgId, run.id)) ? "kept" : null;
}

export async function askedCallOf(db: Executor, run: { orgId: string; agentId: string; triggerMessageId: string }) {
  const ask = await callAskBehind(db, run);
  return ask && liveCallOf(db, run.orgId, run.agentId, { id: ask.callId });
}

/** The live call (by id, in a conversation, or any) the agent is in now. */
export async function liveCallOf(
  db: Executor,
  orgId: string,
  agentId: string,
  where?: { id: string } | { channelId: string },
) {
  const [live] = await db
    .select({ id: calls.id, channelId: calls.channelId, screenBy: callParticipants.screenBy })
    .from(calls)
    .innerJoin(
      callParticipants,
      and(
        eq(callParticipants.callId, calls.id),
        eq(callParticipants.agentId, agentId),
        eq(callParticipants.state, "in"),
      ),
    )
    .where(
      and(
        eq(calls.orgId, orgId),
        where && ("id" in where ? eq(calls.id, where.id) : eq(calls.channelId, where.channelId)),
        eq(calls.state, "live"),
      ),
    )
    .limit(1);
  return live ?? null;
}
