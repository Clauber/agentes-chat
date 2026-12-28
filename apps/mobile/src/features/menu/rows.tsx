import type { ReactNode } from "react";
import { type AccessibilityState, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { Keyframe, type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { CHROME_MAX_SCALE, FADE_IN, Icon, type IconName, RowPressable, Text, useFontScale, useTheme } from "@/ui";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { motion } from "@/ui/theme";
import { listTextLayout, weights } from "@/ui/type-scale";
import { progress, rowShift, rowShows } from "./logic";

/** The menu's side: what its rows' own corners stand in from the panel's edge. */
export const PANEL_X = SPACE[3];
/**
 * What leads a row stands in one column, so every word starts on one line: a workspace's mark (its logo, your photo or
 * the agent mark) fills it, a place's icon stands in its middle.
 */
export const LEAD = 34;
/** A place's icon in that column. */
const ICON = 23;
/** The check on the workspace you are in. */
export const END_ICON = 20;

/** A workspace's row, 8 over and under its mark, and a place's. */
export const ROWS = {
  workspace: { minHeight: LEAD + 2 * SPACE[2], radius: 17 },
  place: { minHeight: Math.max(46, TOUCH), radius: 16 },
} as const;

/** A mark that takes a row's end pops into place: its caller says when, never as the menu is first drawn. */
export const POP_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.4 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: motion.easeOut },
}).duration(motion.morph);

/** What moves with the home's way: `x`, where it stands, and `width`, how far it goes. */
export interface Way {
  x: SharedValue<number>;
  width: number;
}

/** A piece of the menu that comes in behind the home as it goes, each a little after the one above (`lag`). */
export function Lagged({
  x,
  width,
  lag,
  style,
  children,
}: Way & { lag: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const at = useAnimatedStyle(() => {
    const p = progress(x.get(), width);
    return { opacity: rowShows(p), transform: [{ translateX: rowShift(p, lag) }] };
  });
  return <Animated.View style={[style, at]}>{children}</Animated.View>;
}

/** One row of the menu: what leads it, its word (with a quiet line under it), what ends it. */
export function MenuRow({
  look,
  lead,
  label,
  note,
  strong = false,
  faint = false,
  end,
  onPress,
  accessibilityState,
}: {
  look: keyof typeof ROWS;
  lead: ReactNode;
  label: string;
  note?: string | null;
  strong?: boolean;
  /** Its server didn't answer this time: still there, and still opens. */
  faint?: boolean;
  end?: ReactNode;
  onPress: () => void;
  accessibilityState?: AccessibilityState;
}) {
  const { minHeight, radius } = ROWS[look];
  // A long name takes a second line, and at the largest text sizes the lines it needs, as a settings row's.
  const { labelLines, subLines } = listTextLayout(useFontScale(), 2, 2);
  return (
    <RowPressable
      onPress={onPress}
      radius={radius}
      accessibilityRole="button"
      {...(accessibilityState ? { accessibilityState } : {})}
      style={[styles.row, { minHeight }]}
    >
      <View style={[styles.lead, faint ? styles.faint : null]}>{lead}</View>
      <View style={[styles.words, faint ? styles.faint : null]}>
        <Text variant={strong ? "title" : "body"} numberOfLines={labelLines} style={strong ? null : styles.medium}>
          {label}
        </Text>
        {note ? (
          <Text variant="footnote" numberOfLines={subLines}>
            {note}
          </Text>
        ) : null}
      </View>
      {end}
    </RowPressable>
  );
}

/** A place's icon, in the ink of the word beside it. */
export function PlaceIcon({ name }: { name: IconName }) {
  const { colors } = useTheme();
  return <Icon name={name} size={ICON} color={colors.ink} />;
}

/** The one thing a place says of itself now, in quiet words at its row's end ("3 for today"). */
export function EndWords({ children }: { children: string }) {
  const { reducedMotion } = useTheme();
  return (
    <Animated.View {...(reducedMotion ? {} : { entering: FADE_IN })} style={styles.end}>
      <Text variant="footnote" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
        {children}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingLeft: SPACE[2],
    paddingRight: SPACE[4],
    paddingVertical: SPACE[1],
  },
  lead: { width: LEAD, alignItems: "center" },
  words: { flex: 1 },
  medium: { fontWeight: weights.medium },
  faint: { opacity: 0.5 },
  end: { flexShrink: 0 },
});
