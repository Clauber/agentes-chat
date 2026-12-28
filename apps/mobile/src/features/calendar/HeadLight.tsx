import { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { LIGHT_CELLS } from "@/sky/clear-sky";
import { SkyLightPicture } from "@/sky/PixelSky";
import { smooth } from "@/sky/pixel-sky";
import { motion, useReducedMotion } from "@/ui";
import { LIGHT_CELL, lightUnder, lightWay } from "./head-shape";

const WIDE = LIGHT_CELLS.columns * LIGHT_CELL;
/** Another day: how long the sun takes to go down and come up again on the way there. */
const DAY_GOES_BY = 900;
/** The part of its way, at each end, over which it comes and goes. */
const COMES = 0.12;

/**
 * The sun by day and the moon by night over the head's line, each where the hour puts it: up at the left, over, and down
 * at the right, between the title's end (`from`) and what stands at the line's own (`to`). On the way to another day it
 * goes round once.
 */
export const HeadLight = memo(function HeadLight({
  bar,
  hour: now,
  day,
  from,
  to,
}: {
  bar: number;
  /** The hour it is, with its minutes as a part of it. */
  hour: number;
  /** The day shown, as a number that grows with them. */
  day: number;
  from: SharedValue<number>;
  to: SharedValue<number>;
}) {
  const reduced = useReducedMotion();
  const hour = useSharedValue(now);
  const shown = useSharedValue(day);
  useEffect(() => {
    const way = Math.sign(day - shown.get());
    shown.set(day);
    if (way === 0 || reduced) {
      hour.set(now);
      return;
    }
    hour.set(now);
    hour.set(
      withTiming(now + 24 * way, { duration: DAY_GOES_BY, easing: motion.easeInOut }, (ends) => {
        "worklet";
        if (ends) hour.set(now);
      }),
    );
  }, [now, day, reduced, hour, shown]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Light name="sun" rises={6} bar={bar} hour={hour} from={from} to={to} />
      <Light name="moon" rises={18} bar={bar} hour={hour} from={from} to={to} />
    </View>
  );
});

function Light({
  name,
  rises,
  bar,
  hour,
  from,
  to,
}: {
  name: "sun" | "moon";
  rises: number;
  bar: number;
  hour: SharedValue<number>;
  from: SharedValue<number>;
  to: SharedValue<number>;
}) {
  const way = useDerivedValue(() => lightWay(hour.get(), rises));
  const look = useAnimatedStyle(() => {
    const at = way.get();
    const room = to.get() - from.get() - WIDE;
    return {
      // Not there with no sky between the two for it, nor before they are measured.
      opacity: room < 0 ? 0 : smooth(0, COMES, Math.min(at, 1 - at)),
      transform: [{ translateX: from.get() + room * Math.min(1, at) }, { translateY: bar + lightUnder(at) }],
    };
  });
  return (
    <Animated.View style={[styles.light, look]}>
      <SkyLightPicture name={name} cell={LIGHT_CELL} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({ light: { position: "absolute", top: 0, left: 0 } });
