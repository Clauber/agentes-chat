import type { CanvasView } from "@agenteschat/live/canvas";
import type { Tool } from "./CanvasGlass";
import type { Written } from "./edits";

/*
 * What a person has in their hands on a canvas (ADR 0339): a tool, the things they chose, what they write or cut. One
 * glass shows it, so each of them gives way to the next. Pure: the page holds it and the tests read it.
 */

/** What the glass waits for the end of: words being written, a picture being cut, the place a comment is about. */
export type Doing =
  /** `made`: the thing was made for that writing. */
  (Written & { what: "words"; made: boolean }) | { what: "crop"; id: string } | { what: "comment" };

export interface Held {
  /** The tool in use, while the glass holds the tools. */
  tool: Tool | null;
  chosen: readonly string[];
  /** Whatever is tapped is chosen besides the others, until the person says that is all of them. */
  several: boolean;
  /** The colours what is chosen may take are open. */
  paints: boolean;
  doing: Doing | null;
}

const NONE = { chosen: [], several: false, paints: false } as const;
export const EMPTY_HANDS: Held = { tool: null, ...NONE, doing: null };

/** Other things are chosen, and the pen is put down: what one chooses, one moves. */
export const chooses = (held: Held, chosen: readonly string[], several = false): Held =>
  chosen.length === 0 ? { ...held, ...NONE } : { ...held, chosen, several, tool: held.tool && "pointer" };

/** Another tool, or none. With a pen in one's hand there is nothing else in it. */
export const takes = (held: Held, tool: Tool | null): Held =>
  tool === "pointer" ? { ...held, tool } : { ...held, ...NONE, tool };

export const begins = (held: Held, doing: Doing): Held =>
  doing.what === "comment"
    ? { ...EMPTY_HANDS, doing }
    : { ...held, ...NONE, chosen: [doing.id], tool: held.tool && "pointer", doing };

/** That is over, unless something else is under way by now. */
export const ends = (held: Held, doing: Doing): Held => (held.doing === doing ? { ...held, doing: null } : held);

/** Whether there is anything in them. */
export const holdsAny = ({ doing, chosen, tool }: Pick<Held, "doing" | "chosen" | "tool">) =>
  doing !== null || chosen.length > 0 || tool !== null;

/** A step back: what is under way is given up, then what is chosen let go of, then the tools put away. */
export const backs = (held: Held): Held =>
  held.doing ? { ...held, doing: null } : held.chosen.length > 0 ? chooses(held, []) : { ...held, tool: null };

/** What of the chosen is still there to be seen: the very same list while all of it is. */
export function stillThere(ids: readonly string[], byId: CanvasView["byId"]): readonly string[] {
  const there = ids.filter((id) => {
    const thing = byId.get(id);
    return thing !== undefined && !thing.hidden;
  });
  return there.length === ids.length ? ids : there;
}
