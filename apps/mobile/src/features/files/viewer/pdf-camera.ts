import { useEffect, useLayoutEffect, useMemo } from "react";
import { useWindowDimensions } from "react-native";
import {
  cancelAnimation,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { useReducedMotion } from "@/ui";
import { flat } from "@/ui/flat";
import { useContentWidth } from "@/ui/pane";
import { draggedBy, thrown } from "@/ui/scroll-physics";
import { os } from "@/ui/Text";
import { restsAt, wayTo, withWay } from "../../live-files/canvas/cam-way";
import { type Cam, clearOf, type Pt, sameCam, toScreen } from "../../live-files/canvas/camera";
import { crisp } from "../../live-files/shared/crisp";
import {
  endsAt,
  kept,
  lengthOf,
  madeWhole,
  PAGE_W,
  type PdfFrame,
  type PdfSheet,
  pageCam,
  readPage,
  resized,
  seesSpot,
  turned,
  wholePage,
  zoomed,
} from "./pdf-view";

/** A value of the UI thread that is only read here. */
type Read<T> = Pick<SharedValue<T>, "get">;

/** A PDF's camera as the UI thread holds it (ADR 0339): what a finger does to it are the worklets below. */
export interface PdfCamera {
  sheets: readonly PdfSheet[];
  /** Its place and its zoom are one value: nothing is ever drawn from half of a move. */
  cam: SharedValue<Cam>;
  /** The zoom alone, for what changes only with it. */
  zoom: Readonly<SharedValue<number>>;
  /** The box the pages are seen in. */
  size: SharedValue<{ width: number; height: number }>;
  /** How much of its top the page's bar covers. */
  over: number;
  /** How much of its foot what floats there covers. */
  under: Read<number>;
  /** Points of the title over the first page, which goes up with the pages. */
  lead: SharedValue<number>;
  /** Where it is once nothing moves it: where it is going by itself, or where it stands. Null while a finger has it. */
  rest: SharedValue<Cam | null>;
  /** When a finger last moved it. */
  moved: SharedValue<number>;
  /** The page one asked for: the one read, whatever else is in sight with it, until a finger moves them. */
  asked: SharedValue<number | null>;
  /** The point of the plane one writes about: it stays in sight, whatever comes over the pages. */
  held: SharedValue<Pt | null>;
  /** The person asked their phone for less motion: it goes everywhere at once. */
  still: boolean;
}

export const frameOf = ({ sheets, size, over, under, lead }: PdfCamera): PdfFrame => {
  "worklet";
  const { width, height } = size.get();
  return { width, height, over, under: under.get(), lead: lead.get(), length: lengthOf(sheets) };
};

/** The page one reads now. */
export const pageRead = (camera: PdfCamera): number => {
  "worklet";
  return camera.asked.get() ?? readPage(camera.sheets, camera.cam.get(), frameOf(camera));
};

/** What still moves within this far of its rest (points) is as good as still: a touch there is no less a touch. */
const STILL = 12;

/** A finger landed: what moved by itself stands still. Answers whether that is what the touch did. */
export function catches({ cam, rest }: PdfCamera): boolean {
  "worklet";
  const to = rest.get();
  cancelAnimation(cam);
  rest.set(null);
  if (!to) return false;
  const now = cam.get();
  const left = toScreen(to, now);
  return Math.hypot(left.x, left.y) > STILL || Math.abs(to.s / now.s - 1) > 0.02;
}

/** The finger moved by `dx` and `dy` points, and the pages with it: past their ends an iPhone's give way (`gives`). */
export function drags(camera: PdfCamera, dx: number, dy: number, gives: boolean) {
  "worklet";
  const { cam, moved, asked } = camera;
  moved.set(Date.now());
  asked.set(null);
  const { x, y, s } = cam.get();
  const frame = frameOf(camera);
  const { low, high } = endsAt(s, frame);
  // A page that fits from side to side stays there. Up and down they always answer a finger.
  const across = { low: low.x * s, high: high.x * s, screen: gives && (high.x - low.x) * s > 1 ? frame.width : 0 };
  const down = { low: low.y * s, high: high.y * s, screen: gives ? frame.height : 0 };
  cam.set({
    x: dx === 0 ? x : draggedBy(x * s, -dx, across, os) / s,
    y: dy === 0 ? y : draggedBy(y * s, -dy, down, os) / s,
    s,
  });
}

/** The zoom changed to `next` about a point of the screen. */
export function zooms(camera: PdfCamera, next: number, focal: Pt) {
  "worklet";
  const { cam, moved, asked } = camera;
  moved.set(Date.now());
  asked.set(null);
  cam.set(zoomed(cam.get(), next, focal, frameOf(camera)));
}

/** Sends it to `to`: the farther the way, the longer it takes. */
function goes(camera: PdfCamera, to: Cam) {
  "worklet";
  const { cam, rest, still } = camera;
  const from = cam.get();
  rest.set(to);
  if (still || sameCam(from, to)) {
    cancelAnimation(cam);
    cam.set(to);
    return;
  }
  const { w, h } = clearOf(frameOf(camera));
  cam.set(withWay(wayTo(from, to, w, h)));
}

/** Let go of at that speed (the finger's, points a second): it goes on as the system's own lists do. */
export function letsGo(camera: PdfCamera, vx: number, vy: number) {
  "worklet";
  const { cam, rest, moved } = camera;
  const now = cam.get();
  const frame = frameOf(camera);
  const whole = madeWhole(now, frame);
  if (whole) {
    goes(camera, whole);
    return;
  }
  const since = Date.now() - moved.get();
  const { low, high } = endsAt(now.s, frame);
  const fits = (high.x - low.x) * now.s <= 1;
  const way = { thrown: { x: fits ? 0 : thrown(vx, since), y: thrown(vy, since) }, low, high };
  rest.set(restsAt(now, way));
  cam.set(withWay(way));
}

/** Left where they are by a finger that threw nothing: past their end, or all but whole, they come back. */
export function comesBack(camera: PdfCamera) {
  "worklet";
  const { cam, rest } = camera;
  // Something sent them elsewhere meanwhile.
  if (rest.get()) return;
  const now = cam.get();
  const frame = frameOf(camera);
  if (madeWhole(now, frame) || !sameCam(kept(now, frame), now)) letsGo(camera, 0, 0);
  else rest.set(now);
}

/** A double tap: closer there, or back to the whole width of a page. */
export function turns(camera: PdfCamera, at: Pt) {
  "worklet";
  goes(camera, turned(camera.rest.get() ?? camera.cam.get(), at, frameOf(camera)));
}

/** Farther than this (views), nobody follows the way with their eyes: it comes in from the last of it. */
const FAR = 3;
const COMES_IN = 1;

/** Shows a page, or a point of it (on the plane). */
export function shows(camera: PdfCamera, index: number, spot: Pt | null) {
  "worklet";
  const { cam, rest, asked, sheets } = camera;
  const frame = frameOf(camera);
  const from = cam.get();
  const to = pageCam(sheets, index, rest.get() ?? from, frame, spot);
  const view = frame.height / to.s;
  const far = to.y - from.y;
  if (!camera.still && Math.abs(far) > FAR * view) cam.set({ ...to, y: to.y - Math.sign(far) * COMES_IN * view });
  asked.set(index);
  goes(camera, to);
}

/** Shows a page at once, as a finger goes through them all. */
export function flips(camera: PdfCamera, index: number) {
  "worklet";
  const { cam, rest, asked, sheets } = camera;
  const to = pageCam(sheets, index, rest.get() ?? cam.get(), frameOf(camera), null);
  cancelAnimation(cam);
  cam.set(to);
  rest.set(to);
  asked.set(index);
}

/** The box they are seen in is another one: as much of a page across, the same line under the bar. */
export function resizes(camera: PdfCamera, next: { width: number; height: number }) {
  "worklet";
  const { cam, rest, size } = camera;
  const { width, height } = size.get();
  if (width === next.width && height === next.height) return;
  const was = frameOf(camera);
  size.set(next);
  const to = resized(rest.get() ?? cam.get(), was, frameOf(camera));
  cancelAnimation(cam);
  cam.set(to);
  if (rest.get()) rest.set(to);
}

/** The title over them is measured anew: with it in sight they stand under it, as they did. */
function leads(camera: PdfCamera, to: number) {
  "worklet";
  const { cam, rest, lead } = camera;
  const from = lead.get();
  if (from === to) return;
  lead.set(to);
  const now = cam.get();
  if (now.y * now.s > 1 - from) return;
  const at = { ...now, y: now.y - (to - from) / now.s };
  cam.set(at);
  if (rest.get()) rest.set(at);
}

/** What floats at the foot changed, or what one writes about: that stays in sight, the pages within their ends. */
function settles(camera: PdfCamera) {
  "worklet";
  const now = camera.rest.get();
  // Under a finger they stay with it, and settle once it lets go.
  if (!now) return;
  const spot = camera.held.get();
  const frame = frameOf(camera);
  const to = spot ? seesSpot(now, spot, frame) : kept(now, frame);
  if (!sameCam(to, now)) goes(camera, to);
}

/**
 * The camera of a PDF's page: `over` its bar's height, `lead` how far down the first page begins under the title,
 * `under` what floats at its foot.
 */
export function usePdfCamera(
  sheets: readonly PdfSheet[],
  { over, lead: tall, under }: { over: number; lead: number; under: Read<number> },
): PdfCamera {
  const width = useContentWidth();
  const { height } = useWindowDimensions();
  const s = wholePage(width);
  const start: Cam = { x: (PAGE_W - width / s) / 2, y: 0, s };
  const cam = useSharedValue<Cam>(start);
  const rest = useSharedValue<Cam | null>(start);
  const size = useSharedValue({ width, height });
  const lead = useSharedValue(0);
  const moved = useSharedValue(0);
  const asked = useSharedValue<number | null>(null);
  const held = useSharedValue<Pt | null>(null);
  const zoom = useDerivedValue(() => cam.get().s, [cam]);
  const still = useReducedMotion();
  const camera = useMemo<PdfCamera>(
    () => ({ sheets, cam, zoom, size, over, under, lead, rest, moved, asked, held, still }),
    [sheets, cam, zoom, size, over, under, lead, rest, moved, asked, held, still],
  );
  useLayoutEffect(() => {
    scheduleOnUI(leads, camera, tall);
  }, [camera, tall]);
  useEffect(() => () => cancelAnimation(cam), [cam]);
  useAnimatedReaction(
    () => ({ under: under.get(), held: held.get() }),
    () => settles(camera),
    [under, held, camera],
  );
  return camera;
}

/** What goes up with the pages stands where the page lays it out, and is moved by this from there. */
export function useRides({ cam, lead }: PdfCamera) {
  return useAnimatedStyle(() => {
    const { y, s } = cam.get();
    return { transform: [{ translateY: crisp(-y * s - lead.get()) }] };
  }, [cam, lead]);
}

/** The plane itself, laid out under the title: a view with this holds the pages at their places on it. */
export function usePlane({ cam, lead }: PdfCamera) {
  return useAnimatedStyle(() => {
    const { x, y, s } = cam.get();
    return {
      transform: [{ translateX: crisp(-x * s) }, { translateY: crisp(-y * s - lead.get()) }, ...flat(s)],
    };
  }, [cam, lead]);
}
