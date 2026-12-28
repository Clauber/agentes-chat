import {
  type Box,
  type CropSides,
  center,
  containsPoint,
  descendantsOf,
  distanceToSegment,
  type Point,
  rectsIntersect,
  type ShapeView,
  shapeBounds,
  topLevelOf,
} from "@agenteschat/live/canvas";

/**
 * The canvas editor's geometry (ADR 0196 §2), apart from React so it is tested on its own: what a marquee takes, how
 * a box follows a resize handle (turned shapes too), and the angle a rotation handle gives. What a press takes is
 * shared with the phone (`hitShape`).
 */

/** A resize handle: the corners and the middles of the sides. */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const CORNERS: readonly Handle[] = ["nw", "ne", "se", "sw"];

/** Which way each handle pulls: -1 the left or top side, 1 the right or bottom one, 0 neither. */
export const HANDLE_DIR: Record<Handle, CropSides> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

/** The smallest a shape gets by its handles, in world units. */
export const MIN_SIDE = 16;

const rad = (deg: number) => (deg * Math.PI) / 180;

function rotate(p: Point, deg: number): Point {
  if (!deg) return { x: p.x, y: p.y };
  const a = rad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** Where a handle sits on a (turned) box, in world units. */
export function handlePoint(box: Box, rot: number, handle: Handle): Point {
  const [hx, hy] = HANDLE_DIR[handle];
  const c = center(box);
  const off = rotate({ x: (hx * box.w) / 2, y: (hy * box.h) / 2 }, rot);
  return { x: c.x + off.x, y: c.y + off.y };
}

/**
 * A box dragged by one of its handles by `delta` (world units): the opposite side or corner stays where it is, also
 * on a turned box. `ratio` keeps its proportions (pictures always; Shift for the rest); no side goes under `min`.
 */
export function resizeBox(
  box: Box,
  rot: number,
  handle: Handle,
  delta: Point,
  opts: { ratio?: boolean; min?: number } = {},
): Box {
  const min = opts.min ?? MIN_SIDE;
  const [hx, hy] = HANDLE_DIR[handle];
  const local = rotate(delta, -rot);
  let w = box.w + hx * local.x;
  let h = box.h + hy * local.y;
  if (opts.ratio && box.w > 0 && box.h > 0) {
    const r = box.w / box.h;
    if (hx !== 0 && hy !== 0) {
      // A corner: the side pulled further leads.
      if (Math.abs(w / box.w) > Math.abs(h / box.h)) h = w / r;
      else w = h * r;
    } else if (hx !== 0) h = w / r;
    else w = h * r;
    if (w < min || h < min) {
      const k = Math.max(min / Math.max(w, 1e-9), min / Math.max(h, 1e-9));
      w *= k;
      h *= k;
    }
  } else {
    w = Math.max(min, w);
    h = Math.max(min, h);
  }
  // The fixed point: the side or corner opposite the handle (its middle, along a side that doesn't move).
  const c = center(box);
  const anchorLocal = { x: (-hx * box.w) / 2, y: (-hy * box.h) / 2 };
  const anchor = rotate(anchorLocal, rot);
  const anchorWorld = { x: c.x + anchor.x, y: c.y + anchor.y };
  const nextLocal = rotate({ x: (-hx * w) / 2, y: (-hy * h) / 2 }, rot);
  const nc = { x: anchorWorld.x - nextLocal.x, y: anchorWorld.y - nextLocal.y };
  return { x: nc.x - w / 2, y: nc.y - h / 2, w, h };
}

/**
 * Several shapes resized together by a corner of the box around them: each one keeps its place and size relative
 * to that box (`ratio` keeps the group's proportions).
 */
export function scaleGroup(
  bounds: Box,
  handle: Handle,
  delta: Point,
  boxes: readonly Box[],
  opts: { ratio?: boolean } = {},
): { bounds: Box; boxes: Box[] } {
  const next = resizeBox(bounds, 0, handle, delta, { ratio: opts.ratio, min: MIN_SIDE });
  const kx = bounds.w > 0 ? next.w / bounds.w : 1;
  const ky = bounds.h > 0 ? next.h / bounds.h : 1;
  return {
    bounds: next,
    boxes: boxes.map((b) => ({
      x: next.x + (b.x - bounds.x) * kx,
      y: next.y + (b.y - bounds.y) * ky,
      w: Math.max(1, b.w * kx),
      h: Math.max(1, b.h * ky),
    })),
  };
}

/** The angle (degrees, 0..360) a rotation handle above the box gives with the pointer at `p`; Shift snaps to 15°. */
export function rotationAt(c: Point, p: Point, snap = false): number {
  let deg = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90;
  if (snap) deg = Math.round(deg / 15) * 15;
  return ((deg % 360) + 360) % 360;
}

/**
 * A pen stroke's points (x, y pairs) made lighter to keep: points nearer than `tolerance` to the line between the
 * ones kept around them go (Ramer-Douglas-Peucker), at most `max` numbers are left (every so many kept past that),
 * each rounded to a hundredth. The stroke still reads the same: its path is smoothed when drawn (`strokePath`).
 */
export function thinStroke(points: readonly number[], tolerance: number, max = 4000): number[] {
  const n = Math.floor(points.length / 2);
  const at = (i: number): Point => ({ x: points[2 * i] as number, y: points[2 * i + 1] as number });
  const r = (v: number) => Math.round(v * 100) / 100;
  let kept: number[];
  if (n <= 2) kept = Array.from({ length: n }, (_, i) => i);
  else {
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const spans: [number, number][] = [[0, n - 1]];
    while (spans.length) {
      const [i, j] = spans.pop() as [number, number];
      let far = tolerance;
      let pick = -1;
      for (let k = i + 1; k < j; k++) {
        const d = distanceToSegment(at(k), at(i), at(j));
        if (d > far) {
          far = d;
          pick = k;
        }
      }
      if (pick >= 0) {
        keep[pick] = 1;
        spans.push([i, pick], [pick, j]);
      }
    }
    kept = [];
    for (let i = 0; i < n; i++) if (keep[i]) kept.push(i);
  }
  const most = Math.max(2, Math.floor(max / 2));
  if (kept.length > most) {
    const step = (kept.length - 1) / (most - 1);
    const all = kept;
    kept = Array.from({ length: most }, (_, i) => all[Math.round(i * step)] as number);
  }
  return kept.flatMap((i) => [r(points[2 * i] as number), r(points[2 * i + 1] as number)]);
}

/** How near (screen pixels) a press must be to an arrow or a frame's edge to take it. */
export const HIT_SLOP = 6;

/**
 * What a marquee over the world box `rect` takes: shapes it touches, frames only when it holds them whole (a marquee
 * started inside a frame never takes the frame), and nothing inside a frame it takes (the frame carries them).
 */
export function marqueeHits(shapes: readonly ShapeView[], byId: ReadonlyMap<string, ShapeView>, rect: Box): string[] {
  const hits: string[] = [];
  for (const s of shapes) {
    const b = shapeBounds(s, byId);
    if (s.type === "frame") {
      if (b.x >= rect.x && b.y >= rect.y && b.x + b.w <= rect.x + rect.w && b.y + b.h <= rect.y + rect.h) {
        hits.push(s.id);
      }
      continue;
    }
    if (rectsIntersect(b, rect) || (b.w === 0 && b.h === 0 && containsPoint(rect, b))) hits.push(s.id);
  }
  return topLevelOf(hits, shapes);
}

/**
 * The boxes a moving selection snaps to: every shape on screen that isn't moving (nor inside a moving frame), and
 * isn't an arrow.
 */
export function snapTargets(
  shapes: readonly ShapeView[],
  byId: ReadonlyMap<string, ShapeView>,
  moving: ReadonlySet<string>,
  visible: Box,
): Box[] {
  const inside = descendantsOf(moving, shapes);
  const out: Box[] = [];
  for (const s of shapes) {
    if (s.type === "arrow" || moving.has(s.id) || inside.has(s.id)) continue;
    const b = shapeBounds(s, byId);
    if (rectsIntersect(b, visible, 200)) out.push(b);
  }
  return out;
}

/** A box from two corners (a drag in any direction). */
export function boxFrom(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
