import { barEnd } from "../../ui/bar-size";
import { sidesPastFold, TOAST_SIDE } from "../../ui/fold-room";
import type { OS } from "../../ui/type-scale";

/** On iPhones with a camera island, only the small reminder shares its line. */
export const CAMERA = { width: 126, height: 37, top: 11 };
export const PILL_HEIGHT = 48;

export type IslandShape = "pill" | "small" | "open";

/**
 * A lasting reminder leaves the whole navigation bar visible, including the title and member faces. `bars`: how much the
 * app's own bars take over everything (a call's, a dropped connection's).
 */
export function islandTop(
  shape: IslandShape,
  { inset, bars = 0, camera, os }: { inset: number; bars?: number; camera: boolean; os: OS },
) {
  if (shape === "small") return camera ? CAMERA.top : bars + barEnd(os, inset);
  return bars + inset + 4;
}

interface Sides {
  left: number;
  right: number;
}

/**
 * From the window's sides, where the island's words stand (`words`) and what its glass spans (`glass`). An iPhone Duo
 * closed or on its side has its camera and its clock at one of them (`system`): the words end before those and the glass
 * runs on under them. Folded like a book, all of it keeps to the half past the fold (`room`). What a request leaves as
 * it waits is under the page's title: beside the list, it stands over the page alone, which starts at `page`.
 */
export function islandSides(
  shape: IslandShape,
  { system, room, page }: { system: Sides; room: Sides | null; page: number },
): { words: Sides; glass: Sides } {
  const glass = { left: room?.left ?? (shape === "small" ? page : 0), right: room?.right ?? 0 };
  return { words: sidesPastFold(system, glass), glass };
}

/** Both reading states use the same edges, including on a fold. Only the waiting reminder shrinks. */
export function islandSize(
  shape: IslandShape,
  {
    width,
    camera,
    openHeight,
    openMax,
    touch,
  }: {
    width: number;
    camera: boolean;
    openHeight: number;
    openMax: number;
    touch: number;
  },
) {
  const w = Math.max(1, Math.min(width - 2 * TOAST_SIDE, 480));
  switch (shape) {
    case "small":
      // Leave a full touch target on each side for navigation.
      return { w: Math.max(1, Math.min(width - 2 * touch, camera ? 250 : 200)), h: camera ? CAMERA.height : touch };
    case "pill":
      return { w, h: Math.max(PILL_HEIGHT, touch) };
    case "open":
      return { w, h: Math.max(1, Math.min(openHeight, openMax)) };
  }
}
