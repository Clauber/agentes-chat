import { type Box, type CropSides, cropShare, cropWindow, dragCrop, type ImageCrop } from "@agenteschat/live/canvas";
import type { SharedValue } from "react-native-reanimated";
import { boxOnScreen, type Pt, type WBox } from "./camera";
import type { PlaneCamera } from "./plane-camera";

/*
 * The window over a picture that keeps a part of it (ADR 0196 §2, ADR 0339): what a finger takes of it, what it does
 * with it, and where the pieces that draw it stand on the screen. Worklets, read as plain functions by the tests.
 */

/** All of a picture, in shares of it. */
export const WHOLE: ImageCrop = { x: 0, y: 0, w: 1, h: 1 };

/** The least a window is on the screen (points): two fingertips wouldn't part its sides. */
const LEAST = 32;
/** How near a side of the window a finger takes it (points). Inside, a third of a small one is left to move it by. */
export const REACH = 28;

/** Which side of what goes from `from` for `size` a finger at `at` takes: 0 between them, null too far from both. */
const sideAt = (at: number, from: number, size: number): -1 | 0 | 1 | null => {
  "worklet";
  const low = at - from;
  const high = from + size - at;
  if (low < -REACH || high < -REACH) return null;
  const near = Math.min(REACH, size / 3);
  if (low <= near && low <= high) return -1;
  return high <= near ? 1 : 0;
};

/** What a finger takes of a window, both on the screen: a side or two of it, all of it (`sides` null), or nothing. */
export function takenBy(p: Pt, { x, y, w, h }: WBox): { sides: CropSides | null } | null {
  "worklet";
  const across = sideAt(p.x, x, w);
  const down = sideAt(p.y, y, h);
  if (across === null || down === null) return null;
  return { sides: across === 0 && down === 0 ? null : [across, down] };
}

/** A picture being cut: `full` is its whole extent in the world, `kept` the part the window is over (shares of it). */
export interface Cut {
  full: Box;
  kept: SharedValue<ImageCrop>;
  camera: PlaneCamera;
}

/** What a finger has of the window: from where, and what it was over by then. */
export interface CutHold {
  at: Pt;
  sides: CropSides | null;
  part: ImageCrop;
}

export function takes({ full, kept, camera }: Cut, hold: SharedValue<CutHold | null>, at: Pt) {
  "worklet";
  const part = kept.get();
  const taken = takenBy(at, boxOnScreen(cropWindow(full, part), camera.cam.get()));
  hold.set(taken && { at, part, sides: taken.sides });
}

/** The finger is at `to` now: what it has of the window went as far. */
export function pulls({ full, kept, camera }: Cut, hold: SharedValue<CutHold | null>, to: Pt) {
  "worklet";
  const held = hold.get();
  if (!held) return;
  const { s } = camera.cam.get();
  const by = { x: (to.x - held.at.x) / s, y: (to.y - held.at.y) / s };
  kept.set(cropShare(full, dragCrop(cropWindow(full, held.part), full, held.sides, by, LEAST / s)));
}

/** A box on the screen by its four edges. */
export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Side = keyof Edges;

/** What the window leaves out of the picture at that side: `all` is the picture, `at` the window. */
export function outAt(side: Side, all: Edges, at: Edges): WBox {
  "worklet";
  const [top, bottom] =
    side === "top" ? [all.top, at.top] : side === "bottom" ? [at.bottom, all.bottom] : [at.top, at.bottom];
  const [left, right] =
    side === "left" ? [all.left, at.left] : side === "right" ? [at.right, all.right] : [all.left, all.right];
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/** The window's line at that side, that wide: just outside of what it keeps. */
export function lineAt(side: Side, { left, top, right, bottom }: Edges, wide: number): WBox {
  "worklet";
  if (side === "left" || side === "right")
    return { x: side === "left" ? left - wide : right, y: top, w: wide, h: bottom - top };
  return { x: left - wide, y: side === "top" ? top - wide : bottom, w: right - left + 2 * wide, h: wide };
}

/** The window's corners are thicker, so far along its sides (points). */
export const CORNER = { long: 20, thick: 4 };

/** Where a corner's box stands: its two thick lines just outside of what the window keeps. */
export function cornerAt(across: -1 | 1, down: -1 | 1, { left, top, right, bottom }: Edges): Pt {
  "worklet";
  const { long, thick } = CORNER;
  return {
    x: across < 0 ? left - thick : right + thick - long,
    y: down < 0 ? top - thick : bottom + thick - long,
  };
}
