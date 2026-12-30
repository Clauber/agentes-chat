import type { ReactNode } from "react";
import { Platform, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { Icon } from "./Icon";
import { PressScale } from "./PressScale";
import { useTheme } from "./theme";

const ANDROID = Platform.OS === "android";

/** A tile's corner (and on Android its press's, the ripple kept inside it). */
const CORNER = 12;

/**
 * One choice of a picture picker (the web's `PictureTile`): the picture fills it, and the one chosen has a ring with a
 * gap around it, and a check with `tick`. It has no haptic of its own: the pick's selection tick is its screen's.
 */
export function PictureTile({
  on,
  label,
  width,
  height,
  tick = false,
  onPress,
  style,
  children,
}: {
  on: boolean;
  label: string;
  width: number;
  height: number;
  tick?: boolean;
  onPress: () => void;
  /** The picture's own ground, and where it stands when it doesn't fill the tile. */
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const chosen = on ? (
    <>
      <View pointerEvents="none" style={[styles.ring, { borderColor: colors.ink }]} />
      {tick ? (
        <View pointerEvents="none" style={[styles.tick, { backgroundColor: colors.ink, borderColor: colors.grouped }]}>
          <Icon name="check" size={13} color={colors.raised} />
        </View>
      ) : null}
    </>
  ) : null;
  const press = (
    // The press scales on iOS, the chosen ring and check with it. On Android its ripple keeps to the tile's corners,
    // which clip what the press holds: the ring, outside the tile, and the check stand over it instead.
    <PressScale
      haptic={false}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={ANDROID ? { width, height, borderRadius: CORNER } : { width, height }}
    >
      <View style={[styles.tile, { width, height }, style]}>
        {children}
        <View pointerEvents="none" style={[styles.edge, { borderColor: colors.line2 }]} />
      </View>
      {ANDROID ? null : chosen}
    </PressScale>
  );
  if (!ANDROID) return press;
  return (
    <View style={{ width, height }}>
      {press}
      {chosen}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: CORNER, overflow: "hidden" },
  edge: { ...StyleSheet.absoluteFill, borderRadius: CORNER, borderWidth: StyleSheet.hairlineWidth },
  // A 2-point ring of ink, 2 points off the tile's edge (the page shows through the gap).
  ring: { position: "absolute", top: -4, left: -4, right: -4, bottom: -4, borderRadius: 16, borderWidth: 2 },
  tick: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
