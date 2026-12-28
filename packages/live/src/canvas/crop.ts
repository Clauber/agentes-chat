import type { Box, Point } from "./geometry";
import type { ImageCrop } from "./types";

/*
 * Cropping a picture on a canvas (ADR 0196 §2): a window over the whole picture keeps a part of it. One rule for the web
 * and the phone, which works out what a finger does to the window on its UI thread: hence the worklets.
 */

/** Which sides of the window something pulls: -1 the left or the top one, 1 the right or the bottom one, 0 neither. */
export type CropSides = readonly [-1 | 0 | 1, -1 | 0 | 1];

/** A picture's whole extent in the world, of which its box shows the part its crop says. */
export function fullImageBox(shape: Box & { crop?: ImageCrop | undefined }): Box {
  const c = shape.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const w = shape.w / c.w;
  const h = shape.h / c.h;
  return { x: shape.x - c.x * w, y: shape.y - c.y * h, w, h };
}

/** Where a part of a picture (shares of it) is in the world. */
export function cropWindow(full: Box, part: ImageCrop): Box {
  "worklet";
  return { x: full.x + part.x * full.w, y: full.y + part.y * full.h, w: part.w * full.w, h: part.h * full.h };
}

/** And back: which part of a picture a window over it is. */
export function cropShare(full: Box, window: Box): ImageCrop {
  "worklet";
  return {
    x: (window.x - full.x) / full.w,
    y: (window.y - full.y) / full.h,
    w: window.w / full.w,
    h: window.h / full.h,
  };
}

/**
 * The window dragged by `delta` (world units): by some of its sides, the opposite ones staying put, or moved whole
 * (`null`), always inside the picture and never smaller than `min` on a side.
 */
export function dragCrop(window: Box, full: Box, sides: CropSides | null, delta: Point, min: number): Box {
  "worklet";
  const right = full.x + full.w;
  const bottom = full.y + full.h;
  if (!sides) {
    const x = Math.min(Math.max(window.x + delta.x, full.x), right - window.w);
    const y = Math.min(Math.max(window.y + delta.y, full.y), bottom - window.h);
    return { x, y, w: window.w, h: window.h };
  }
  const least = Math.min(min, full.w, full.h);
  const [across, down] = sides;
  let x1 = window.x;
  let y1 = window.y;
  let x2 = window.x + window.w;
  let y2 = window.y + window.h;
  if (across < 0) x1 = Math.min(Math.max(x1 + delta.x, full.x), x2 - least);
  if (across > 0) x2 = Math.max(Math.min(x2 + delta.x, right), x1 + least);
  if (down < 0) y1 = Math.min(Math.max(y1 + delta.y, full.y), y2 - least);
  if (down > 0) y2 = Math.max(Math.min(y2 + delta.y, bottom), y1 + least);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** What a window makes of a picture: its new box (the window) and the part shown (null: the whole picture). */
export function cropFrom(window: Box, full: Box): { box: Box; crop: ImageCrop | null } {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const part = cropShare(full, window);
  const x = clamp(part.x);
  const y = clamp(part.y);
  const w = Math.min(clamp(part.w), 1 - x);
  const h = Math.min(clamp(part.h), 1 - y);
  const whole = x < 1e-3 && y < 1e-3 && w > 1 - 2e-3 && h > 1 - 2e-3;
  return { box: { x: window.x, y: window.y, w: window.w, h: window.h }, crop: whole ? null : { x, y, w, h } };
}
