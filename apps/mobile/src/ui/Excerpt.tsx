import { LinearGradient } from "expo-linear-gradient";
import { type ReactNode, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { MOVES_WITH } from "./entrances";
import { Pressable } from "./Pressable";
import { withAlpha } from "./palette";
import { SPACE } from "./rhythm";
import { Text } from "./Text";
import { useTheme } from "./theme";

const ANDROID = Platform.OS === "android";

/** As tall as a cut text stands: about seven of its lines, the last ones fading out. */
const CUT = 152;
/** A text that runs past it by less than the button that would open it takes: shown whole, with no button. */
const SPARE = 40;
/** The paper's soft shadow, on glass alone: on Android nothing casts one that doesn't float. */
const SHADOW = "0 6px 20px rgba(13, 20, 40, 0.09)";

/**
 * What someone wrote, or is about to send, on a paper of its own (ADR 0339): the one thing in a tray that isn't the
 * tray's own words. `head` says to whom, over a hairline. A long text is cut with a fade and `more` opens it whole
 * where it stands. Without `more` it is never cut: what has to be read whole.
 */
export function Excerpt({
  head,
  more,
  children,
}: {
  head?: ReactNode;
  more?: string | undefined;
  children: ReactNode;
}) {
  const { colors, scheme, reducedMotion } = useTheme();
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const whole = open || more === undefined;
  const cut = long && !whole;
  const dark = scheme === "dark";
  const fill = dark ? colors.raised : colors.lift;
  return (
    <Animated.View
      layout={reducedMotion ? undefined : MOVES_WITH}
      style={[
        styles.paper,
        { backgroundColor: fill, borderColor: colors.separator, boxShadow: dark || ANDROID ? "" : SHADOW },
      ]}
    >
      {head ? <View style={[styles.head, { borderBottomColor: colors.separator }]}>{head}</View> : null}
      <View style={whole ? null : [styles.clip, { maxHeight: long ? CUT : CUT + SPARE }]}>
        <View onLayout={(e) => setLong(e.nativeEvent.layout.height > CUT + SPARE)}>{children}</View>
        {cut ? <LinearGradient pointerEvents="none" colors={[withAlpha(fill, 0), fill]} style={styles.fade} /> : null}
      </View>
      {cut ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={SPACE[3]}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <Text variant="subhead" style={styles.moreWords}>
            {more}
          </Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // The corner of what someone says: tight where a bubble's is.
  paper: {
    borderRadius: 20,
    borderBottomLeftRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACE[4],
    overflow: "hidden",
  },
  head: {
    gap: SPACE[1],
    paddingBottom: SPACE[3],
    marginBottom: SPACE[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // Nothing scrolls here: it is how a box cuts what is in it and lets it be as tall as it is. One that only hides hands
  // its own most height down, so a long text measured no taller than the cut: it was cut with no button to read the
  // rest, or, a line over it, was found long, cut shorter, found short again, and so on while its tray was open.
  clip: { overflow: "scroll" },
  fade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 56 },
  more: { alignSelf: "flex-start", marginTop: SPACE[2] },
  moreWords: { fontWeight: "600" },
  pressed: { opacity: 0.6 },
});
