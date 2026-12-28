import {
  useLongPressGesture,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import { useAnimatedReaction } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { AT_ITS_EDGE, ON_THE_PAGE } from "../shared/page-pan";
import type { Cam, Frame, Pt } from "./camera";
import { HANDLE_ITSELF } from "./hand";
import { frameOf } from "./plane-camera";
import {
  goes,
  isTap,
  lands,
  leaves,
  lifts,
  type PlaneTells,
  type PlaneTouch,
  parts,
  pinches,
  pulling,
  rests,
  safely,
  starts,
  zoomsBy,
} from "./plane-touch";

/** A line begins as the finger moves, not a few points later. */
const DRAWS = { minDistance: 1 };

/** A finger that did nothing but tap or rest there, on the canvas as it stood. */
export type Hears = (at: Pt, cam: Cam, frame: Frame) => void;

/** The gestures of a canvas (ADR 0339), each telling the finger's own worklets (`plane-touch`) of it. */
export function usePlaneGestures(
  touch: PlaneTouch,
  tells: PlaneTells,
  { draws, tapped, held }: { draws: boolean; tapped: Hears; held: Hears },
) {
  const { by, camera, became, took, finger } = touch;
  const { cam } = camera;
  const { pulled } = tells;
  // Told as the finger moves, and as the plane goes on under one that rests at the screen's side.
  useAnimatedReaction(
    () => pulling({ became, took, finger, camera: { cam } }),
    (by) => {
      if (by) scheduleOnRN(pulled, by, cam.get().s);
    },
    [became, took, finger, cam, pulled],
  );
  const takes = (pan: "page" | "edge") =>
    ({
      ...(pan === "page" ? ON_THE_PAGE : AT_ITS_EDGE),
      ...(pan === "page" && draws ? DRAWS : {}),
      maxPointers: 2,
      averageTouches: true,
      onBegin: (e) => {
        "worklet";
        // A second finger, on the strip the other one has.
        if (by.get() !== null && by.get() !== pan) return;
        by.set(pan);
        safely(() => lands(touch, e));
      },
      onActivate: (e) => {
        "worklet";
        if (by.get() === pan) safely(() => starts(touch, e, tells));
      },
      onUpdate: (e) => {
        "worklet";
        if (by.get() === pan) safely(() => goes(touch, e, tells));
      },
      onDeactivate: (e) => {
        "worklet";
        if (by.get() === pan) safely(() => lifts(touch, e, tells));
      },
      onFinalize: () => {
        "worklet";
        if (by.get() !== pan) return;
        by.set(null);
        safely(() => leaves(touch));
      },
    }) satisfies Parameters<typeof usePanGesture>[0];
  const pan = usePanGesture(takes("page"));
  const edge = usePanGesture(takes("edge"));
  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      safely(() => pinches(touch, tells));
    },
    onUpdate: (e) => {
      "worklet";
      safely(() => zoomsBy(touch, e.scale, { x: e.focalX, y: e.focalY }));
    },
    onFinalize: () => {
      "worklet";
      parts(touch);
    },
  });
  const tap = useTapGesture({
    maxDuration: 400,
    maxDistance: 10,
    onDeactivate: (e) => {
      "worklet";
      if (!e.canceled && isTap(touch)) scheduleOnRN(tapped, { x: e.x, y: e.y }, camera.cam.get(), frameOf(camera));
    },
  });
  const hold = useLongPressGesture({
    enabled: !draws,
    minDuration: 420,
    maxDistance: 10,
    onActivate: (e) => {
      "worklet";
      if (rests(touch, HANDLE_ITSELF)) scheduleOnRN(held, { x: e.x, y: e.y }, camera.cam.get(), frameOf(camera));
    },
  });
  return useSimultaneousGestures(pinch, pan, edge, tap, hold);
}
