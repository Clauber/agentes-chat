import type { ElementView, SlideView } from "@agenteschat/live/slides";
import type { IconName } from "@/ui";
import { actGroups } from "../logic";
import { holdsText, moveTarget, richEmpty } from "./logic";

/**
 * What may be done to a slide and to what stands on it, on the phone (ADR 0196 §9, ADR 0339), in the groups its menu
 * shows. Pure: the screens draw it and the tests read it.
 */

export type SlideAct = "ask" | "present" | "after" | "duplicate" | "up" | "down" | "hide" | "show" | "delete";

/** To a part of one: a box of words, a shape, a picture, a chart, a table, a line. */
export type PartAct = "ask" | "edit" | "copy" | "photo" | "cover" | "contain" | "front" | "back" | "delete";

export interface Hands {
  /** This person may change the file. */
  edits: boolean;
  /** There is an agent they may ask about it. */
  asks: boolean;
}

export function slideActs(
  { index, hidden }: Pick<SlideView, "index" | "hidden">,
  { count, edits, asks }: Hands & { count: number },
): SlideAct[][] {
  return actGroups<SlideAct>([
    [asks && "ask"],
    [!hidden && "present", edits && "after", edits && "duplicate"],
    [edits && moveTarget(index, count, -1) !== null && "up", edits && moveTarget(index, count, 1) !== null && "down"],
    [edits && (hidden ? "show" : "hide"), edits && "delete"],
  ]);
}

/** `at`: its place among the `count` that stand one over the other, the one under all of them first. */
export function partActs(
  el: Pick<ElementView, "type" | "text" | "asset" | "fit">,
  { at, count, edits, asks }: Hands & { at: number; count: number },
): PartAct[][] {
  const words = holdsText(el);
  const picture = edits && el.type === "image";
  return actGroups<PartAct>([
    [asks && "ask"],
    [
      edits && words && "edit",
      words && !richEmpty(el.text) && "copy",
      picture && "photo",
      picture && el.asset !== undefined && (el.fit === "contain" ? "cover" : "contain"),
    ],
    [edits && at < count - 1 && "front", edits && at > 0 && "back"],
    [edits && "delete"],
  ]);
}

export const SLIDE_ICONS = {
  present: "present",
  after: "plus",
  duplicate: "duplicate",
  up: "up",
  down: "down",
  hide: "eyeoff",
  show: "eye",
  delete: "trash",
} as const satisfies Record<Exclude<SlideAct, "ask">, IconName>;

export const PART_ICONS = {
  edit: "pen",
  copy: "copy",
  photo: "photos",
  cover: "expand",
  contain: "expand",
  front: "up",
  back: "down",
  delete: "trash",
} as const satisfies Record<Exclude<PartAct, "ask">, IconName>;
