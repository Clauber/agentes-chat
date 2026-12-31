import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { ACT_LINE } from "./ActLine";
import { Count } from "./Count";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";
import { useRowSize } from "./RoomyPage";
import { SPACE } from "./rhythm";
import { rippleOf } from "./ripple";
import { Text, textLineOf } from "./Text";
import { useFontScale } from "./text-scale";
import { useTheme } from "./theme";
import { CHROME_MAX_SCALE, weights } from "./type-scale";

const ANDROID = Platform.OS === "android";

/**
 * Android's action: Material 3's text button (TextButtonTokens, ButtonDefaults.TextButtonContentPadding): 40 tall
 * around its words' 20 line, the words 12 in from its round ends, its target grown to a finger's 48 above and below.
 */
const TEXT_BUTTON = { height: 40, line: 20, padX: 12, slop: 4 } as const;

/** A mark before the title, and how far its words stand from it. */
const MARK = 14;
const FROM_MARK = SPACE[2];

export interface SectionHeaderProps {
  title: string;
  count?: number;
  /** A small mark of what the section holds (a task's state), 14 wide, before its title. */
  mark?: ReactNode;
  /**
   * A way on at the header's right ("Gerenciador de tarefas ›"), as Meu Início's "Ver todos ›". `chevron: false`
   * for an act done in place (the recent searches' "Clear"): it goes nowhere, so it has no chevron. `said`: it names
   * the section to a screen reader too, on a page that has several with the same words.
   */
  action?: { label: string; onPress: () => void; chevron?: boolean; expanded?: boolean; said?: boolean } | null;
}

/**
 * The header over a full-width list, as Conversas' sections: 15 semibold ink, the count after it (medium, faint), and a
 * way on at its right (medium, faint, with its chevron), under the title from its start once the title takes more
 * than its line (`ACT_LINE`). On Android Material's title small (14/20 medium), the count its size, and the way on a
 * text button in the brand's ink with no chevron. At its page's own sides (`RoomyPage`).
 */
export function SectionHeader({ title, count, mark, action }: SectionHeaderProps) {
  const { colors } = useTheme();
  const size = useRowSize();
  const scale = useFontScale();
  const stacked = scale > CHROME_MAX_SCALE && Boolean(action);
  // Several sections can have the same "See more" action. Name the section and announce its state too.
  const disclosure =
    action?.expanded === undefined
      ? { accessibilityLabel: action?.said ? `${title}, ${action.label}` : action?.label }
      : { accessibilityLabel: `${title}, ${action.label}`, accessibilityState: { expanded: action.expanded } };
  return (
    <View
      style={[
        ACT_LINE.row,
        styles.h,
        { paddingHorizontal: size.side },
        ANDROID ? m3.h : null,
        stacked && styles.stacked,
      ]}
    >
      {/* On the title's first line whatever its words take, out of the line they share with the way on. */}
      {mark ? (
        <View style={[styles.mark, { left: size.side, height: textLineOf("small", scale).height }]}>{mark}</View>
      ) : null}
      <Text
        variant="small"
        tone="ink"
        accessibilityRole="header"
        style={[
          ACT_LINE.text,
          styles.title,
          ANDROID ? m3.title : null,
          stacked && styles.full,
          mark ? styles.marked : null,
        ]}
      >
        {title}
        {/* In the title's words, so a wrapped title keeps it on its last line; an en space, the row's 8. */}
        {count !== undefined ? (
          <>
            {"\u2002"}
            <Count value={count} size={ANDROID ? 14 : 15} weight={weights.medium} color={colors.faint} />
          </>
        ) : null}
      </Text>
      {action ? (
        ANDROID ? (
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            {...disclosure}
            android_ripple={rippleOf(colors.ripple)}
            hitSlop={{ top: TEXT_BUTTON.slop, bottom: TEXT_BUTTON.slop }}
            style={m3.action}
          >
            <Text variant="small" tone="ink" style={m3.actionText}>
              {action.label}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            {...disclosure}
            hitSlop={12}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <Text variant="small" tone="faint" style={styles.actionText}>
              {action.label}
            </Text>
            {action.chevron === false ? null : <Icon name="right" size={15} color={colors.faint} />}
          </Pressable>
        )
      ) : null}
    </View>
  );
}

/** Over the title: the last row of the section before it is as far from it again. */
const OVER = SPACE[6];

const styles = StyleSheet.create({
  // The way on sits on the title's baseline. At its rows' sides, 24 above and 8 below: the lists' rhythm in eights.
  h: {
    alignItems: "baseline",
    columnGap: 16,
    rowGap: 8,
    paddingTop: OVER,
    paddingBottom: 8,
  },
  mark: { position: "absolute", top: OVER, width: MARK, alignItems: "center", justifyContent: "center" },
  marked: { paddingStart: MARK + FROM_MARK },
  title: { fontWeight: "600" },
  stacked: { flexDirection: "column", flexWrap: "nowrap", alignItems: "flex-start" },
  full: { alignSelf: "stretch", flexGrow: 0, flexShrink: 0 },
  action: { flexDirection: "row", alignItems: "baseline", gap: 2, maxWidth: "100%" },
  actionText: { fontWeight: weights.medium, flexShrink: 1 },
  pressed: { opacity: 0.6 },
});

/** Android's look over `styles`. */
const m3 = StyleSheet.create({
  // The text button is taller than the title's line: both on the line's middle, the button reaching into the header's
  // room above and below, so the header keeps its height.
  h: { alignItems: "center" },
  // Material's title small: 14/20 medium.
  title: { fontWeight: weights.medium },
  // Its words where the header's edge is (pulled out by its own 12), at the title's right or under its start once the
  // title takes the whole line; its ripple kept to its round shape.
  action: {
    minHeight: TEXT_BUTTON.height,
    paddingHorizontal: TEXT_BUTTON.padX,
    marginHorizontal: -TEXT_BUTTON.padX,
    marginVertical: -(TEXT_BUTTON.height - TEXT_BUTTON.line) / 2,
    borderRadius: TEXT_BUTTON.height / 2,
    overflow: "hidden",
    justifyContent: "center",
  },
  // Material's label large: 14/20 medium.
  actionText: { fontWeight: weights.medium },
});
