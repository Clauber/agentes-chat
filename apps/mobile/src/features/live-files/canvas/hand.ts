import {
  type ArrowEnd,
  arrowLine,
  type Box,
  boundsOf,
  type CanvasView,
  descendantsOf,
  lineWidth,
  movable,
  type Point,
  pointsBounds,
  resolveEnd,
  routePoints,
  type ShapeView,
  wholeOf,
} from "@agenteschat/live/canvas";
import { cornersOf, type Four } from "./board";
import { type Cam, clearBox, type Frame, inside, type Pt, toScreen, toWorld, type WBox } from "./camera";
import type { Place, Travel } from "./Placed";

/*
 * What is in the person's hands on a canvas (ADR 0339): what a finger takes along, which arrows bend after it, where
 * its rings and its handle stand, and what of it a finger lands on. Pure, and worklets where the UI thread asks.
 */

/** An arrow with one end that goes along and one that stays: it is drawn anew at every step of the finger. */
export interface Bent {
  arrow: ShapeView;
  /** What each end is on, or where it is. */
  from: Box | Point;
  to: Box | Point;
  /** The end that goes. */
  goes: "from" | "to";
}

export interface Carried {
  /** What the file moves: a section's things follow it by themselves. */
  ids: readonly string[];
  /** All that goes along just as it is, what is in a section and the arrows between what goes with it. */
  along: ReadonlySet<string>;
  bent: readonly Bent[];
}

export const NOTHING: Carried = { ids: [], along: new Set(), bent: [] };

/** What a finger takes along of what is chosen, as `moveShapes` will move it. */
export function carriedBy(chosen: readonly string[], view: CanvasView): Carried {
  const { list, byId } = view;
  const ids = movable(chosen, view);
  if (ids.length === 0) return NOTHING;
  const along = new Set([...ids, ...descendantsOf(ids, list)]);
  const bent: Bent[] = [];
  for (const arrow of list) {
    if (arrow.type !== "arrow") continue;
    // An end on a thing goes where that thing goes, a free one with the arrow itself.
    const own = along.has(arrow.id);
    const goes = (end: ArrowEnd | undefined) => (end && "shape" in end ? along.has(end.shape) : own);
    const first = goes(arrow.from);
    const last = goes(arrow.to);
    if (first && last) {
      along.add(arrow.id);
      continue;
    }
    along.delete(arrow.id);
    const from = resolveEnd(arrow.from, byId);
    const to = resolveEnd(arrow.to, byId);
    if ((first || last) && from && to && !arrow.hidden) bent.push({ arrow, from, to, goes: first ? "from" : "to" });
  }
  return along.size === 0 && bent.length === 0 ? NOTHING : { ids, along, bent };
}

/** A ring around a thing as it is turned, or around all that holds together. */
export interface Ring {
  key: string;
  at: Place;
  corners: Four;
  /** How far off the thing it runs, in points: a line has nothing around it to run along. */
  out: number;
  /** Whether it goes along with the finger. The one of an arrow that bends waits until it is let go of. */
  way: "along" | "bent" | "still";
}

/** The page's own ground between a thing and its ring, in points, and around a line. */
const OUT = 2.5;
const OUT_OF_A_LINE = 7;
/** Past this many things chosen one ring goes around all of them. */
const MOST_RINGS = 40;

const square = (r: number): Four => [r, r, r, r];

function ringOf(shape: ShapeView, byId: CanvasView["byId"]): Omit<Ring, "way"> | null {
  const { id: key, type, x, y, w, h, rot } = shape;
  if (type === "arrow") {
    const line = arrowLine(shape, byId);
    if (!line) return null;
    const thick = lineWidth(shape);
    const points = routePoints(line, shape.route);
    if (points.length === 2) {
      const [dx, dy] = [line.x2 - line.x1, line.y2 - line.y1];
      const long = Math.hypot(dx, dy) + thick;
      const middle = { x: (line.x1 + line.x2 - long) / 2, y: (line.y1 + line.y2 - thick) / 2 };
      const at = { ...middle, w: long, h: thick, rot: (Math.atan2(dy, dx) * 180) / Math.PI };
      return { key, at, corners: square(thick / 2), out: OUT_OF_A_LINE };
    }
    const at = pointsBounds(points.flatMap((p) => [p.x, p.y]));
    return at && { key, at, corners: square(4), out: OUT_OF_A_LINE };
  }
  // A stroke is as wide as its pen past the box of its points.
  const past = type === "draw" ? lineWidth(shape) / 2 : 0;
  const at = { x: x - past, y: y - past, w: w + 2 * past, h: h + 2 * past, rot };
  return { key, at, corners: cornersOf(shape), out: OUT };
}

