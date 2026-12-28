import { useEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { motion, useTheme } from "./theme";

/** A switch's flip: short, ease-out, no overshoot. */
const SWITCH = { duration: 160, easing: motion.easeOut };

/** The track 52×30, its knob 3 inside it and wider than tall, as the system's is since iOS 26. */
const TRACK = { width: 52, height: 30, inset: 3 } as const;
const KNOB = { width: 30, height: TRACK.height - 2 * TRACK.inset } as const;
const TRAVEL = TRACK.width - 2 * TRACK.inset - KNOB.width;

/** A switch's height, for a row that stands it on its label's line. */
export const SWITCH_H = TRACK.height;

/**
 * Our switch (never the native one), the same on both systems (ADR 0339): a white capsule on the soft track while off,
 * on the ink while on. Only the track and the knob: the row that holds it (`GroupedRow`, a sheet's action) brings the
 * press, the label, `accessibilityRole="switch"` and the checked state.
 */
export function ToggleSwitch({ value }: { value: boolean }) {
  const { colors, reducedMotion } = useTheme();
  const k = useSharedValue(value ? 1 : 0);
  // A short ease-out: a switch flipped all day never wobbles past its stop.
  useEffect(() => {
    k.value = reducedMotion ? (value ? 1 : 0) : withTiming(value ? 1 : 0, SWITCH);
  }, [value, reducedMotion, k]);
  // The track fills and the knob turns with the knob's own travel, never a step ahead of it.
  const { ink, tonal, bg } = colors;
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: TRAVEL * k.value }],
    backgroundColor: interpolateColor(k.value, [0, 1], ["#ffffff", bg]),
  }));
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(k.value, [0, 1], [tonal, ink]) }));
  return (
    <Animated.View style={[styles.track, track]}>
      <Animated.View style={[styles.knob, knob]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  track: { width: TRACK.width, height: TRACK.height, borderRadius: TRACK.height / 2 },
  knob: {
    position: "absolute",
    top: TRACK.inset,
    left: TRACK.inset,
    width: KNOB.width,
    height: KNOB.height,
    borderRadius: KNOB.height / 2,
    boxShadow: "0px 1px 4px 0px rgba(0, 0, 0, 0.18)",
  },
});
