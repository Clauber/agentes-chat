import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions } from "react-native";
import {
  cancelAnimation,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { motion } from "@/ui";
import { useContentWidth } from "@/ui/area";
import { afterLetGo, draggedBy, thrown } from "@/ui/scroll-physics";
import { os } from "@/ui/Text";
import { withScroll } from "@/ui/withScroll";
import { crisp } from "../shared/crisp";
import {
  type Camera,
  cameraEnds,
  clamp,
  clampCamera,
  dropOf,
  type Frame,
  frozenSize,
  type GridAxes,
  type GridBox,
  type Point,
  revealCamera,
  rowHeaderWidth,
  shiftAt,
  zoomCamera,
} from "./grid-view";
import type { GridLayout } from "./model";

const NOWHERE: Point = { x: 0, y: 0 };

/** A value of the UI thread that is only read here. */
type Read<T> = Pick<SharedValue<T>, "get">;

/** A sheet's camera as the UI thread holds it (ADR 0339): what a finger does to it are the worklets below. */
export interface SheetCamera {
  x: SharedValue<number>;
  y: SharedValue<number>;
  s: SharedValue<number>;
  /** The zoom its words are laid out at: a pinch only scales them, and they are laid out anew as the fingers leave. */
  laid: SharedValue<number>;
  axes: SharedValue<GridAxes>;
  /** Its box on screen, once its letters are as high as they go. */
  size: SharedValue<{ width: number; height: number }>;
  /** Points of the page over its letters, which go up with the rows first. */
  lead: SharedValue<number>;
  /** How much of its foot what floats there covers. */
  foot: Read<number>;
  /** How far under its place the grid stands now, on whole device pixels (`dropOf`). */
  drop: Read<number>;
  /** Where it comes to rest by itself, let go of. */
  rest: SharedValue<Point | null>;
  /** When a finger last moved it. */
  moved: SharedValue<number>;
  /** The block kept in view whatever comes over the grid: the cell being written. */
  held: SharedValue<GridBox | null>;
  /**
   * How much farther what is read starts now than as the sheet opened, for all that others put in before it. The sheet
   * is laid out that much back, in the very frame that draws those rows: what is read doesn't move at all.
   */
  shift: Point;
  /** The same as far as the UI thread knows: it hears of it, and moves the camera by it, a frame later. */
  shifted: SharedValue<Point>;
}

export const cameraAt = ({ x, y, s }: SheetCamera): Camera => {
  "worklet";
  return { x: x.get(), y: y.get(), s: s.get() };
};

/** The camera as what is drawn now needs it, whether or not the UI thread has heard yet of what was put in. */
export const cameraDrawn = ({ x, y, s, shift, shifted }: SheetCamera): Camera => {
  "worklet";
  const heard = shifted.get();
  return { x: x.get() + shift.x - heard.x, y: y.get() + shift.y - heard.y, s: s.get() };
};

export const frameOf = ({ size, lead, foot }: SheetCamera): Frame => {
  "worklet";
  const { width, height } = size.get();
  return { width, height, lead: lead.get(), foot: foot.get() };
};

/** What still moves within this far of its rest (points) is as good as still: a touch there is no less a touch. */
const STILL = 12;

/** A finger landed: what glided stands still. Answers whether that is what the touch did. */
export function catches(camera: SheetCamera): boolean {
  "worklet";
  const { x, y, s, rest } = camera;
  const to = rest.get();
  cancelAnimation(x);
  cancelAnimation(y);
  if (!to) return false;
  rest.set(null);
  return Math.hypot(to.x - x.get(), to.y - y.get()) * s.get() > STILL;
}

const ends = (low: number, high: number, zoom: number, screen: number) => {
  "worklet";
  return { low: low * zoom, high: high * zoom, screen };
};

/** The finger moved by `dx` and `dy` points, and the sheet with it: past its ends an iPhone's gives way. */
export function drags(camera: SheetCamera, dx: number, dy: number, gives = true) {
  "worklet";
  const { x, y, s, moved } = camera;
  moved.set(Date.now());
  const zoom = s.get();
  const frame = frameOf(camera);
  const { low, high } = cameraEnds(zoom, frame, camera.axes.get());
  // What fits from side to side stays; a page always answers a finger up and down.
  const across = gives && high.x > low.x ? frame.width : 0;
  const down = gives ? frame.height : 0;
  if (dx !== 0) x.set(draggedBy(x.get() * zoom, -dx, ends(low.x, high.x, zoom, across), os) / zoom);
  if (dy !== 0) y.set(draggedBy(y.get() * zoom, -dy, ends(low.y, high.y, zoom, down), os) / zoom);
}

const restOf = (
  from: number,
  { velocity, low, high, per }: { velocity: number; low: number; high: number; per: number },
) => {
  "worklet";
  return afterLetGo({ from: from * per, velocity, low: low * per, high: high * per }, 60, os).at / per;
};

/** Let go of at that speed (the finger's, points a second): it goes on as the system's own lists do. */
export function letsGo(camera: SheetCamera, vx: number, vy: number) {
  "worklet";
  const { x, y, s, rest, moved } = camera;
  const per = s.get();
  const { low, high } = cameraEnds(per, frameOf(camera), camera.axes.get());
  const since = Date.now() - moved.get();
  const go = {
    // What fits from side to side stays, however slanted the finger left it.
    x: { velocity: high.x > low.x ? -thrown(vx, since) : 0, low: low.x, high: high.x, per },
    y: { velocity: -thrown(vy, since), low: low.y, high: high.y, per },
  };
  rest.set({ x: restOf(x.get(), go.x), y: restOf(y.get(), go.y) });
  x.set(withScroll(go.x));
  y.set(withScroll(go.y));
}

/** A touch that went nowhere: a sheet it caught past its end comes back. What brings a cell in meanwhile goes on. */
export function comesBack(camera: SheetCamera) {
  "worklet";
  const { x, y, s } = cameraAt(camera);
  const to = clampCamera(x, y, s, frameOf(camera), camera.axes.get());
  if (to.x !== x || to.y !== y) letsGo(camera, 0, 0);
}

/** The zoom changed to `next` about a point of the grid's box, as it stands on the page now. */
export function zooms(camera: SheetCamera, next: number, focal: Point) {
  "worklet";
  const now = cameraAt(camera);
  const axes = camera.axes.get();
  const to = zoomCamera(now, next, { x: focal.x, y: focal.y + dropOf(now, axes) }, frameOf(camera), axes);
  camera.s.set(to.s);
  camera.x.set(to.x);
  camera.y.set(to.y);
}

const GOES = { duration: motion.panel, easing: motion.easeOut } as const;

function goes(camera: SheetCamera, to: Point) {
  "worklet";
  const { x, y, rest } = camera;
  rest.set(null);
  if (to.x !== x.get()) x.set(withTiming(to.x, GOES));
  if (to.y !== y.get()) y.set(withTiming(to.y, GOES));
}

/** Brings a block into view, moving as little as it takes. While one writes, the page over the letters leaves its room. */
export function brings(camera: SheetCamera, box: GridBox) {
  "worklet";
  const axes = camera.axes.get();
  const frame = frameOf(camera);
  const now = cameraAt(camera);
  const from = camera.held.get()
    ? { ...clampCamera(now.x, Math.max(now.y, frozenSize(axes).h), now.s, frame, axes), s: now.s }
    : now;
  goes(camera, revealCamera(from, box, frame, axes));
}

/** Its box, what floats over it or the page over its letters changed: what is written stays in view, the rest within its ends. */
function settles(camera: SheetCamera) {
  "worklet";
  const held = camera.held.get();
  if (held) return brings(camera, held);
  const { x, y, s } = cameraAt(camera);
  const to = clampCamera(x, y, s, frameOf(camera), camera.axes.get());
  if (to.x !== x || to.y !== y) goes(camera, to);
}

/** The page over its letters is measured anew: what shows of it goes on showing, and all of it before anything moved. */
function leads(camera: SheetCamera, to: number) {
  "worklet";
  const { y, s, lead } = camera;
  const from = lead.get();
  lead.set(to);
  const gone = frozenSize(camera.axes.get()).h;
  if (y.get() < gone || y.get() <= gone - from / s.get()) y.set(y.get() + (from - to) / s.get());
}

/** Another sheet: from its first cell, or where it was left, the page over the letters as far up as it was. */
function opens(camera: SheetCamera, axes: GridAxes, left: Point | null) {
  "worklet";
  const { x, y, s } = camera;
  const drop = dropOf(cameraAt(camera), camera.axes.get());
  cancelAnimation(x);
  cancelAnimation(y);
  camera.rest.set(null);
  camera.axes.set(axes);
  camera.shifted.set(NOWHERE);
  const start = frozenSize(axes);
  const to = left && drop <= 0 ? left : { x: left?.x ?? start.w, y: start.h - drop / s.get() };
  const at = clampCamera(to.x, to.y, s.get(), frameOf(camera), axes);
  x.set(at.x);
  y.set(at.y);
}

/** The same sheet with another shape: what is read stays where it is, `by` the rows and columns put in before it. */
function reshapes(camera: SheetCamera, axes: GridAxes, by: Point, shift: Point) {
  "worklet";
  const { x, y, s } = camera;
  camera.axes.set(axes);
  camera.shifted.set(shift);
  if (by.x !== 0 || by.y !== 0) {
    cancelAnimation(x);
    cancelAnimation(y);
    camera.rest.set(null);
  }
  const at = clampCamera(x.get() + by.x, y.get() + by.y, s.get(), frameOf(camera), axes);
  if (at.x !== x.get()) x.set(at.x);
  if (at.y !== y.get()) y.set(at.y);
}

export const axesOf = (layout: GridLayout): GridAxes => ({
  key: layout.key,
  rowStarts: layout.rowStarts,
  colStarts: layout.colStarts,
  frozenRows: layout.frozenRows,
  frozenCols: layout.frozenCols,
  headerW: rowHeaderWidth(layout.rows),
});

/**
 * Where what must not move starts, on each axis: the cell being written, else the first one in sight. Null where it is
 * frozen, or the sheet stands at its start, which shows what is put in there.
 */
function readFrom({ rowStarts, colStarts, frozenRows, frozenCols }: GridLayout, at: Point, held: GridBox | null) {
  const from = (starts: readonly number[], frozen: number, seen: number, writes: number | undefined) => {
    if (writes !== undefined) return writes < frozen ? null : (starts[writes] ?? null);
    return seen > (starts[frozen] ?? 0) ? seen : null;
  };
  return {
    x: from(colStarts, frozenCols, at.x, held?.c1),
    y: from(rowStarts, frozenRows, at.y, held?.r1),
  };
}

/** The words a sheet opens at: the size the person set in their system, as far as a grid still reads as one. */
const MOST_AT_FIRST = 1.6;

/** What the page around a grid says: how much of it stands over the letters, and what floats at its foot. */
export interface GridPage {
  lead: number;
  foot: Read<number>;
}

/**
 * The camera of a sheet (ADR 0339), alone on its screen or under its page's title. It keeps what is read where it is
 * when others put rows in before it, and each sheet opens where it was left.
 */
export function useSheetCamera(layout: GridLayout, page?: GridPage): SheetCamera {
  const { height, fontScale } = useWindowDimensions();
  const width = useContentWidth();
  const lead = page?.lead ?? 0;
  const axes = useMemo(() => axesOf(layout), [layout]);
  const start = frozenSize(axes);
  const zoom = clamp(fontScale, 1, MOST_AT_FIRST);
  const none = useSharedValue(0);
  const own = {
    x: useSharedValue(start.w),
    y: useSharedValue(start.h - lead / zoom),
    s: useSharedValue(zoom),
    laid: useSharedValue(zoom),
    axes: useSharedValue(axes),
    size: useSharedValue({ width, height }),
    lead: useSharedValue(lead),
    rest: useSharedValue<Point | null>(null),
    moved: useSharedValue(0),
    held: useSharedValue<GridBox | null>(null),
    shifted: useSharedValue(NOWHERE),
  };
  const { y, s, axes: shape, size } = own;
  const drop = useDerivedValue(() => crisp(dropOf({ y: y.get(), s: s.get() }, shape.get())), [y, s, shape]);
  const foot = page?.foot ?? none;
  const first = useRef({ ...own, drop });
  const [shift, setShift] = useState(NOWHERE);
  const camera = useMemo<SheetCamera>(() => ({ ...first.current, foot, shift }), [foot, shift]);

  const shown = useRef({ layout, lead });
  const left = useRef(new Map<string, Point>());
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { layout, lead };
    if (was.lead !== lead) scheduleOnUI(leads, camera, lead);
    if (was.layout === layout) return;
    const at = { x: camera.x.get(), y: camera.y.get() };
    if (was.layout.key !== layout.key) {
      left.current.set(was.layout.key, at);
      setShift(NOWHERE);
      scheduleOnUI(opens, camera, axes, left.current.get(layout.key) ?? null);
      return;
    }
    const read = readFrom(was.layout, at, camera.held.get());
    const by = {
      x: read.x === null ? 0 : shiftAt(sides(was.layout), sides(layout), read.x),
      y: read.y === null ? 0 : shiftAt(tops(was.layout), tops(layout), read.y),
    };
    const next = by.x === 0 && by.y === 0 ? camera.shift : { x: camera.shift.x + by.x, y: camera.shift.y + by.y };
    // Drawn once more before anyone sees it, in the same frame.
    setShift(next);
    scheduleOnUI(reshapes, camera, axes, by, next);
  }, [layout, axes, lead, camera]);

  useAnimatedReaction(
    () => ({ ...size.get(), foot: foot.get() }),
    (now, was) => {
      if (!was || (now.width === was.width && now.height === was.height && now.foot === was.foot)) return;
      settles(camera);
    },
    [size, foot, camera],
  );
  return camera;
}

/**
 * What goes up with the sheet's rows until its letters stay (the page over it, its names, the sheet itself) stands where
 * the page lays it out, and is moved by this from there.
 */
export function useRides({ drop, lead }: SheetCamera) {
  return useAnimatedStyle(() => ({ transform: [{ translateY: drop.get() - lead.get() }] }), [drop, lead]);
}

const tops = (layout: GridLayout) => ({ starts: layout.rowStarts, ids: layout.rowIds });
const sides = (layout: GridLayout) => ({ starts: layout.colStarts, ids: layout.colIds });
