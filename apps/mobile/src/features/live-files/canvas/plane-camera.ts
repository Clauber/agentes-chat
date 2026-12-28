import { useEffect, useMemo, useState } from "react";
import { useWindowDimensions } from "react-native";
import {
  type AnimationObject,
  cancelAnimation,
  defineAnimation,
  makeMutable,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useReducedMotion } from "@/ui";
import { afterLetGo, thrown } from "@/ui/scroll-physics";
import { os } from "@/ui/Text";
import {
  betweenCams,
  type Cam,
  centerOn,
  clearOf,
  type Frame,
  fitCam,
  type Pt,
  panBy,
  revealCam,
  sameCam,
  toScreen,
  viewCenter,
  type WBox,
  writesCam,
  zoomAt,
} from "./camera";

/** A value of the UI thread that is only read here. */
type Read<T> = Pick<SharedValue<T>, "get">;

/** What one writes in or cuts: its box and the size of its words, in world units. */
export interface Watched {
  box: WBox;
  size: number;
}

/** A canvas's camera as the UI thread holds it (ADR 0339): what a finger does to it are the worklets below. */
export interface PlaneCamera {
  /** Its place and its zoom are one value: nothing is ever drawn from half of a move. */
  cam: SharedValue<Cam>;
  /** The zoom alone, for what changes only with it. */
  zoom: Read<number>;
  /** The plane's own box on screen. */
  size: SharedValue<{ width: number; height: number }>;
  /** How much of its top the page's bar covers. */
  over: number;
  /** How much of its foot what floats there covers. */
  under: Read<number>;
  /** Where it is once nothing moves it: where it is going by itself, or where it stands. Null while a finger has it. */
  rest: SharedValue<Cam | null>;
  /** When a finger last moved it. */
  moved: SharedValue<number>;
  /** What it opened on, all of it in sight, for as long as nothing took it elsewhere. */
  opened: SharedValue<WBox | null>;
  /** What one writes in or cuts stays in sight, whatever comes over the plane. */
  watched: SharedValue<Watched | null>;
  /** Where it was before that, and goes back to after it, unless a finger took it elsewhere meanwhile. */
  before: SharedValue<Cam | null>;
  /** The person asked their phone for less motion: it goes everywhere at once. */
  still: boolean;
}

export const frameOf = ({ size, over, under }: PlaneCamera): Frame => {
  "worklet";
  const { width, height } = size.get();
  return { width, height, over, under: under.get() };
};

/** What still moves within this far of its rest (points) is as good as still: a touch there is no less a touch. */
const STILL = 12;

/** A finger landed: what moved by itself stands still. Answers whether that is what the touch did. */
export function catches({ cam, rest, opened }: PlaneCamera): boolean {
  "worklet";
  const to = rest.get();
  opened.set(null);
  cancelAnimation(cam);
  rest.set(null);
  if (!to) return false;
  const now = cam.get();
  const left = toScreen(to, now);
  return Math.hypot(left.x, left.y) > STILL || Math.abs(to.s / now.s - 1) > 0.02;
}

/** The finger moved by `dx` and `dy` points, and the plane with it. */
export function drags({ cam, moved, before }: PlaneCamera, dx: number, dy: number) {
  "worklet";
  moved.set(Date.now());
  before.set(null);
  cam.set(panBy(cam.get(), dx, dy));
}

/** The zoom changed to `next` about a point of the plane. */
export function zooms({ cam, moved, before }: PlaneCamera, next: number, focal: Pt) {
  "worklet";
  moved.set(Date.now());
  before.set(null);
  cam.set(zoomAt(cam.get(), next, focal));
}

/** Its own box is another one (a fold, a split): what it opened on is all in sight still, or its middle stays there. */
export function resizes(camera: PlaneCamera, next: { width: number; height: number }) {
  "worklet";
  const { cam, size, rest, opened } = camera;
  const was = frameOf(camera);
  if (was.width === next.width && was.height === next.height) return;
  size.set(next);
  const now = rest.get() ?? cam.get();
  const all = opened.get();
  const frame = frameOf(camera);
  const to = all ? fitCam(all, frame) : centerOn(viewCenter(now, was), frame, now.s);
  cancelAnimation(cam);
  cam.set(to);
  if (rest.get()) rest.set(to);
}

/** Whatever moves it stops there. */
export function halts({ cam }: PlaneCamera) {
  "worklet";
  cancelAnimation(cam);
}

/** A finger that lifted leaves the plane where it is, unless something sent it on its way meanwhile. */
export function stays({ cam, rest }: PlaneCamera) {
  "worklet";
  if (!rest.get()) rest.set(cam.get());
}

/**
 * How the plane moves by itself: thrown by a finger at that speed (points a second), evenly at that speed for as long
 * as something keeps it going, or sent somewhere.
 */
