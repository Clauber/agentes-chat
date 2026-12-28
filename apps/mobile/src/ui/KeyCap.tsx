import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "./Icon";
import { PressScale } from "./PressScale";
import { Text } from "./Text";
import { useTheme } from "./theme";

/** A cap is 34 tall and its row's gap is 6: the target reaches 44 without covering its neighbours. */
const SLOP = { top: 5, bottom: 5, left: 3, right: 3 };

/** A key the phone's keyboard lacks (Esc, Tab, Paste), in the row over an agent's page, screen or terminal. */
export function KeyCap({
  label,
  words,
  icon,
  onPress,
  disabled = false,
  expanded,
}: {
  /** What a screen reader says. */
  label: string;
  /** What the cap shows, beside or in place of its icon. */
  words?: string;
  icon?: IconName;
  onPress: () => void;
  disabled?: boolean;
  /** A key that opens something (the keyboard). */
  expanded?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.92}
      fill={false}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      hitSlop={SLOP}
      style={[styles.cap, { backgroundColor: colors.sunken }, disabled && styles.off]}
    >
      <View style={styles.in}>
        {icon ? <Icon name={icon} size={words ? 14 : 16} color={colors.ink2} /> : null}
        {words ? (
          <Text variant="footnote" tone="ink2" style={styles.words}>
            {words}
          </Text>
        ) : null}
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  cap: { borderRadius: 10 },
  in: {
    minWidth: 44,
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    padding: 8,
  },
  off: { opacity: 0.4 },
  words: { fontWeight: "500", fontVariant: ["tabular-nums"] },
});
