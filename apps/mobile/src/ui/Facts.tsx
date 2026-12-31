import { Children, isValidElement, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { MOVES_WITH } from "./entrances";
import { ROW_ICON } from "./Grouped";
import type { IconName } from "./Icon";
import { LineIcon } from "./LineIcon";
import { Pressable } from "./Pressable";
import { Disclosure, ROW_MARK } from "./RowMarks";
import { SPACE, TOUCH } from "./rhythm";
import { Text } from "./Text";
import { useTheme } from "./theme";

const GAP = SPACE[3];

/**
 * What there is to know before deciding, one line each (ADR 0339): a tray's facts lie straight on it, a step lower and
 * quieter than the rows of a list to choose from, their hairlines starting where their words do. Only `Fact`s inside,
 * and what isn't there leaves no line. As something over them opens in place, they go down with it.
 */
export function Facts({ children }: { children?: ReactNode }) {
  const { colors, reducedMotion } = useTheme();
  const lines = Children.toArray(children).filter(isValidElement);
  if (lines.length === 0) return null;
  return (
    <Animated.View layout={reducedMotion ? undefined : MOVES_WITH}>
      {lines.map((line, i) => (
        <View key={line.key}>
          {i > 0 ? <View style={[styles.hairline, { backgroundColor: colors.separator }]} /> : null}
          {line}
        </View>
      ))}
    </Animated.View>
  );
}

export interface FactProps {
  /** What kind of fact it is, before its words. */
  icon?: IconName;
  /** In the icon's place, a service's own mark (`FACT_MARK` points). */
  mark?: ReactNode;
  /** With a `value`, what it is a value of, in the quiet ink. Alone, the fact itself, in ink. */
  label: string;
  /** At the line's end, or under the label when the two don't fit one line. */
  value?: string | undefined;
  /** A quieter text under them (the message it answers), cut at `subLines`. */
  sub?: string | undefined;
  subLines?: number;
  /** Opens what it speaks of: its label in ink and a chevron at the end. */
  onPress?: (() => void) | undefined;
}

/** A service's mark on a fact's line, as wide as the line icons over and under it. */
export const FACT_MARK = ROW_ICON;

export function Fact({ icon, mark, label, value, sub, subLines = 3, onPress }: FactProps) {
  const named = value !== undefined && !onPress;
  const line = (
    <>
      {mark ? (
        <LineIcon variant="subhead" size={FACT_MARK}>
          {mark}
        </LineIcon>
      ) : icon ? (
        <LineIcon variant="subhead" name={icon} size={ROW_ICON} />
      ) : null}
      <View style={styles.words}>
        <View style={styles.pair}>
          <Text variant="subhead" tone={named ? "muted" : "ink"} style={styles.shrink}>
            {label}
          </Text>
          {value ? (
            <Text variant="subhead" tone={named ? "ink" : "muted"} style={[styles.shrink, named ? styles.value : null]}>
              {value}
            </Text>
          ) : null}
        </View>
        {sub ? (
          <Text variant="subhead" tone="muted" numberOfLines={subLines}>
            {sub}
          </Text>
        ) : null}
      </View>
      {onPress ? (
        <LineIcon variant="subhead" size={ROW_MARK.disclosure}>
          <Disclosure />
        </LineIcon>
      ) : null}
    </>
  );
  if (!onPress)
    return (
      <View accessible style={styles.line}>
        {line}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
    >
      {line}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: GAP,
    minHeight: TOUCH,
    paddingVertical: SPACE[3],
  },
  words: { flex: 1, minWidth: 0, gap: SPACE[1] },
  // At its two ends while both fit one line, else the value starts a line of its own under the label.
  pair: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: GAP },
  shrink: { flexShrink: 1 },
  value: { fontWeight: "500" },
  hairline: { height: StyleSheet.hairlineWidth, marginLeft: ROW_ICON + GAP },
  pressed: { opacity: 0.6 },
});
