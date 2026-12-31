import { Platform, StyleSheet, View } from "react-native";
import { Icon } from "./Icon";
import { SPACE } from "./rhythm";
import { useTheme } from "./theme";

const ANDROID = Platform.OS === "android";

/**
 * The marks at a row's end, in points, the same three on both systems (ADR 0339): a chevron, a menu's up-down mark and
 * the chosen check. Google's glyphs a size up, as they fill less of their box.
 */
export const ROW_MARK = ANDROID
  ? ({ disclosure: 20, menu: 18, check: 22 } as const)
  : ({ disclosure: 17, menu: 16, check: 20 } as const);

/**
 * › at a row's end: it opens a screen. Semibold, in the marks' quiet gray. `tight` at the end of a pill as wide as its
 * words: the chevron is a third of its box, and the air at its sides read as a wider step there.
 */
export function Disclosure({ color, tight = false }: { color?: string; tight?: boolean }) {
  const { colors } = useTheme();
  const mark = <Icon name="right" size={ROW_MARK.disclosure} weight="semibold" color={color ?? colors.label3} />;
  return tight ? <View style={{ marginHorizontal: -SPACE[1] }}>{mark}</View> : mark;
}

/** ⇅ after a row's value: the value changes in the row, through a menu (the system's pop-up button mark). */
export function MenuMark() {
  const { colors } = useTheme();
  return <Icon name="updown" size={ROW_MARK.menu} weight="semibold" color={colors.label3} />;
}

/** ✓ at a row's end: the chosen option. */
export function CheckMark({ color }: { color?: string }) {
  const { colors } = useTheme();
  return <Icon name="check" size={ROW_MARK.check} weight="semibold" color={color ?? colors.ink} />;
}

/** – at a row's end, in the check's place: some of what the row stands for are chosen, not all. */
export function SomeMark({ color }: { color?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.some}>
      <View style={[styles.dash, { backgroundColor: color ?? colors.ink }]} />
    </View>
  );
}

/** A checkbox's box: 18 across, a line of 2, its corner 2, filled with its check when on. */
const CHECKBOX = { size: 18, line: 2, corner: 2, glyph: 14 } as const;

/**
 * A line of words with a yes or a no, its box at the start ("Save to the Vault" under a secret's fields): on, filled in
 * the ink with the page's color for the check, or a dash for some of several; off, an outline in the secondary ink.
 */
export function CheckboxMark({ on }: { on: boolean | "mixed" }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.box,
        on ? { backgroundColor: colors.ink, borderColor: colors.ink } : { borderColor: colors.muted },
      ]}
    >
      {on === "mixed" ? (
        <SomeMark color={colors.bg} />
      ) : on ? (
        <Icon name="check" size={CHECKBOX.glyph} weight="bold" color={colors.bg} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  some: { width: ROW_MARK.check, alignItems: "center" },
  dash: { width: 10, height: 2, borderRadius: 1 },
  box: {
    width: CHECKBOX.size,
    height: CHECKBOX.size,
    borderRadius: CHECKBOX.corner,
    borderWidth: CHECKBOX.line,
    alignItems: "center",
    justifyContent: "center",
  },
});
