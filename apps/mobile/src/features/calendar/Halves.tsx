import { createContext, type ReactNode, useContext, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { LivePause } from "@/agent/live";
import { motion, useReducedMotion } from "@/ui";

const Shown = createContext<SharedValue<number> | null>(null);
/** How much of a half's own shows on its first frame back. */
const FROM = 0.4;

/**
 * One of two halves of a place that share its bar (`BarTabs`). The one that isn't shown keeps all it had, off the screen
 * and out of reach, so it is there again at once. What both of them have at the same place (the sky, the glass) goes on
 * as if it were one; what is a half's own comes in with it (`Comes`).
 */
export function Half({ aside, children }: { aside: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const shown = useSharedValue(1);
  useEffect(() => {
    if (!aside) shown.set(withTiming(1, { duration: motion.base, easing: motion.easeOut }));
    else if (!reduced) shown.set(FROM);
  }, [aside, reduced, shown]);
  return (
    <View
      collapsable={false}
      pointerEvents={aside ? "none" : "box-none"}
      accessibilityElementsHidden={aside}
      importantForAccessibility={aside ? "no-hide-descendants" : "auto"}
      style={[styles.half, aside ? styles.aside : null]}
    >
      <Shown.Provider value={shown}>
        <LivePause paused={aside}>{children}</LivePause>
      </Shown.Provider>
    </View>
  );
}

/** What is a half's own. `fills`: all of its box, and not the place it takes in it. */
export function Comes({ fills = false, children }: { fills?: boolean; children: ReactNode }) {
  const shown = useContext(Shown);
  const look = useAnimatedStyle(() => ({ opacity: shown ? shown.get() : 1 }));
  return (
    <Animated.View collapsable={false} pointerEvents="box-none" style={[fills ? StyleSheet.absoluteFill : null, look]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  half: { ...StyleSheet.absoluteFill },
  // As wide as it was, so nothing in it is laid out again. Not `display: "none"`: the iPhone takes those views away.
  aside: { transform: [{ translateX: 10_000 }] },
});
