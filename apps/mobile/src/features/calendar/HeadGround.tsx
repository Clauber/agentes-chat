import { LinearGradient } from "expo-linear-gradient";
import { memo, type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { type AnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlaceSky } from "@/sky/PlaceSky";
import { Text, useTheme } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { withAlpha } from "@/ui/palette";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { FOOT_FADE, type HeadShape, MONTH_ROWS, WEEK_ROW } from "./head-shape";

/** How far the sky goes under the bar, and over how much of that it melts into the page. */
const SKY_UNDER = 104;
const SKY_MELTS = 90;
/** Over how much of its foot it is lost in the page's color, where the head ends before it does. */
const SKY_LOST = 32;
/** How much of the page's color waits over the screen, for a head whose foot comes down (`moves`). */
const OVER = MONTH_ROWS * WEEK_ROW;

/**
 * What a head that stays stands on, over what scrolls under it: the workspace's sky behind the bar, melting into the
 * page's own color, which goes on to `foot` and takes no more than a few points to let what is under it be read. A
 * finger on it reaches nothing under it.
 */
export const HeadGround = memo(function HeadGround({
  bar,
  foot,
  moves,
}: {
  bar: number;
  foot: number;
  /** Brings the foot down, by up to a whole month. */
  moves?: AnimatedStyle<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { left, right } = useSafeAreaInsets();
  const y = useSharedValue(0);
  const head = useSharedValue(SKY_UNDER);
  // Drawn over what scrolls under the head, so none of it stands on what is read under the head's foot.
  const sky = Math.min(foot, bar + SKY_UNDER);
  return (
    <>
      <Animated.View
        collapsable={false}
        style={[styles.ground, { top: -OVER, height: OVER + foot + FOOT_FADE }, moves]}
        pointerEvents="box-none"
      >
        <View style={[styles.solid, { backgroundColor: colors.bg }]} />
        <LinearGradient
          pointerEvents="none"
          colors={[colors.bg, withAlpha(colors.bg, 0)]}
          style={{ height: FOOT_FADE }}
        />
      </Animated.View>
      {/* Under what the system keeps at the window's side too, which the page is laid out clear of. */}
      <View pointerEvents="none" style={[styles.ground, styles.sky, { height: sky, left: -left, right: -right }]}>
        {/* As tall as it always is, and cut: the same sky stands behind both halves' heads. */}
        <View style={{ height: bar + SKY_UNDER }}>
          <PlaceSky at={{ y, bar, head }} head={SKY_UNDER} melt={SKY_MELTS} />
        </View>
        {foot < bar + SKY_UNDER ? (
          <LinearGradient
            pointerEvents="none"
            colors={[withAlpha(colors.bg, 0), colors.bg]}
            style={[styles.ground, { bottom: 0, height: SKY_LOST }]}
          />
        ) : null}
      </View>
    </>
  );
});

/** A still head's own line: what the page shows, large, and what stands at the line's end. */
export function HeadLine({ shape, side, children }: { shape: HeadShape; side: number; children: ReactNode }) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.line, { top: shape.title, height: shape.titleLine, paddingHorizontal: PAGE_X + side }]}
    >
      {children}
    </View>
  );
}

/** Its words. */
export function HeadTitle({ children }: { children: string }) {
  return (
    <Text variant="display2" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.title}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  ground: { position: "absolute", left: 0, right: 0 },
  sky: { top: 0, overflow: "hidden" },
  solid: { flex: 1 },
  line: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center" },
  title: { flexShrink: 1, letterSpacing: -0.8 },
});
