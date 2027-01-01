import { cloneElement, isValidElement, type ReactNode, useEffect, useState } from "react";
import { Keyboard, type StyleProp, StyleSheet, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { FADE_OUT } from "@/ui/entrances";
import { goBack } from "@/ui/navigation";
import { motion, useReducedMotion } from "@/ui/theme";
import { routesUp, type StackNow, type StackRoute } from "../links/landing";
import { useLatest } from "../shared/parts";
import { takesWindow } from "./logic";
import { heard } from "./store";

const FADES = { duration: motion.base, easing: motion.easeOut } as const;
const IN_PAGE = heard("page");

/** Kept from a screen reader, on both systems, while something is over it. */
export const hiddenToReaders = (covered: boolean) =>
  ({
    accessibilityElementsHidden: covered,
    importantForAccessibility: covered ? "no-hide-descendants" : "auto",
  }) as const;

/**
 * Which of the stack's screens stand over the list and the page (`Over`): what takes the whole window, opened with the
 * window in columns, where the stack has the page's part alone. Opened in a phone's window it is the stack's, as there.
 * Each stays where it was opened as the device folds or unfolds, or it would start again.
 */
export function useOver(routes: readonly StackRoute[], inColumns: boolean): ReadonlySet<string> {
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const whole = routes.filter((r) => takesWindow(r.name)).map((r) => r.key);
  const isOver = (key: string) => opened.get(key) ?? inColumns;
  if (whole.length !== opened.size || whole.some((key) => !opened.has(key)))
    setOpened(new Map(whole.map((key) => [key, isOver(key)])));
  return new Set(whole.filter(isOver));
}

/** The stack as the router draws it, handed none of those screens: what they came over stays as it is in it. */
export function stackWithout(stack: ReactNode, over: ReadonlySet<string>): ReactNode {
  if (over.size === 0 || !isValidElement<{ state: StackNow<{ key: string }> }>(stack)) return stack;
  const { state } = stack.props;
  const stays = (r: { key: string }) => !over.has(r.key);
  const index = routesUp(state).filter(stays).length - 1;
  return cloneElement(stack, { state: { ...state, index, routes: state.routes.filter(stays) } });
}

/**
 * What takes the whole window, over the list and the page: it fades in over them and out again, and they stay as they
 * were under it. What is opened from it comes beside the list: it gives way to that, kept as it is to come back to.
 */
export function Over({
  front,
  ground,
  onIn,
  children,
}: {
  /** Nothing was opened over it. */
  front: boolean;
  /** What the stack draws behind it. */
  ground: StyleProp<ViewStyle>;
  /** It is there, as the stack tells of a screen that has come in. */
  onIn: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const seen = useSharedValue(reduced ? 1 : 0);
  const comes = useLatest(onIn);
  useEffect(() => {
    // A field of the page goes on in the window under it, and would keep the keyboard up over it.
    if (front) Keyboard.dismiss();
    const to = front ? 1 : 0;
    const there = (done: boolean | undefined) => {
      "worklet";
      if (done && to === 1) scheduleOnRN(comes);
    };
    seen.set(withTiming(to, reduced ? { duration: 0 } : FADES, there));
  }, [front, reduced, seen, comes]);
  const fades = useAnimatedStyle(() => ({ opacity: seen.get() }));
  return (
    <Animated.View
      collapsable={false}
      exiting={reduced ? undefined : FADE_OUT}
      style={StyleSheet.absoluteFill}
      pointerEvents={front ? "auto" : "none"}
      accessibilityViewIsModal={front}
      onAccessibilityEscape={() => goBack()}
      {...hiddenToReaders(!front)}
      {...IN_PAGE}
    >
      <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, ground, fades]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}
