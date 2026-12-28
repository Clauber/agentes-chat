import type { Message } from "../api/types";
import { type SteerStoreState, steerPhaseOn } from "../realtime/steer";
import { type LiveRun, WORK_MISSED_MS, workingSinceOf } from "../realtime/streams";
import { isEventLine } from "./notices";

/**
 * The runs at work in a conversation, for its working line: that line stands right under the newest message, so it
 * reads as the answer to it. Each run says where it stands with that message (`behind`): work that began before it was
 * written and hasn't taken it in is on something else (`other`), or reads it at its next pause (`next`). One that read
 * it is at it since it was written, so its clock never says more than the message's own age.
 *
 * Only what people write waits for an answer, never a line the workspace posts in their name (a missed call). The
 * people a run works for are whoever asked for it and whoever wrote a message that went into it: of theirs only what
 * that agent has counts, and what others write counts only for the others. An answer to an agent's question goes back to
 * the work that asked, so it is no new message. One still on its way isn't either: the server says with it whose it is.
 * Work whose asker isn't known here keeps its step: whoever reads may be the one who asked, in another conversation.
 */
export function runsOnLine<R extends LiveRun>(
  runs: readonly R[],
  messages: readonly Message[],
  meId: string | null,
  steer: SteerStoreState,
): R[] {
  const written = messages.filter(
    (m) => m.author.type === "person" && !m.deleted && !m.local && !isEventLine(m.meta) && !m.meta?.answersQuestionId,
  );
  return runs.map((run) => {
    const since = workingSinceOf(run);
    if (run.provisional || since === undefined) return run;
    const wentIn = (m: Message) => m.id === run.triggerMessageId || steerPhaseOn(steer, m.id, run) !== null;
    const asker =
      run.askedById ?? messages.find((m) => m.id === run.triggerMessageId && m.author.type === "person")?.author.id;
    const worksFor = [asker, ...messages.filter(wentIn).map((m) => m.author.id)].filter((id) => id != null);
    const toAgent = (m: Message) =>
      wentIn(m) || runs.some((r) => !r.provisional && r.agentId === run.agentId && r.triggerMessageId === m.id);
    const forMe = meId !== null && worksFor.includes(meId);
    const newest = written.findLast((m) => (worksFor.includes(m.author.id ?? "") ? toAgent(m) : !forMe));
    if (!newest || newest.id === run.triggerMessageId) return run;
    const at = Date.parse(newest.createdAt);
    // The server's clock beside this device's: a few seconds apart say nothing.
    if (!(at > since + WORK_MISSED_MS)) return run;
    const phase = steerPhaseOn(steer, newest.id, run);
    if (!phase) return asker ? { ...run, behind: "other" } : run;
    if (phase === "read" || phase === "now" || phase === "resolved") return { ...run, workingSince: at };
    return { ...run, behind: "next" };
  });
}