/** The rings of what is chosen: one for each thing, or one around a whole group. */
export function ringsOf(chosen: readonly string[], view: CanvasView, { along, bent }: Carried): Ring[] {
  const { byId } = view;
  const all = new Set(chosen.filter((id) => byId.has(id)));
  const left = new Set(all);
  const rings: Ring[] = [];
  const bends = new Set(bent.map(({ arrow }) => arrow.id));
  const wayOf = (ids: readonly string[]) =>
    ids.some((id) => along.has(id)) ? "along" : ids.some((id) => bends.has(id)) ? "bent" : "still";
  const around = (key: string, ids: readonly string[]) => {
    const at = boundsOf(
      ids.filter((id) => !byId.get(id)?.hidden),
      byId,
    );
    if (at) rings.push({ key, at, corners: square(6), out: OUT, way: wayOf(ids) });
  };
  if (all.size > MOST_RINGS) {
    around("all", [...all]);
    return rings;
  }
  for (const id of all) {
    const shape = byId.get(id);
    if (!shape || !left.delete(id)) continue;
    const whole = shape.group ? wholeOf(id, view) : [id];
    if (whole.length > 1 && whole.every((one) => all.has(one))) {
      for (const one of whole) left.delete(one);
      around(shape.group ?? id, whole);
      continue;
    }
    const ring = ringOf(shape, byId);
    if (ring) rings.push({ ...ring, way: wayOf([id]) });
  }
  return rings;
}

/** The canvas with one thing in another box, as it is while its handle is pulled: the file hears of it at the end. */
export function withBox(view: CanvasView, id: string, box: WBox): CanvasView {
  const shape = view.byId.get(id);
  if (!shape) return view;
  const { points, w, h } = shape;
  const across = w ? box.w / w : 1;
  const down = h ? box.h / h : 1;
  const now: ShapeView = {
    ...shape,
    ...box,
    ...(points ? { points: points.map((v, i) => v * (i % 2 ? down : across)) } : {}),
  };
  return {
    ...view,
    list: view.list.map((one) => (one === shape ? now : one)),
    byId: new Map(view.byId).set(id, now),
  };
}

/** What is in the person's hands, as the UI thread knows it. */
export interface Hand {
  /** Which choice it is, as its things and the finger's way count them (`Travel`). */
  of: number;
  /** How much of that way the file holds already: its places are where the file has them. */
  dropped: Pt;
  places: readonly Place[];
  /** The corner with the handle, where there is one. */
  corner: Pt | null;
  /** The least side of the thing it stretches, in world units. */
  side: number;
  /** Whether any of it goes with a finger. */
  goes: boolean;
  /** The arrows that bend after it. */
  bent: readonly BentWay[];
}

/** An arrow that bends, as the UI thread draws it at each step. */
export type BentWay = Omit<Bent, "arrow"> & Pick<ShapeView, "route" | "heads" | "strokeWidth">;

export const EMPTY_HANDED: Hand = {
  of: 0,
  dropped: { x: 0, y: 0 },
  places: [],
  corner: null,
  side: 0,
  goes: false,
  bent: [],
};

/** How far a finger took what is in the person's hands past where the file has it. */
export const aheadOf = ({ of, dropped }: Pick<Hand, "of" | "dropped">, travel: Travel): Pt => {
  "worklet";
  return travel.of === of ? { x: travel.x - dropped.x, y: travel.y - dropped.y } : { x: 0, y: 0 };
};

/** How far a finger may be from what it takes, in points. */
const NEAR = 8;
/** The handle answers this far around it, and on a small thing no farther in than leaves the rest of it to be taken. */
export const HANDLE_REACH = 26;
const HANDLE_SHARE = 0.36;
/** A finger that rests this near it means the handle. */
export const HANDLE_ITSELF = 14;

/** Whether `p` (world) is on the place as it is turned, or no farther than `air` units from it. */
const onPlace = (p: Pt, { x, y, w, h, rot = 0 }: Place, air: number) => {
  "worklet";
  const a = (-rot * Math.PI) / 180;
  const dx = p.x - x - w / 2;
  const dy = p.y - y - h / 2;
  const across = Math.abs(dx * Math.cos(a) - dy * Math.sin(a));
  const down = Math.abs(dx * Math.sin(a) + dy * Math.cos(a));
  return across <= w / 2 + air && down <= h / 2 + air;
};

/** What a finger at `p` (points) has under it of what is in the person's hands, and how far it is from the handle. */
export function underFinger(
  p: Pt,
  hand: Hand,
  travel: Travel,
  cam: Cam,
  frame: Frame,
): { on: "handle" | "thing" | "plane"; toHandle: number } {
  "worklet";
  const { places, corner, side, goes } = hand;
  const ahead = aheadOf(hand, travel);
  const world = toWorld(p, cam);
  const at = { x: world.x - ahead.x, y: world.y - ahead.y };
  const on = (air: number) => {
    for (const place of places) if (onPlace(at, place, air)) return true;
    return false;
  };
  let toHandle = Number.POSITIVE_INFINITY;
  if (corner) {
    const there = toScreen({ x: corner.x + ahead.x, y: corner.y + ahead.y }, cam);
    toHandle = Math.hypot(p.x - there.x, p.y - there.y);
    if (toHandle <= (on(0) ? Math.min(HANDLE_REACH, side * cam.s * HANDLE_SHARE) : HANDLE_REACH))
      return { on: "handle", toHandle };
  }
  if (!goes || !on(NEAR / cam.s)) return { on: "plane", toHandle };
  // A section one is wholly inside of is the ground there: the plane goes on moving under the finger.
  const seen = clearBox(cam, frame);
  const all = { x: seen.x - ahead.x, y: seen.y - ahead.y, w: seen.w, h: seen.h };
  const grounds = places.length === 1 && places[0] && !places[0].rot && inside(all, places[0]);
  return { on: grounds ? "plane" : "thing", toHandle };
}
