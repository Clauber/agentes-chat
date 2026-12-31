import { and, type Executor, eq, schema } from "@agenteschat/db";
import { aheadOf } from "./approvals";
import {
  actsForNobody,
  cameFromRun,
  messagesAsked,
  noticedWorkRuns,
  type RunAuthority,
  runAuthorityById,
  watchFed,
} from "./authority";
import { callAskBehind } from "./calls/asked";
import { guestHere } from "./calls/seats";
import { forwardedOf } from "./forwarded";
import { asksAsPerson, wordsOf } from "./message-origin";
import type { Notice, NoticeKind } from "./notices";
import { passedOnAsks } from "./reply-policy";
import { personBehindCall, routineCreatorOf } from "./requester";
import { isRightHandId, rightHandAwayRun, rightHandReader, routineCreatorReader } from "./right-hand";
import { routineBriefOf } from "./routine-brief";
import type { RoutineTrigger } from "./routines";
import { askedMessages, askedOfRuns } from "./run-inbox";
import { askedByRunOf, authorityOfCall } from "./runs";
import { outsideText } from "./tools/run-policy";
import type { ToolContext } from "./tools/types";

const { agentRuns, approvals } = schema;

/**
 * What the right hand may do in a run (ADR 0137, addendum of 2026-12-29): what the person it works for may do, now. It
 * works for whoever talks to it, so "was this given to the agent?" is no question for it. Its tools ask this instead.
 */
export interface RightHandReach {
  /** The person behind the run, else the creator of the routine whose own run it is. */
  personId: string;
  /** It works in their own conversation with it, or on a routine only they read (`rightHandReader`). */
  alone: boolean;
  /**
   * All that person may use is its to use. No, unless it is alone with them and all that is behind the run is what they
   * did themselves (`BEHIND`). Else it keeps what was given to it as to any agent.
   */
  full: boolean;
}

/**
 * Whether words of somebody besides its person may be behind a run. What it leaves for later runs to read (a memory, a
 * rule, a skill) is then no more theirs than the run was, or those runs would take from it what this one may not do.
 * For any agent: a message passed on inside the app, whose words are its author's. For the right hand in their own
 * conversation: all that keeps it from their reach, but what they sent themselves with something beside it (a GIF, a
 * session they name, a button's words), which counts as theirs as it does for any agent.
 */
export async function othersWordsBehind(db: Executor, run: Parameters<typeof rightHandReach>[1]): Promise<boolean> {
  const reach = await rightHandReach(db, run);
  if (reach?.alone) return !reach.full && !(await askedByThem(db, run, reach.personId, sentByThem));
  const { asked } = await askedMessages(db, run, [run.runId]);
  return asked.some((m) => forwardedOf((asWritten(m) ?? m).meta));
}

/** `RightHandReach` of a run, read at each use and never kept; null for any other agent, and when it works for nobody. */
export async function rightHandReach(
  db: Executor,
  run: { orgId: string; agentId: string; runId: string },
  given?: RunAuthority,
): Promise<RightHandReach | null> {
  if (!(await isRightHandId(db, run.orgId, run.agentId))) return null;
  const authority = given ?? (await runAuthorityById(db, run.orgId, run.runId));
  const personId = authority.personId ?? (actsForNobody(authority) ? null : routineCreatorOf(authority));
  if (!personId) return null;
  if (await rightHandAwayRun(db, run)) return { personId, alone: false, full: false };
  const readsIt =
    authority.kind === "person" || (await routineCreatorReader(db, run.orgId, run.agentId, run.runId)) === personId;
  return { personId, alone: true, full: readsIt && (await askedByThem(db, run, personId)) };
}

/**
 * What may be behind a run for all its person may use to be the right hand's (`RightHandReach.full`): a closed list. A
 * new kind of notice or of routine trigger takes a side here, and "no" is the answer for whatever isn't in it: text that
 * other people, agents or the outside can write. Their messages are `theirOwn`'s to judge.
 * - `pressed`: the person of its `refs.personId` did it.
 * - `goes_on`: its own work with nothing new in it from anyone else, as good as every run it goes on from.
 * - `marked`: the same, only where its writer says so (`refs.goesOn`): the kind carries other people's words too.
 */
