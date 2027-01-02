import { and, desc, type Executor, eq, isNotNull, isNull, schema } from "@agenteschat/db";
import { threadIsConfidential } from "../confidential";
import { consultationOrigin, NO_PERSON_READS, worksInSight } from "../consultations";
import { ForbiddenError } from "../errors";
import { replyThreadOf } from "../runs";
import type { ToolContext } from "../tools/types";

const { agentRuns, codingTasks, messages } = schema;

/** The conversation a run's coding sessions belong to: where the person asked for them. */
export interface CodingPlace {
  channelId: string;
  /**
   * The thread a session opens in, which is where the answer to its request goes (`replyThreadOf`). Null: the main
   * conversation, where each session opens a thread of its own.
   */
  threadId: string | null;
  /** Asked in the main conversation, also where agents answer in the thread under what they were asked (ADR 0214). */
  fromMain: boolean;
  /** Another agent passed the request on, so this run works where no person reads: the run they asked, and its root. */
  askedRunId: string | null;
  askedRootId: string | null;
}

const fromMain = (run: Pick<ToolContext, "threadRootId" | "triggerMessageId">) =>
  run.threadRootId === run.triggerMessageId;

export async function codingPlace(ctx: ToolContext): Promise<CodingPlace> {
  if (await worksInSight(ctx))
    return {
      channelId: ctx.channelId,
      threadId: replyThreadOf(ctx),
      fromMain: fromMain(ctx),
      askedRunId: null,
      askedRootId: null,
    };
  const asked = ctx.runId ? await consultationOrigin(ctx.db, ctx.orgId, ctx.runId) : null;
  if (!asked) throw new ForbiddenError(NO_PERSON_READS);
  return {
    channelId: asked.channelId,
    threadId: asked.threadId,
    fromMain: !asked.threadId || fromMain(asked),
    askedRunId: asked.runId,
    askedRootId: asked.threadRootId,
  };
}

/**
 * Nothing opens for a request sealed since (ADR 0190). A session's card goes to the main conversation, by a run of
 * another thread than the person's, so posting it can't tell.
 */
export async function requireOpenRequest(db: Executor, orgId: string, { askedRootId }: CodingPlace) {
  if (askedRootId && (await threadIsConfidential(db, orgId, askedRootId)))
    throw new ForbiddenError(
      "The conversation where the person asked is confidential now, so no coding session opens for it. No task started. Say so in your answer.",
    );
}

interface Row {
  id: string;
  orgId: string;
}

/** The card of the session a run opened in a thread of its own, which carries the run's words: its answer with no other. */
export async function openedCard(db: Executor, run: Row): Promise<{ id: string; body: string } | null> {
  const [card] = await db
    .select({ id: messages.id, body: messages.body })
    .from(codingTasks)
    .innerJoin(messages, and(eq(messages.orgId, codingTasks.orgId), eq(messages.id, codingTasks.threadId)))
    .where(
      and(
        eq(codingTasks.orgId, run.orgId),
        eq(codingTasks.runId, run.id),
        isNotNull(codingTasks.session),
        eq(messages.agentRunId, run.id),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(codingTasks.createdAt))
    .limit(1);
  return card ?? null;
}

/** Whether a run of this work opened a coding session: what it was asked goes on there after its run ends. */
export async function goesOnInSession(db: Executor, work: Row): Promise<boolean> {
  const [session] = await db
    .select({ id: codingTasks.id })
    .from(agentRuns)
    .innerJoin(codingTasks, and(eq(codingTasks.orgId, agentRuns.orgId), eq(codingTasks.runId, agentRuns.id)))
    .where(and(eq(agentRuns.orgId, work.orgId), eq(agentRuns.workId, work.id), isNotNull(codingTasks.session)))
    .limit(1);
  return session !== undefined;
}
