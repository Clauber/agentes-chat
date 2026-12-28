import { useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Glass, haptics, Pressable, useTheme } from "@/ui";
import { SlidingPlate, type TabBox } from "@/ui/GlassTabs";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { rippleOf } from "@/ui/ripple";
import { systemText, Text } from "@/ui/Text";
import { weights } from "@/ui/type-scale";
import { useFieldGlass } from "@/ui/useFieldSurface";
import { centredRoom, MATERIAL_BAR_TITLE_START, PILL } from "../chat/pill-room";
import { useBarStill } from "./useBarStill";

const ANDROID = Platform.OS === "android";
/** The plate stands this far inside the capsule, all around. */
const INSET = 3;
const PLATE = PILL.height - 2 * INSET;
const WORDS = systemText("subhead", weights.medium);
/** The words are the bar's: they grow only as far as two of them still stand between its buttons. */
const GROWS = 1.1;

/**
 * Two halves of one place, chosen in its bar in place of a title (ADR 0339): a capsule as tall as the bar's buttons, in
 * the middle of the screen between them, with a plate that slides under the word in effect. Glass where the iPhone has
 * it, and a soft track with no shadow elsewhere. Given to `PushedHeader` as its `title`: what is pressed under a native
 * bar must be the bar's own.
 */
export function BarTabs<K extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  const { colors } = useTheme();
  const { width: screen } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const liquid = useFieldGlass();
  const still = useBarStill();
  const [boxes, setBoxes] = useState<Record<string, TabBox>>({});
  const at = boxes[value];
  const wide = screen - inset.left - inset.right;
  // Android's toolbar starts a title past its arrow: as much room again at the other end puts its middle in the screen's.
  const room = ANDROID ? wide - 2 * MATERIAL_BAR_TITLE_START : centredRoom(wide, 1, 1, liquid);
  const words = (
    <View style={styles.tabs} accessibilityRole="tablist" {...(ANDROID ? { accessibilityLabel: label } : {})}>
      {at ? <SlidingPlate at={at} color={liquid ? colors.tonal : colors.thumb} /> : null}
      {items.map((item) => {
        const on = item.key === value;
        return (
          <View
            key={item.key}
            style={styles.clip}
            onLayout={({ nativeEvent: { layout } }) =>
              setBoxes((b) =>
                b[item.key]?.x === layout.x && b[item.key]?.width === layout.width
                  ? b
                  : { ...b, [item.key]: { x: layout.x, width: layout.width } },
              )
            }
          >
            <Pressable
              onPress={() => {
                if (on) return;
                haptics.selection();
                onChange(item.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              hitSlop={SLOP}
              android_ripple={rippleOf(colors.ripple)}
              style={({ pressed }) => [styles.tab, pressed && !on && !ANDROID && !liquid ? styles.pressed : null]}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={GROWS}
                style={[WORDS, { color: on ? colors.ink : colors.muted }]}
              >
                {item.label}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
  return (
    <View style={[styles.slot, { width: room }]} pointerEvents="box-none">
      {liquid ? (
        <Glass liquid interactive={still} style={styles.capsule}>
          {words}
        </Glass>
      ) : (
        <View style={[styles.capsule, { backgroundColor: colors.tonal }]}>{words}</View>
      )}
    </View>
  );
}

const SLOP = { top: (TOUCH - PLATE) / 2, bottom: (TOUCH - PLATE) / 2 };

const styles = StyleSheet.create({
  slot: { alignItems: "center" },
  capsule: {
    height: PILL.height,
    padding: INSET,
    borderRadius: PILL.height / 2,
    borderCurve: "continuous",
    overflow: "visible",
  },
  tabs: { flexDirection: "row", flexGrow: 1 },
  clip: { borderRadius: PLATE / 2, overflow: "hidden" },
  tab: { height: PLATE, paddingHorizontal: SPACE[4], justifyContent: "center", borderRadius: PLATE / 2 },
  pressed: { opacity: 0.6 },
});
