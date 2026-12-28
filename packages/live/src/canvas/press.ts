import { groupMembersOf, type LiveGroup, outermostGroup } from "../groups";
import { type Box, center, containsPoint, type Point, routeArrow, type Segment, turnPoint, union } from "./geometry";
import { arrowLine, descendantsOf, shapeBounds } from "./store";
import type { ArrowRoute, ShapeView } from "./types";

/**
 * What a press on a canvas takes (ADR 0196 §2), the same under a pointer and under a finger: the thing that is there,
 * what holds together with it, and what of a choice moves by itself.
 */

/** How far `p` is from the segment `a`–`b`. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** How far `p` is from a line through `points` (one point: from it; none: endless). */
export function distanceToPolyline(p: Point, points: readonly Point[]): number {
  if (points.length === 1) {
    const only = points[0] as Point;
    return Math.hypot(p.x - only.x, p.y - only.y);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < points.length; i++) {
    best = Math.min(best, distanceToSegment(p, points[i] as Point, points[i + 1] as Point));
  }
  return best;
}

/** A pen stroke's points in the world (they are kept from its box's corner). */
export function strokePoints(s: Pick<ShapeView, "x" | "y" | "points">): Point[] {
  const pts = s.points ?? [];
  const out: Point[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    out.push({ x: s.x + (pts[i] as number), y: s.y + (pts[i + 1] as number) });
  }
  return out;
}

/** Points a curve is drawn through, to take and outline it (`routeArrow`'s path, which every app draws). */
const CURVE_STEPS = 16;

/** The points along an arrow's route: its two ends, the corners of an elbow, or a curve's points. */
export function routePoints(line: Segment, route: ArrowRoute | undefined): Point[] {
  const a = { x: line.x1, y: line.y1 };
  const b = { x: line.x2, y: line.y2 };
  if (!route || route === "straight") return [a, b];
  const d = routeArrow(line, route).d;
  const n = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  if (d.includes("Q")) {
    const [sx = a.x, sy = a.y, cx = a.x, cy = a.y, ex = b.x, ey = b.y] = n;
    const out: Point[] = [];
    for (let i = 0; i <= CURVE_STEPS; i++) {
      const t = i / CURVE_STEPS;
      const u = 1 - t;
      out.push({ x: u * u * sx + 2 * u * t * cx + t * t * ex, y: u * u * sy + 2 * u * t * cy + t * t * ey });
    }
    return out;
  }
  const out: Point[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i] as number, y: n[i + 1] as number });
  return out.length >= 2 ? out : [a, b];
}

/** How wide the line of an arrow or of a pen stroke is drawn, in world units. */
export function lineWidth(s: Pick<ShapeView, "type" | "tool" | "strokeWidth">): number {
  return s.strokeWidth ?? (s.type === "draw" ? (s.tool === "marker" ? 16 : 4) : 2);
}

/** What a press takes of a shape: a frame's inside is room for what isn't in it, unless the frame is chosen. */
export type HitPart = "body" | "frameInside" | "frameEdge";

const grown = (box: Box, x: number, y = x): Box => ({ x: box.x - x, y: box.y - y, w: box.w + 2 * x, h: box.h + 2 * y });

/**
 * The topmost shape under the world point `p`: arrows and pen strokes near their line, frames on their edge or (as
 * `frameInside`) anywhere inside, the rest inside their turned box. Locked shapes are taken too (they still select;
 * they don't move). `slop`: how far off a line or an edge a press still takes it, in world units. `least`: the side
 * nothing is taken as smaller than, for a finger on what is small on its screen.
 */
export function hitShape(
  shapes: readonly ShapeView[],
  byId: ReadonlyMap<string, ShapeView>,
  p: Point,
  { slop, least = 0 }: { slop: number; least?: number },
): { id: string; part: HitPart } | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (!s) continue;
    const { id, rot = 0 } = s;
    if (s.type === "arrow") {
      const line = arrowLine(s, byId);
      const reach = slop + lineWidth(s) / 2;
      if (line && distanceToPolyline(p, routePoints(line, s.route)) <= reach) return { id, part: "body" };
    } else if (s.type === "draw") {
      // A pen stroke is taken near its line, not anywhere in its box (a circle drawn round a picture leaves it free).
      const at = turnPoint(p, center(s), -rot);
      if (distanceToPolyline(at, strokePoints(s)) <= slop + lineWidth(s) / 2) return { id, part: "body" };
    } else if (s.type === "frame") {
      if (!containsPoint(grown(s, slop), p, rot)) continue;
      const within = s.w > 2 * slop && s.h > 2 * slop && containsPoint(grown(s, -slop), p, rot);
      return { id, part: within ? "frameInside" : "frameEdge" };
    } else {
      const body = grown(s, Math.max(0, (least - s.w) / 2), Math.max(0, (least - s.h) / 2));
      if (containsPoint(body, p, rot)) return { id, part: "body" };
    }
  }
  return null;
}

/** What a press on a shape takes: it, and all that holds together with it in its outermost group (ADR 0220 §3). */
export function wholeOf(
  id: string,
  {
    list,
    byId,
    groups,
  }: { list: readonly ShapeView[]; byId: ReadonlyMap<string, ShapeView>; groups: readonly LiveGroup[] },
): string[] {
  const group = byId.get(id)?.group;
  if (!group || !groups.some((g) => g.id === group)) return [id];
  return [id, ...groupMembersOf(list, groups, outermostGroup(groups, group)).filter((member) => member !== id)];
}

/** The ids without the ones inside a frame that is among them. */
export function topLevelOf(ids: readonly string[], shapes: readonly ShapeView[]): string[] {
  const frames = ids.filter((id) => shapes.some((s) => s.id === id && s.type === "frame"));
  if (!frames.length) return [...ids];
  const inside = descendantsOf(frames, shapes);
  return ids.filter((id) => !inside.has(id));
}

/** What of a choice moves by itself: not what is locked, nor what a frame among them carries. */
export function movable(
  ids: readonly string[],
  { list, byId }: { list: readonly ShapeView[]; byId: ReadonlyMap<string, ShapeView> },
): string[] {
  return topLevelOf(ids, list).filter((id) => byId.has(id) && !byId.get(id)?.locked);
}

/** The box around shapes (their turned bounds), or null. */
export function boundsOf(ids: readonly string[], byId: ReadonlyMap<string, ShapeView>): Box | null {
  const boxes: Box[] = [];
  for (const id of ids) {
    const s = byId.get(id);
    if (s) boxes.push(shapeBounds(s, byId));
  }
  return union(boxes);
}
