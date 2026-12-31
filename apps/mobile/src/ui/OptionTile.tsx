import type { ReactNode } from "react";
import { Platform, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { haptics } from "./haptics";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";
import { SOFT_RADIUS } from "./radius";
import { rippleOf } from "./ripple";
import { useTheme } from "./theme";

const ANDROID = Platform.OS === "android";

/**
 * A choice as a tile (the web's `OptionCard`): a soft card (`SOFT_RADIUS`); chosen, an ink ring around it and the ink
 * check in its corner, its fill as it was, so nothing in it moves or changes tone. A new choice ticks as the system's
 * pickers do (`haptics.selection`); the one already chosen gives nothing. On Android Material's ripple over it in place
 * of the scale, and no tick (Material's cards play none).
 */
export function OptionTile({
  pressed,
  onPress,
  children,
  label,
  style,
}: {
  pressed: boolean;
  onPress: () => void;
  children: ReactNode;
  /** What a screen reader says (the tile's words). */
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (!pressed && !ANDROID) haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: pressed }}
      accessibilityLabel={label}
      // Over the content, so the tile's own clip keeps it in its corners.
      android_ripple={rippleOf(colors.ripple, { foreground: true })}
      style={({ pressed: down }) => [
        styles.tile,
        { backgroundColor: colors.raised },
        !ANDROID && down && !pressed ? styles.down : null,
        style,
      ]}
    >
      {children}
      {pressed ? <View pointerEvents="none" style={[styles.ring, { borderColor: colors.ink }]} /> : null}
      {pressed ? (
        <View style={[styles.check, { backgroundColor: colors.ink }]}>
          <Icon name="check" size={12} color={colors.bg} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: SOFT_RADIUS, borderCurve: "continuous", padding: 12, overflow: "hidden" },
  ring: { ...StyleSheet.absoluteFill, borderRadius: SOFT_RADIUS, borderCurve: "continuous", borderWidth: 2 },
  down: { transform: [{ scale: 0.98 }] },
  check: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
});
