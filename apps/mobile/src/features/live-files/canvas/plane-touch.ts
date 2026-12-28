import { useEffect, useMemo } from "react";
import { type SharedValue, useDerivedValue, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { reportError } from "@/lib/error-reports";
import { type Pt, toWorld } from "./camera";
import { EMPTY_HANDED, type Hand, underFinger } from "./hand";
import { STROKE_MAX } from "./logic";
import type { Travel } from "./Placed";
import { catches, drags, frameOf, goesOn, halts, letsGo, type PlaneCamera, stays, zooms } from "./plane-camera";

/*
 * A finger on a canvas (ADR 0339), from where it lands to where it lifts: worklets that the plane's gestures call. It
 * takes along what is in the person's hands, stretches it by its handle, draws with the pen or an arrow, and moves the
 * plane everywhere else; two fingers always move and zoom it. Everything goes with it on the UI thread, and the file
 * hears of it once, as it lifts.
 */

/** What one finger does: with none of them it takes what is chosen, or the plane. */
export type PlaneTool = "pen" | "arrow" | "comment" | null;

/** What a touch became. */
type Became = "drag" | "move" | "stretch" | "ink" | "arrow" | "hold" | "pinch" | null;

/** A pan, as its gesture tells of it. */
interface Told extends Pt {
  numberOfPointers: number;
}

/** What is being drawn: a line's points, or an arrow's two ends, as x, y pairs in world units. */
export interface Drawing {
  /** Which one it is: when the file has it, it is taken off, and never the one after it. */
  of: number;
  as: "pen" | "arrow";
  points: number[];
}

export interface PlaneTouch {
  camera: PlaneCamera;
  hand: SharedValue<Hand>;
  /** All the way that what is in the person's hands went with their fingers. */
  gone: SharedValue<Travel>;
  /** Where in the world the finger that moves it, or its handle, took hold. Null: none has it. */
  took: SharedValue<Pt | null>;
  /** That finger, in points. */
  finger: SharedValue<Pt>;
  /** How many fingers its place was told for. */
  fingers: SharedValue<number>;
  became: SharedValue<Became>;
  /** The pan it is told by: an iPhone's strip where one leaves the page has its own. */
  by: SharedValue<"page" | "edge" | null>;
  /** Whether it stopped the plane as it moved by itself. */
  caught: SharedValue<boolean>;
  landed: SharedValue<Pt>;
  /** What was under it as it landed. */
  on: SharedValue<ReturnType<typeof underFinger>>;
  /** The zoom a pinch began at. */
  from: SharedValue<number>;
  tool: SharedValue<PlaneTool>;
  ink: SharedValue<Drawing>;
}

/** What the plane tells the app of a touch. */
export interface PlaneTells {
  /** The person moves the view themselves. */
  moved: () => void;
  /** They took hold of what is in their hands. */
  lifted: () => void;
  /** They let go of it, that far from where it was when it was chosen, at that zoom. */
  dropped: (travel: Travel, zoom: number) => void;
  /** Its handle is that far now (world units) from where the finger took it, at that zoom; it was let go of. */
  pulled: (by: Pt, zoom: number) => void;
  stretched: () => void;
  /** A line was drawn, at that zoom. */
  drew: (line: Drawing, zoom: number) => void;
  /** The arrow being drawn is there now, at that zoom; it was let go of. */
  aims: (arrow: Drawing, zoom: number) => void;
  tied: (arrow: Drawing, zoom: number) => void;
}

/** What it takes to know where a finger that has something is. */
type Holding = Pick<PlaneTouch, "took" | "finger"> & { camera: Pick<PlaneCamera, "cam"> };

const worldOf = ({ finger, camera }: Pick<Holding, "finger" | "camera">): Pt => {
  "worklet";
  return toWorld(finger.get(), camera.cam.get());
};

/** How far the finger that has something is from where it took hold of it, in world units. */
export const pullOf = (touch: Holding): Pt => {
  "worklet";
  const from = touch.took.get();
  if (!from) return { x: 0, y: 0 };
  const at = worldOf(touch);
  return { x: at.x - from.x, y: at.y - from.y };
};

/** The way of what is in the person's hands, up to where the finger is now, however the plane moves under it. */
export const travelOf = (touch: Holding & Pick<PlaneTouch, "gone" | "became">): Travel => {
  "worklet";
  const gone = touch.gone.get();
  if (touch.took.get() === null || touch.became.get() !== "move") return gone;
  const by = pullOf(touch);
  return { of: gone.of, x: gone.x + by.x, y: gone.y + by.y };
};

/** How far a handle is pulled now. Null: no finger has it. */
export const pulling = (touch: Holding & Pick<PlaneTouch, "became">): Pt | null => {
  "worklet";
  return touch.became.get() === "stretch" && touch.took.get() !== null ? pullOf(touch) : null;
};

/** The app says what is in the person's hands now. Another choice has a way of its own, that begins there. */
export function holds({ hand, gone, took }: PlaneTouch, next: Hand) {
  "worklet";
  if (gone.get().of !== next.of) {
    gone.set({ of: next.of, x: 0, y: 0 });
    took.set(null);
  }
  hand.set(next);
}

const PLANE: ReturnType<typeof underFinger> = { on: "plane", toHandle: Number.POSITIVE_INFINITY };

export function lands(touch: PlaneTouch, { x, y }: Told) {
  "worklet";
  const { camera, hand, gone, tool, caught, became, landed, on } = touch;
  caught.set(catches(camera));
  became.set(null);
  landed.set({ x, y });
  const free = tool.get() === null;
  on.set(free ? underFinger({ x, y }, hand.get(), gone.get(), camera.cam.get(), frameOf(camera)) : PLANE);
}

/** A point of a line nearer the last one than this (points) adds nothing to it. */
const STEP = 1.5;

/** The line goes on to `at` (world). */
function draws({ ink, camera }: PlaneTouch, at: Pt) {
  "worklet";
  const { s } = camera.cam.get();
  const { points } = ink.get();
  const n = points.length;
  const near = Math.hypot(at.x - (points[n - 2] ?? 0), at.y - (points[n - 1] ?? 0)) * s < STEP;
  if (near || n > STROKE_MAX - 2) return;
  ink.modify((line) => {
    "worklet";
    line.points.push(at.x, at.y);
    return line;
  });
}

/** What was drawn goes. */
function wipes({ ink }: PlaneTouch) {
  "worklet";
  ink.set({ ...ink.get(), points: [] });
}

/** The file has that one now: the finger's goes, unless another one was begun. */
export function driesUp(touch: PlaneTouch, of: number) {
  "worklet";
  if (touch.ink.get().of === of) wipes(touch);
}

/** What a finger draws, at most, before a second one that lands with it: such a line was never meant (points). */
const NEVER_MEANT = 24;

function barely({ ink, camera }: PlaneTouch): boolean {
  "worklet";
  const { s } = camera.cam.get();
  const { points } = ink.get();
  let long = 0;
  for (let i = 2; i + 1 < points.length && long <= NEVER_MEANT; i += 2)
    long += Math.hypot((points[i] ?? 0) - (points[i - 2] ?? 0), (points[i + 1] ?? 0) - (points[i - 1] ?? 0)) * s;
  return long <= NEVER_MEANT;
}

/** It moved far enough to be more than a tap. */
export function starts(touch: PlaneTouch, { x, y, numberOfPointers }: Told, tells: PlaneTells) {
  "worklet";
  const { camera, became, finger, fingers, landed, tool, took, ink, on } = touch;
  if (became.get() !== null) return;
  finger.set({ x, y });
  fingers.set(numberOfPointers);
  const one = numberOfPointers <= 1;
  const cam = camera.cam.get();
  const at = toWorld({ x, y }, cam);
  const draw = tool.get();
  if (one && (draw === "pen" || draw === "arrow")) {
    // From where it landed: what it went until now belongs to the line too.
    const from = toWorld(landed.get(), cam);
    const of = ink.get().of + 1;
    if (draw === "arrow") {
      ink.set({ of, as: draw, points: [from.x, from.y, at.x, at.y] });
      became.set("arrow");
      return;
    }
    ink.set({ of, as: draw, points: [from.x, from.y] });
    became.set("ink");
    draws(touch, at);
    return;
  }
  const what = one ? on.get().on : "plane";
  if (what === "plane") {
    became.set("drag");
    scheduleOnRN(tells.moved);
    return;
  }
  took.set(at);
  became.set(what === "handle" ? "stretch" : "move");
  scheduleOnRN(tells.lifted);
}

export function goes(touch: PlaneTouch, e: Told & { changeX: number; changeY: number }, tells: PlaneTells) {
  "worklet";
  const { camera, became, finger, fingers, landed, took, ink } = touch;
  const at = { x: e.x, y: e.y };
  const it = became.get();
  if (it === "move" || it === "stretch") {
    const from = took.get();
    if (from && fingers.get() !== e.numberOfPointers) {
      // The place told is the middle of the fingers: one more or one less puts it elsewhere, and takes nothing along.
      fingers.set(e.numberOfPointers);
      const was = worldOf(touch);
      const is = toWorld(at, camera.cam.get());
      took.set({ x: from.x + is.x - was.x, y: from.y + is.y - was.y });
    }
    finger.set(at);
    goesOn(camera, at, landed.get());
    return;
  }
  if (it === "ink" || it === "arrow") {
    if (e.numberOfPointers <= 1) {
      const there = toWorld(at, camera.cam.get());
      if (it === "ink") draws(touch, there);
      else {
        const drawn = ink.get();
        const to = { ...drawn, points: [drawn.points[0] ?? 0, drawn.points[1] ?? 0, there.x, there.y] };
        ink.set(to);
        scheduleOnRN(tells.aims, to, camera.cam.get().s);
      }
      return;
    }
    // A hand that rests beside a line lets it wait. Two fingers that came together move the plane.
    if (!barely(touch)) return;
    wipes(touch);
    became.set("drag");
    scheduleOnRN(tells.moved);
  }
  if (it !== "hold" && it !== null) drags(camera, e.changeX, e.changeY);
}

/** It lifted, at that speed. */
export function lifts(
  touch: PlaneTouch,
  e: { velocityX: number; velocityY: number; canceled: boolean },
  tells: PlaneTells,
) {
  "worklet";
  const { camera, became, gone, took, ink } = touch;
  const it = became.get();
  if (it === "drag") letsGo(camera, e.canceled ? 0 : e.velocityX, e.canceled ? 0 : e.velocityY);
  else if (it === "move") {
    const to = travelOf(touch);
    gone.set(to);
    took.set(null);
    halts(camera);
    scheduleOnRN(tells.dropped, to, camera.cam.get().s);
  } else if (it === "stretch") {
    scheduleOnRN(tells.pulled, pullOf(touch), camera.cam.get().s);
    took.set(null);
    halts(camera);
    scheduleOnRN(tells.stretched);
  } else if (it === "ink") scheduleOnRN(tells.drew, ink.get(), camera.cam.get().s);
  else if (it === "arrow") scheduleOnRN(tells.tied, ink.get(), camera.cam.get().s);
}

/** Two fingers that part or meet: they zoom, unless one of them has something in it. */
export function pinches(touch: PlaneTouch, tells: PlaneTells) {
  "worklet";
  const { camera, became, from, ink } = touch;
  const it = became.get();
  if (it === "move" || it === "stretch" || it === "hold") return;
  if (it === "ink" && !barely(touch)) scheduleOnRN(tells.drew, ink.get(), camera.cam.get().s);
  else if (it === "ink" || it === "arrow") wipes(touch);
  became.set("pinch");
  from.set(camera.cam.get().s);
  scheduleOnRN(tells.moved);
}

export function zoomsBy({ camera, became, from }: PlaneTouch, scale: number, focal: Pt) {
  "worklet";
  if (became.get() === "pinch") zooms(camera, from.get() * scale, focal);
}

/** They zoom no more: a finger that stays goes on moving the plane. */
export function parts({ became }: PlaneTouch) {
  "worklet";
  if (became.get() === "pinch") became.set("drag");
}

/** No finger is left. */
export function leaves({ camera }: PlaneTouch) {
  "worklet";
  stays(camera);
}

/** Whether a tap is one: a touch that stops the plane as it glides, or that became something else, isn't. */
export const isTap = ({ caught, became }: PlaneTouch): boolean => {
  "worklet";
  return !caught.get() && became.get() === null;
};

/** A finger that rests takes what is under it for a menu. Answers whether it does. */
export function rests({ caught, became, on, tool }: PlaneTouch, itself: number): boolean {
  "worklet";
  const draws = tool.get() === "pen" || tool.get() === "arrow";
  if (draws || caught.get() || became.get() !== null || on.get().toHandle <= itself) return false;
  became.set("hold");
  return true;
}

function tellMistake(text: string) {
  console.warn(`a gesture of the canvas failed: ${text}`);
  reportError(new Error(text), { where: "canvas.gesture" });
}

/** A mistake in what a gesture does is told, and the touch goes on: thrown on the UI thread it would close the app. */
export function safely(does: () => void) {
  "worklet";
  try {
    does();
  } catch (error) {
    scheduleOnRN(tellMistake, error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  }
}

/** A plane's touches: one for as long as the plane is there. */
export function usePlaneTouch(camera: PlaneCamera, using: PlaneTool) {
  const hand = useSharedValue<Hand>(EMPTY_HANDED);
  const gone = useSharedValue<Travel>({ of: 0, x: 0, y: 0 });
  const took = useSharedValue<Pt | null>(null);
  const finger = useSharedValue<Pt>({ x: 0, y: 0 });
  const fingers = useSharedValue(1);
  const became = useSharedValue<Became>(null);
  const by = useSharedValue<"page" | "edge" | null>(null);
  const caught = useSharedValue(false);
  const landed = useSharedValue<Pt>({ x: 0, y: 0 });
  const on = useSharedValue(PLANE);
  const from = useSharedValue(1);
  const tool = useSharedValue<PlaneTool>(using);
  const ink = useSharedValue<Drawing>({ of: 0, as: "pen", points: [] });
  useEffect(() => tool.set(using), [tool, using]);
  const touch = useMemo<PlaneTouch>(
    () => ({ camera, hand, gone, took, finger, fingers, became, by, caught, landed, on, from, tool, ink }),
    [camera, hand, gone, took, finger, fingers, became, by, caught, landed, on, from, tool, ink],
  );
  const { cam } = camera;
  const travel = useDerivedValue(
    () => travelOf({ gone, took, finger, became, camera: { cam } }),
    [gone, took, finger, became, cam],
  );
  return { touch, travel };
}
