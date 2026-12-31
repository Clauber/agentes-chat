import { useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { type SharedValue, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { type Grows, nearsEnd } from "./near-end";

/**
 * Asks a list for more rows as the end of the ones it holds comes within reach (`grows`), read from its scroll on the
 * UI thread and asked once for each length its content has.
 */
export function useNearEnd(y: SharedValue<number>, grows: Grows | undefined) {
  const screen = useSharedValue(0);
  const content = useSharedValue(0);
  const told = useSharedValue(0);
  const latest = useRef(grows);
  latest.current = grows;
  const [tell] = useState(() => () => latest.current?.more());
  const of = grows?.of;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list may be just as long as the one asked before it
  useEffect(() => told.set(0), [of, told]);
  useAnimatedReaction(
    () => {
      const length = content.get();
      return nearsEnd(y.get(), screen.get(), length) && length !== told.get() ? length : 0;
    },
    (length) => {
      if (length === 0) return;
      told.set(length);
      scheduleOnRN(tell);
    },
  );
  return {
    screen,
    content,
    onLayout: (e: LayoutChangeEvent) => screen.set(e.nativeEvent.layout.height),
    onContentSizeChange: (_width: number, height: number) => content.set(height),
  };
}
