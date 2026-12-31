import { useEffect, useRef } from "react";
import { useAnimatedReaction } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useLatest } from "../../shared/parts";
import type { Cam, Frame } from "./camera";
import { frameOf, type PlaneCamera } from "./plane-camera";

/** How long nothing moves the plane before what goes by where it rests is worked out (ms). */
const RESTED_MS = 150;

/** Hears where a canvas's plane rests, or is going to by itself, a moment after a finger let go of it or its box changed. */
export function useRested(camera: PlaneCamera, hears: (at: Cam, frame: Frame) => void) {
  const { rest, size } = camera;
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const waits = useLatest(() => {
    clearTimeout(waiting.current);
    waiting.current = setTimeout(() => {
      const at = rest.get();
      if (at) hears(at, frameOf(camera));
    }, RESTED_MS);
  });
  useEffect(() => () => clearTimeout(waiting.current), []);
  useAnimatedReaction(
    () => ({ at: rest.get(), size: size.get() }),
    () => scheduleOnRN(waits),
    [rest, size, waits],
  );
}