const BEHIND: {
  notice: Record<NoticeKind, "pressed" | "goes_on" | "marked" | "no">;
  /** Whether what starts a routine brings no text: the time alone. */
  trigger: Record<RoutineTrigger["type"], boolean>;
  /**
   * What a person's message may carry in `meta` beside their words: how it came, what it answers or quotes of this
   * conversation, files they hand over, and what the server notes on it while it is worked on. Any other mark is text
   * from elsewhere (a message passed on, an outside post, a page, a passage of a file) or a button's words.
   * `readOutside` counts on a card's answer alone (`theirOwn`).
   */
  said: ReadonlySet<string>;
} = {
  notice: {
    thumbs_up: "pressed",
    follow_up: "goes_on",
    talker_reply: "goes_on",
    work_check_in: "goes_on",
    // With what people passed on to that work, each judged as a message of theirs.
    work_follow_up: "goes_on",
    wait_result: "marked",
    agent_note: "no",
    call_answered: "no",
    call_ask: "no",
    call_missed: "no",
    channel_work: "no",
    code_session: "no",
    coding_session: "no",
    consult_reply: "no",
    first_delivery: "no",
    github_check: "no",
    github_event: "no",
    hand_off: "no",
    joined: "no",
    left: "no",
    member_joined: "no",
    page_watch: "no",
    poll_result: "no",
    proposal_result: "no",
    routine_handoff: "no",
    run_stopped: "no",
    video_result: "no",
    wake_skipped: "no",
  },
  trigger: { schedule: true, once: true, event: false, email: false, webhook: false, connector: false },
  said: new Set([
    ...["via", "clientId", "ownWords", "readOutside", "voice", "keyHidden", "artifacts", "confidential", "sealedBody"],
    ...["choiceReply", "answersQuestionId", "answersAppOf", "replyTo", "quotes", "resolved"],
    ...["channelRefs", "referencedAgentIds", "mentionsEveryone", "everyoneShape", "everyoneAgentIds"],
    ...["replyToWorkId", "forWork", "forTask", "handOffThread"],
    ...["steerNow", "steeredRunIds", "steeredWorkIds", "stoppedRunIds", "stopOfRunIds", "triage", "toldThere"],
  ]),
};

/** Whether a routine's run started with nothing but the time, or a press of "Run now": `event` is what else came. */
export const startedByTime = (triggerType: string, event: Record<string, unknown> | null): boolean =>
  BEHIND.trigger[triggerType as RoutineTrigger["type"]] === true &&
  // A slot that waited for the agent's AI carries only that wait.
  Object.keys(event ?? {}).every((key) => key === "waitedSince" || key === "waitingAi");

type Asked = Awaited<ReturnType<typeof messagesAsked>>[number];

/** Whether all that the run and every run it goes on from were asked is `personId`'s own (`BEHIND`), a message by `own`. */
async function askedByThem(
  db: Executor,
  run: { orgId: string; agentId: string; runId: string },
  personId: string,
  own: typeof theirOwn = theirOwn,
) {
  const seen = new Set<string>();
  for (let from = [run.runId]; from.length > 0; ) {
    for (const id of from) seen.add(id);
    const read = await askedOfRuns(db, run, from, personId);
    if (!read) return false;
    const behind = await Promise.all(read.asked.map((m) => goesOnFrom(db, run.orgId, m, personId, own)));
    if (behind.includes(null)) return false;
    from = [...new Set([...read.goesOn, ...behind.flatMap((ids) => ids ?? [])])].filter((id) => !seen.has(id));
  }
  return true;
}

/** The runs a message in the list goes on from, to be judged in turn; null for one that isn't in it. */
async function goesOnFrom(
  db: Executor,
  orgId: string,
  row: Asked,
  personId: string,
  own: typeof theirOwn,
): Promise<string[] | null> {
  const m = asWritten(row);
  if (!m) return null;
  if (m.authorType === "person") return own(m, personId) ? preparedFor(db, orgId, m) : null;
  if (m.authorType !== "agent") return null;
  const notice = m.meta.notice as Partial<Notice> | undefined;
  // Without a notice: a job of its own on the computer that ended, or its own reply, which Continuar goes on from.
  const side = notice
    ? BEHIND.notice[notice.kind as NoticeKind]
    : m.meta.machineTask || m.agentRunId
      ? "goes_on"
      : "no";
  if (side === "pressed") return notice?.refs?.personId === personId ? [] : null;
  if (side !== "goes_on" && !(side === "marked" && notice?.refs?.goesOn)) return null;
  const ids = passedOnAsks(m);
  const asks = ids.length > 0 ? await messagesAsked(db, orgId, ids) : [];
  if (asks.length < ids.length || !asks.every((ask) => own(asWritten(ask), personId))) return null;
  const [from, works] = await Promise.all([cameFromRun(db, orgId, m), noticedWorkRuns(db, orgId, m.meta)]);
  const runs = [...(from ? [from] : []), ...works, ...(notice?.refs?.alsoRunIds?.split(",") ?? [])];
  return runs.length > 0 ? runs : null;
}

