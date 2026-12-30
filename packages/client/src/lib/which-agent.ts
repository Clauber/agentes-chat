import type { Agent } from "../api/types";
import { answersOthers, audienceOf } from "./audience";
import { isRightHand } from "./right-hand";

/**
 * The agents a mailbox or a database just connected may go to, the likeliest first: the one it was connected for,
 * those that already have another of its kind, the person's own, the rest, and the team's right hand last.
 */
export function likeliestFirst<A extends Pick<Agent, "id" | "builtin" | "ownerUserId">>(
  agents: readonly A[],
  { forAgent, has, me }: { forAgent?: string; has: ReadonlySet<string>; me: string },
): A[] {
  const rank = (a: A) => {
    if (a.id === forAgent) return 0;
    if (has.has(a.id)) return 1;
    if (isRightHand(a)) return 4;
    return a.ownerUserId === me ? 2 : 3;
  };
  return [...agents].sort((a, b) => rank(a) - rank(b));
}

/**
 * The one checked before anybody picks: the likeliest. Of a person's own mailbox (`personal`), only when it is an agent
 * of theirs or already has another of theirs, else none: whoever talks to the agent uses the mailbox through it.
 */
export function checkedAtFirst<A extends Pick<Agent, "id" | "ownerUserId">>(
  [likeliest]: readonly A[],
  { personal, has, me }: { personal: boolean; has: ReadonlySet<string>; me: string },
): A | undefined {
  return !personal || (likeliest && (has.has(likeliest.id) || likeliest.ownerUserId === me)) ? likeliest : undefined;
}

/**
 * Whether someone besides `me` uses my mailbox through this agent (the server's `personalUseCheck`): whoever it answers
 * does, and the right hand uses it only for me.
 */
export const othersUseThrough = (agent: Agent, me: string) =>
  !isRightHand(agent) && (agent.ownerUserId !== me || answersOthers(audienceOf(agent), me));