type Way = { thrown: Pt } | { steady: Pt } | { to: Cam; lasts: number };

/** Where it is on its way `ms` after it left, and whether it is there. */
function along(from: Cam, way: Way, ms: number): { at: Cam; over: boolean } {
  "worklet";
  if ("thrown" in way) {
    const go = (start: number, velocity: number) => {
      const ends = { low: Number.NEGATIVE_INFINITY, high: Number.POSITIVE_INFINITY };
      return afterLetGo({ from: start * from.s, velocity: -velocity, ...ends }, ms / 1000, os);
    };
    const x = go(from.x, way.thrown.x);
    const y = go(from.y, way.thrown.y);
    return { at: { x: x.at / from.s, y: y.at / from.s, s: from.s }, over: x.over && y.over };
  }
  if ("steady" in way) return { at: panBy(from, (way.steady.x * ms) / 1000, (way.steady.y * ms) / 1000), over: false };
  const left = 1 - Math.min(1, ms / way.lasts);
  // It answers at once and comes to rest softly.
  return left <= 0 ? { at: way.to, over: true } : { at: betweenCams(from, way.to, 1 - left ** 3), over: false };
}

interface Moving extends AnimationObject {
  from: Cam;
  since: number;
}

/** The camera's value on such a way, from wherever it is as it is given to it. */
function withWay(way: Way): Cam {
  "worklet";
  return defineAnimation<Moving>(0 as never, () => {
    "worklet";
    return {
      // Its value is one whole thing: taken as it is, not key by key as the library's own animations take an object.
      isHigherOrder: true,
      since: 0,
      onStart: (moving: Moving, from: Cam, now: number) => {
        moving.from = from;
        moving.since = now;
        moving.current = { ...from };
      },
      onFrame: (moving: Moving, now: number) => {
        // The frame it starts in may be told as a little earlier than the finger that let go.
        if (now < moving.since) moving.since = now;
        const { at, over } = along(moving.from, way, now - moving.since);
        moving.current = { ...at };
        return over;
      },
    } as unknown as Moving;
  }) as unknown as Cam;
}

/** Let go of at that speed (the finger's, points a second): it goes on as the system's own lists do. */
export function letsGo({ cam, rest, moved }: PlaneCamera, vx: number, vy: number) {
  "worklet";
  const since = Date.now() - moved.get();
  const way = { thrown: { x: thrown(vx, since), y: thrown(vy, since) } };
  rest.set(along(cam.get(), way, 60_000).at);
  cam.set(withWay(way));
}

/** This near an edge of what nothing covers, a finger with something in it takes the plane along (points, a second). */
const EDGE = 40;
const EDGE_SPEED = 720;
/** How far towards that edge it goes from where it landed until it means it: what is taken there stays there. */
const MEANS_IT = 24;

/**
 * How much of its speed the plane has on one axis: `near`, how far past the edge's line; `towards`, how far it came. It
 * is slow at that line and quick only at the very side, so a finger there still puts a thing where it wants it.
 */
const push = (near: number, towards: number) => {
  "worklet";
  const share = (v: number) => Math.min(1, Math.max(0, v));
  return share(near / EDGE) ** 2 * share(towards / MEANS_IT);
};

/** A finger at `at` (points), which landed at `from`, carries something: near an edge the plane goes on under it. */
export function goesOn(camera: PlaneCamera, at: Pt, from: Pt) {
  "worklet";
  const { cam, moved } = camera;
  const { x, y, w, h } = clearOf(frameOf(camera));
  const across = push(x + EDGE - at.x, from.x - at.x) - push(at.x - (x + w - EDGE), at.x - from.x);
  const down = push(y + EDGE - at.y, from.y - at.y) - push(at.y - (y + h - EDGE), at.y - from.y);
  if (across === 0 && down === 0) {
    halts(camera);
    return;
  }
  moved.set(Date.now());
  cam.set(withWay({ steady: { x: across * EDGE_SPEED, y: down * EDGE_SPEED } }));
}

/** The least and the most a way across the plane lasts (ms). */
const SHORT = 260;
const LONG = 520;

/** Sends the plane to `to`: the farther the way, the longer it takes. */
export function goes(camera: PlaneCamera, to: Cam) {
  "worklet";
  const { cam, rest, opened, still } = camera;
  const from = cam.get();
  opened.set(null);
  rest.set(to);
  if (still || sameCam(from, to)) {
    cancelAnimation(cam);
    cam.set(to);
    return;
  }
  const { w, h } = clearOf(frameOf(camera));
  const far = Math.hypot((to.x - from.x) / w, (to.y - from.y) / h) * Math.min(from.s, to.s);
  cam.set(withWay({ to, lasts: Math.min(LONG, SHORT + 90 * (far + Math.abs(Math.log(to.s / from.s)))) }));
}

