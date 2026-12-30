import type { SkImage } from "@shopify/react-native-skia";
import { useEffect, useState } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import { useDerivedValue, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { dragFocus, photoOverflow } from "../chat/wallpaper-logic";

/** A share as the server keeps it: 0 to 1, three decimals. */
export const unit = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;

/**
 * A photo covering `box`, dragged by `gesture` to choose the part that shows: its point of interest stays in the box
 * whatever the box's size. `draw`: where it stands, for Skia's `Image`. `focus()`: that point, 0 to 1 each way.
 * `drags`: how many times a drag changed that part, for what was said of the one that showed before.
 */
export function usePhotoFrame(image: SkImage, box: { width: number; height: number }) {
  const { x, y, width, height } = photoOverflow(image.width(), image.height(), box.width, box.height);
  const fx = useSharedValue(0.5);
  const fy = useSharedValue(0.5);
  const fromX = useSharedValue(0.5);
  const fromY = useSharedValue(0.5);
  // How far it runs past the box.
  const overX = useSharedValue(0);
  const overY = useSharedValue(0);
  useEffect(() => {
    overX.set(x);
    overY.set(y);
  }, [x, y, overX, overY]);
  const dragged = useSharedValue(0);
  const moved = useSharedValue(false);
  const [drags, setDrags] = useState(0);
  const imageX = useDerivedValue(() => -overX.get() * fx.get());
  const imageY = useDerivedValue(() => -overY.get() * fy.get());
  const gesture = usePanGesture({
    maxPointers: 1,
    // At once: a page that scrolls would take a drag up or down over.
    minDistance: 1,
    // Clear of the screen's left edge: the system's swipe back starts there.
    hitSlop: { left: -24 },
    onActivate: () => {
      "worklet";
      fromX.set(fx.get());
      fromY.set(fy.get());
      moved.set(false);
    },
    onUpdate: (e) => {
      "worklet";
      const toX = dragFocus(fromX.get(), e.translationX, overX.get());
      const toY = dragFocus(fromY.get(), e.translationY, overY.get());
      if (!moved.get() && (toX !== fx.get() || toY !== fy.get())) {
        moved.set(true);
        dragged.set(dragged.get() + 1);
        scheduleOnRN(setDrags, dragged.get());
      }
      fx.set(toX);
      fy.set(toY);
    },
  });
  return {
    gesture,
    drags,
    draw: { x: imageX, y: imageY, width, height, fit: "fill" as const },
    focus: () => ({ x: unit(fx.get()), y: unit(fy.get()) }),
  };
}
