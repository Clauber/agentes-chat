import { type ReactNode, useLayoutEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";
import { useTheme } from "@/ui";
import { useAskStore } from "./asks";

/** The card comes in as the keys bring it and goes as they take it away: built once, never while it redraws. */
const CARD_IN = FadeInDown.duration(160);
const CARD_OUT = FadeOut.duration(100);

/**
 * The floating card above the composer that lists what the words being typed may name ("@", "#", "/"). A request open
 * over the field leaves it no room under the page's top, so that one is its pill while the list is up.
 */
export function ComposerPopover({ label, children }: { label: string; children: ReactNode }) {
  const { colors: c, shadows, reducedMotion } = useTheme();
  const asks = useAskStore();
  useLayoutEffect(() => {
    if (!asks || asks.getDock().folded) return;
    asks.fold(true);
    return () => asks.fold(false);
  }, [asks]);
  return (
    <Animated.View
      entering={reducedMotion ? undefined : CARD_IN}
      exiting={reducedMotion ? undefined : CARD_OUT}
      accessibilityRole="list"
      accessibilityLabel={label}
      style={[styles.card, { backgroundColor: c.raised, borderColor: c.line2, boxShadow: shadows.e2 }]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 4,
    marginBottom: 8,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingVertical: 4,
  },
});