/** The runs that prepared an action for a routine's run, which reads it and does it (`aheadOf`); none for any other. */
async function preparedFor(db: Executor, orgId: string, m: Asked): Promise<string[] | null> {
  const brief = routineBriefOf(m.meta);
  const rows = brief ? await db.select({ runId: approvals.runId }).from(approvals).where(aheadOf(orgId, brief)) : [];
  const runs = rows.flatMap(({ runId }) => runId ?? []);
  return runs.length < rows.length ? null : runs;
}

/** A message as it was before it was deleted, which empties its row; null once its words are erased. */
const asWritten = (m: Asked): Asked | null => (m.deletedAt ? m.kept && { ...m, ...m.kept } : m);

/**
 * Whether a person's message is what `personId` did themselves: words they wrote (`wordsOf`) with nothing beside them
 * but what `BEHIND.said` names, their answer on a card, or a routine they wrote that the time started. A file or a
 * quote alone has no words of theirs.
 */
function theirOwn(m: Asked | null, personId: string): boolean {
  if (m?.authorType !== "person" || m.authorUserId !== personId) return false;
  const brief = routineBriefOf(m.meta);
  if (brief) return brief.ownWords === true;
  if (!Object.keys(m.meta).every((mark) => BEHIND.said.has(mark))) return false;
  return m.meta.choiceReply ? asksAsPerson(m) : wordsOf(m).typed.trim() !== "";
}

/**
 * Whether a person's message is `personId`'s for what a run leaves behind (`othersWordsBehind`): sent as them
 * (`asksAsPerson`) and not one they passed on, whatever else is beside it. What came from outside with it counts on its
 * own (`carriesOutside`).
 */
function sentByThem(m: Asked | null, personId: string): boolean {
  if (m?.authorType !== "person" || m.authorUserId !== personId) return false;
  return routineBriefOf(m.meta) ? theirOwn(m, personId) : asksAsPerson(m) && !m.meta.forwarded;
}

/**
 * Who the right hand works for in this run, and whether they alone get its answer: only they read it
 * (`rightHandReader`), and it isn't said aloud where a guest of the call or an outside meeting hears it. Null for any
 * other agent, and for a run nobody is behind or that text from outside started. What only that person may see needs
 * `alone`.
 */
export async function lodiReach(
  ctx: Pick<ToolContext, "orgId" | "agentId" | "channelId" | "runId" | "bridge" | "triggerMessageId"> & {
    db: Executor;
  },
): Promise<{ personId: string; alone: boolean } | null> {
  if (!(await isRightHandId(ctx.db, ctx.orgId, ctx.agentId))) return null;
  // A background task answers to the run that started it, a call's too.
  const authority = await authorityOfCall(ctx);
  if (outsideText(authority) || watchFed(authority)) return null;
  const reader = await rightHandReader(ctx);
  if (!reader) {
    const personId = await personBehindCall(ctx);
    return personId ? { personId, alone: false } : null;
  }
  const [started] = ctx.runId
    ? []
    : await ctx.db
        .select({ triggerMessageId: agentRuns.triggerMessageId })
        .from(agentRuns)
        .where(and(eq(agentRuns.orgId, ctx.orgId), eq(agentRuns.id, askedByRunOf(ctx))));
  const ask = await callAskBehind(ctx.db, { ...ctx, ...started });
  const heard =
    (authority.kind === "person" && authority.apart === true) ||
    (ask !== null && (await guestHere(ctx.db, ask.callId, new Date())));
  return { personId: reader, alone: !heard };
}
