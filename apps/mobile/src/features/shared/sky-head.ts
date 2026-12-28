import { progress } from "@/lib/parallax";
import { smooth } from "@/sky/pixel-sky";

/**
 * Who a page in a sky is about (`SkyPage`: an agent, you), as the page goes up. Pure, so the tests read the way; what
 * draws it is `useStands`.
 */

/** To what part of its size one shrinks: its small face's, in that face's place in the bar. */
const LEAST = 0.2;
/** From what part of that way it leaves, for the small one to take its place. */
const LEAVES = 0.74;
/** How much a pull makes it grow, and over how many points of it. */
const PULLS = { by: 0.12, over: 120 } as const;

/**
 * One with the page `y` up: it stands on its name and shrinks from its feet over `shrinks` points, so the name under it
 * stays where it was and the bar takes both as one, never one over the other. `less`: with reduced motion it only fades.
 */
export function standing(y: number, shrinks: number, less: boolean): { scale: number; opacity: number } {
  "worklet";
  if (y < 0) return { scale: less ? 1 : 1 + PULLS.by * progress(-y, 0, PULLS.over), opacity: 1 };
  const k = progress(y, 0, shrinks);
  return { scale: less ? 1 : 1 - (1 - LEAST) * k, opacity: 1 - smooth(LEAVES, 1, k) };
}