/** Shows all of `box`, and goes on showing it, whatever its own box becomes, for as long as nobody takes it elsewhere. */
export function fits(camera: PlaneCamera, box: WBox) {
  "worklet";
  goes(camera, fitCam(box, frameOf(camera)));
  camera.opened.set(box);
}

/** What it opened on is all of `box` by now, as others go on drawing: that is what it goes on showing. */
export function grows(camera: PlaneCamera, box: WBox) {
  "worklet";
  const was = camera.opened.get();
  if (was && (was.x !== box.x || was.y !== box.y || was.w !== box.w || was.h !== box.h)) fits(camera, box);
}

/** Moves as little as it takes to have all of `box` in sight. */
export function brings(camera: PlaneCamera, box: WBox) {
  "worklet";
  goes(camera, revealCam(box, camera.rest.get() ?? camera.cam.get(), frameOf(camera)));
}

/** The closest it comes to one thing by itself, and the ground around it (points). */
const CLOSE = 2;
const AROUND = 24;

/** Comes close to one thing, or no closer than its own size (`most` 1). */
export function nears(camera: PlaneCamera, box: WBox, most?: number) {
  "worklet";
  goes(camera, fitCam(box, frameOf(camera), AROUND, most ?? CLOSE));
}

/** Shows everything (`all`), or, where that is what it shows, comes to its own size about `at` (world). */
export function turns(camera: PlaneCamera, all: WBox | null, at: Pt) {
  "worklet";
  const now = camera.rest.get() ?? camera.cam.get();
  const whole = all && fitCam(all, frameOf(camera));
  const off = whole && toScreen(whole, now);
  const shows = !whole || !off || (Math.abs(whole.s / now.s - 1) < 0.02 && Math.hypot(off.x, off.y) < STILL);
  if (all && !shows) fits(camera, all);
  else goes(camera, zoomAt(now, 1, toScreen(at, now)));
}

/** One writes in that from now on, or cuts it, or, with null, is done: the plane goes back to where it was. */
export function watches(camera: PlaneCamera, next: Watched | null) {
  "worklet";
  const { cam, rest, watched, before } = camera;
  if (next && !watched.get()) before.set(rest.get() ?? cam.get());
  watched.set(next);
  const back = before.get();
  if (next || !back) return;
  before.set(null);
  goes(camera, back);
}

/** Its box or what floats over it changed: what one writes in or cuts stays in sight. */
export function keepsWatched(camera: PlaneCamera) {
  "worklet";
  const watched = camera.watched.get();
  if (!watched) return;
  const to = writesCam(watched.box, watched.size, camera.rest.get() ?? camera.cam.get(), frameOf(camera));
  if (!sameCam(to, camera.rest.get() ?? camera.cam.get())) goes(camera, to);
}

/** The size of a canvas with nothing on it, about its own middle: it opens there, and what comes is drawn whole. */
const EMPTY: WBox = { x: 0, y: 0, w: 0, h: 0 };

/**
 * The camera of a canvas's page: `over` its bar's height, `under` what floats at its foot. It is `of` one canvas, whose
 * things it opens on (`opens`): where it stands is made with it, so the first drawing is already the right one.
 */
export function usePlaneCamera({
  over,
  under,
  of,
  opens,
}: {
  over: number;
  under: Read<number>;
  of: unknown;
  opens: () => WBox | null;
}): PlaneCamera {
  const { width, height } = useWindowDimensions();
  const makes = () => {
    const box = opens() ?? EMPTY;
    const at = fitCam(box, { width, height, over, under: under.get() });
    return { of, cam: makeMutable(at), rest: makeMutable<Cam | null>(at), opened: makeMutable<WBox | null>(box) };
  };
  const [made, setMade] = useState(makes);
  if (made.of !== of) setMade(makes());
  const { cam, rest, opened } = made;
  useEffect(() => () => cancelAnimation(cam), [cam]);
  const size = useSharedValue({ width, height });
  const moved = useSharedValue(0);
  const watched = useSharedValue<Watched | null>(null);
  const before = useSharedValue<Cam | null>(null);
  const still = useReducedMotion();
  const zoom = useDerivedValue(() => cam.get().s, [cam]);
  const camera = useMemo<PlaneCamera>(
    () => ({ cam, zoom, size, over, under, rest, moved, opened, watched, before, still }),
    [cam, zoom, size, over, under, rest, moved, opened, watched, before, still],
  );
  useAnimatedReaction(
    () => ({ size: size.get(), under: under.get(), watched: watched.get() }),
    () => keepsWatched(camera),
    [size, under, watched, camera],
  );
  return camera;
}
