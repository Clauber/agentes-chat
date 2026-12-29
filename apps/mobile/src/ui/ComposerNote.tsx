import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { FADE_IN } from "./entrances";
import { FIELD_COLUMNS } from "./field-columns";
import { Icon } from "./Icon";
import type { IconName } from "./icons.data";
import { PressScale } from "./PressScale";
import { SPACE } from "./rhythm";
import { Text, textLineOf } from "./Text";
import { useFontScale } from "./text-scale";
import { useTheme } from "./theme";

/** What leads a note: an icon, or a face as tall as a menu's. */
const MARK = 18;
export const NOTE_FACE = 24;

/** A row of the message field that can be let go of: its ×, over the send button. */
export function FieldDrop({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.9}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={FIELD_COLUMNS.inset}
      style={styles.drop}
    >
      <View style={styles.center}>
        <Icon name="x" size={18} color={colors.muted} />
      </View>
    </PressScale>
  );
}

/**
 * Something to know about the message being written, before it goes: a row of the field's own glass (`Composer`'s
 * `notes`), never a plate over it. Its mark stands over the "+", its words start where the message's do and its × is
 * over the send button. What can be done about it (`RowAction`s) is under the words.
 */
export function ComposerNote({
  icon,
  face,
  wrong = false,
  acts,
  drop,
  children,
}: {
  icon?: IconName;
  /** In place of the icon: whom it is about, `NOTE_FACE` tall. */
  face?: ReactNode;
  /** The message can't go as it is. */
  wrong?: boolean;
  acts?: ReactNode;
  drop?: { label: string; onPress: () => void; disabled?: boolean };
  children: string;
}) {
  const { colors, reducedMotion } = useTheme();
  const line = textLineOf("small", useFontScale()).height;
  // The first line's middle is its mark's and its ×'s.
  const band = Math.max(FIELD_COLUMNS.button, line);
  const pad = (band - line) / 2;
  return (
    <Animated.View
      entering={reducedMotion ? undefined : FADE_IN}
      // Each box round what is pressed takes its slop too, as the field's own buttons' boxes do (Android).
      hitSlop={FIELD_COLUMNS.inset}
      accessibilityLiveRegion="polite"
      {...(wrong ? { accessibilityRole: "alert" as const } : {})}
      style={styles.note}
    >
      <View style={[styles.mark, { height: band }]}>
        {face ?? (icon ? <Icon name={icon} size={MARK} color={wrong ? colors.danger : colors.muted} /> : null)}
      </View>
      <View hitSlop={FIELD_COLUMNS.inset} style={[styles.words, { paddingTop: pad, paddingBottom: acts ? 0 : pad }]}>
        <Text variant="small" tone={wrong ? "danger" : "muted"}>
          {children}
        </Text>
        {acts ? (
          <View hitSlop={FIELD_COLUMNS.inset} style={styles.acts}>
            {acts}
          </View>
        ) : null}
      </View>
      {drop ? <FieldDrop {...drop} /> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: "row", alignItems: "flex-start", gap: FIELD_COLUMNS.gap },
  mark: { width: FIELD_COLUMNS.button, alignItems: "center", justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  // A `RowAction`'s word stands 4 inside its press: the first one's starts where the words over it do.
  acts: { flexDirection: "row", flexWrap: "wrap", columnGap: SPACE[3], marginLeft: -SPACE[1] },
  drop: { width: FIELD_COLUMNS.button, height: FIELD_COLUMNS.button, borderRadius: FIELD_COLUMNS.button / 2 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
