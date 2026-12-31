import {
  useLongPressGesture,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { Cam, Pt } from "../../live-files/canvas/camera";
import { AT_ITS_EDGE, ON_THE_PAGE } from "../../live-files/shared/page-pan";
import { catches, comesBack, drags, letsGo, type PdfCamera, zooms } from "./pdf-camera";

/** A drag that starts more than this much along one axis than the other keeps to it until the finger lifts. */
const ONE_WAY = 2;

/** A finger that did nothing but tap or rest there, on the pages as they stood. Told on the JS thread. */
export type Hears = (at: Pt, cam: Cam) => void;

/**
 * What fingers do to the pages of a PDF (ADR 0339): one moves them as the system's own lists are moved, two bring them
 * closer about where they are, a tap and a hold are told. `moved`: the person moved the view themselves.
 */
export function usePdfGestures(camera: PdfCamera, tells: { tapped: Hears; held: Hears; moved: () => void }) {
  const { cam } = camera;
  const { tapped, held, moved } = tells;
  // The touch that is on: whether it stopped the pages as they glided, where it landed, and what it became.
  const caught = useSharedValue(false);
  const landed = useSharedValue<Pt>({ x: 0, y: 0 });
  const only = useSharedValue<"x" | "y" | null>(null);
  const became = useSharedValue<"drag" | "pinch" | "hold" | null>(null);
  /** The pan it is told by. */
  const by = useSharedValue<"page" | "edge" | null>(null);
  const takes = (pan: "page" | "edge") =>
    ({
      ...(pan === "page" ? ON_THE_PAGE : AT_ITS_EDGE),
      maxPointers: 2,
      averageTouches: true,
      onBegin: (e) => {
        "worklet";
        // A second finger, on the strip the other one has.
        if (by.get() !== null && by.get() !== pan) return;
        by.set(pan);
        caught.set(catches(camera));
        became.set(null);
        landed.set({ x: e.x, y: e.y });
      },
      onActivate: (e) => {
        "worklet";
        if (by.get() !== pan || became.get() !== null) return;
        became.set("drag");
        const dx = Math.abs(e.x - landed.get().x);
        const dy = Math.abs(e.y - landed.get().y);
        only.set(e.numberOfPointers > 1 ? null : dy > dx * ONE_WAY ? "y" : dx > dy * ONE_WAY ? "x" : null);
        scheduleOnRN(moved);
      },
      onUpdate: (e) => {
        "worklet";
        if (by.get() !== pan) return;
        if (became.get() === "pinch") drags(camera, e.changeX, e.changeY, false);
        else if (became.get() === "drag")
          drags(camera, only.get() === "y" ? 0 : e.changeX, only.get() === "x" ? 0 : e.changeY, true);
      },
      onDeactivate: (e) => {
        "worklet";
        if (by.get() !== pan || became.get() !== "drag") return;
        const across = !e.canceled && only.get() !== "y";
        const down = !e.canceled && only.get() !== "x";
        letsGo(camera, across ? e.velocityX : 0, down ? e.velocityY : 0);
      },
      onFinalize: () => {
        "worklet";
        if (by.get() !== pan) return;
        by.set(null);
        if (became.get() !== "drag") comesBack(camera);
      },
    }) satisfies Parameters<typeof usePanGesture>[0];
  const pan = usePanGesture(takes("page"));
  const edge = usePanGesture(takes("edge"));
  const from = useSharedValue(1);
  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      if (became.get() === "hold") return;
      became.set("pinch");
      only.set(null);
      from.set(cam.get().s);
      scheduleOnRN(moved);
    },
    onUpdate: (e) => {
      "worklet";
      if (became.get() === "pinch") zooms(camera, from.get() * e.scale, { x: e.focalX, y: e.focalY });
    },
    onFinalize: () => {
      "worklet";
      // The finger that stays goes on dragging them.
      if (became.get() === "pinch") became.set("drag");
    },
  });
  const tap = useTapGesture({
    maxDuration: 400,
    maxDistance: 10,
    onDeactivate: (e) => {
      "worklet";
      // A touch that stops the pages as they glide is for nothing else, as in any list.
      if (!e.canceled && !caught.get() && became.get() === null) scheduleOnRN(tapped, { x: e.x, y: e.y }, cam.get());
    },
  });
  const hold = useLongPressGesture({
    minDuration: 450,
    maxDistance: 10,
    onActivate: (e) => {
      "worklet";
      if (caught.get() || became.get() !== null) return;
      became.set("hold");
      scheduleOnRN(held, { x: e.x, y: e.y }, cam.get());
    },
  });
  return useSimultaneousGestures(pinch, pan, edge, tap, hold);
}

/** Up or down on what stands over the pages, a finger takes them along. Sideways it is that part's own. */
export function useGoesWithPages(camera: PdfCamera, moved: () => void) {
  const went = useSharedValue(false);
  return usePanGesture({
    activeOffsetY: [-8, 8],
    failOffsetX: [-12, 12],
    onBegin: () => {
      "worklet";
      went.set(false);
      catches(camera);
    },
    onActivate: () => {
      "worklet";
      went.set(true);
      scheduleOnRN(moved);
    },
    onUpdate: (e) => {
      "worklet";
      drags(camera, 0, e.changeY, true);
    },
    onDeactivate: (e) => {
      "worklet";
      letsGo(camera, 0, e.canceled ? 0 : e.velocityY);
    },
    onFinalize: () => {
      "worklet";
      if (!went.get()) comesBack(camera);
    },
  });
}
