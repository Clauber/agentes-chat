import { LinearGradient } from "expo-linear-gradient";
import { memo, useMemo } from "react";
import { type StyleProp, StyleSheet, type ViewStyle } from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";
import { BAR_FADE, barFade, barFadeStops } from "./bar-fade";
import { useScrollFade } from "./cover";
import { withAlpha } from "./palette";

/**
 * What a floating bar this tall (`bar`) stands on, over the list that scrolls under it: the page's color (`barFade`). No
 * blur: the system's material is a lighter gray than a black page, and showed as a band where the color over it went
 * thin. `ownGround`: the bar has its own (Android's, opaque), so only the way out under it is drawn, `reach` long.
 */
export const BarFade = memo(function BarFade({
  color,
  bar,
  reach = BAR_FADE,
  ownGround = false,
  style,
}: {
  color: string;
  bar: number;
  reach?: number;
  ownGround?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { band, hold } = barFade(ownGround ? 0 : bar, reach);
  const { alphas, locations } = useMemo(() => barFadeStops(hold), [hold]);
  const colors = useMemo(() => alphas.map((alpha) => withAlpha(color, alpha)), [alphas, color]);
  return (
    <LinearGradient
      pointerEvents="none"
      colors={colors as [string, string, ...string[]]}
      locations={locations as [number, number, ...number[]]}
      style={[styles.ground, { top: ownGround ? bar : 0, height: band }, style]}
    />
  );
});

/** The scroll over which that ground comes in: whole before what stands first reaches the bar. */
const GROUND_IN = 16;

/**
 * iOS: what a bar over a title drawn in the page stands on once the page goes under it (`y` from its rest), as a
 * conversation's does (`BarFade`). The system's own ended in a hairline that cut the rows where the bar has a title of
 * the system's, was a gray box on a black page, and with none let the words through under the page's own small title.
 * `from`: how far the page goes before that, over a cover.
 */
export function BarGround({
  y,
  bar,
  color,
  from = 0,
}: {
  y: SharedValue<number>;
  bar: number;
  color: string;
  from?: number;
}) {
  const seen = useScrollFade(y, from, from + GROUND_IN, true);
  return (
    <Animated.View pointerEvents="none" style={[styles.ground, { top: 0, height: bar + BAR_FADE }, seen]}>
      <BarFade color={color} bar={bar} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ground: { position: "absolute", left: 0, right: 0 },
});
