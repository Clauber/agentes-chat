import type { Agent, OrgSummary } from "@agenteschat/client";
import { canTalk, createsRoutinesFor, planKeepsOut, startsDm } from "@agenteschat/client/lib/audience";
import { type AgentMode, agentLayout } from "@/agent/poses";
import { offersCall } from "../../calls/logic";
import { mayCreate } from "../../new/logic";

/**
 * The pure part of an agent's page's head: how large it stands in its sky and what one can start with it from there.
 */

/** The room it stands in, its feet at its foot, and from them to its name. */
export const ROOM = 172;
export const ROOM_TOP = 8;
/** Its body, in points across: the same for every agent, whatever it wears. */
export const BODY = 124;
/** The avatar's box whose body is so many points across: what an agent wears takes room of its own in the box. */
export const bodyBox = (body: number, dressed: boolean) => Math.round(body / agentLayout(1, dressed).inner);

/** Its sky: how far under the bar it goes, and over how much of its foot it melts into the page. */
export const SKY = { tall: 208, melt: 150 } as const;
/** How far the page goes until the agent's name is under the bar, which says it from there on. */
export const TAKES = 190;

/** Over how much of the page's way up it shrinks onto its name (`standing`). */
export const SHRINKS = 186;

/**
 * How it stands: at work, asleep while out of office, else at rest. While its looks are tried on it, always at rest: an
 * agent at work or asleep shows other eyes than its own, and the ones just picked would be nowhere to be seen.
 */
export const bodyMode = ({ trying, busy, out }: { trying: boolean; busy: boolean; out: boolean }): AgentMode =>
  trying ? "idle" : busy ? "run" : out ? "sleep" : "idle";

/** Startled for a moment as it is touched, then smiling a while, and back to itself: milliseconds. */
export const STARTLED = 280;
export const SMILES = 900;

/** What one can start with an agent from its page. */
export type AgentDoor = "chat" | "call" | "task" | "routine";

/**
 * The doors under its name, in their order: only what this person may do with it. None with one that doesn't answer
 * them, by its audience or by its plan: the page says why in their place, with the way out.
 */
export function doorsOf(
  org: OrgSummary | null | undefined,
  agent: Agent | undefined,
  /** Whether this workspace has calls. */
  calls: boolean,
): AgentDoor[] {
  if (!agent || !canTalk(agent) || planKeepsOut(agent)) return [];
  const dm = startsDm(org, agent);
  const doors: AgentDoor[] = [];
  if (dm) doors.push("chat");
  if (!agent.external && offersCall({ available: calls, thread: false, dm, voice: false })) doors.push("call");
  if (mayCreate(org, "task")) doors.push("task");
  if (createsRoutinesFor(agent)) doors.push("routine");
  return doors;
}
