import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { SkyLight } from "@/sky/PixelSky";
import { haptics, PAGE_X, Text, useTheme } from "@/ui";
import { FADE_IN } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { useDirectory } from "../shared/hooks";

/** It comes up from this many points lower, once the card just answered is off its place, and takes this long to stand. */
const RISES: [number, number, number] = [46, 140, 900];
/** The words come once it is out of their way. */
const WORDS_AFTER_MS = 500;

/**
 * At the inbox's head when nothing waits on you: the sun over the page's sky (the moon on a dark one) and two short
 * lines. `cheer`: you just answered the last thing, so it rises, and the phone taps once. Read as it appears: a later
 * render never starts it.
 */
export function NothingWaits({ cheer }: { cheer: boolean }) {
  const { t } = useTranslation();
  const { motion, reducedMotion } = useTheme();
  const team = useDirectory().agents.length > 0;
  const [rises] = useState(cheer && !reducedMotion);
  const said = useSharedValue(rises ? 0 : 1);
  useEffect(() => {
    if (!rises) return;
    haptics.success();
    said.set(withDelay(WORDS_AFTER_MS, withTiming(1, { duration: motion.panel, easing: motion.easeOut })));
  }, [rises, motion, said]);
  const words = useAnimatedStyle(() => ({
    opacity: said.get(),
    transform: [{ translateY: (1 - said.get()) * 8 }],
  }));
  return (
    <Animated.View entering={rises || reducedMotion ? undefined : FADE_IN} style={styles.note}>
      <SkyLight {...(rises ? { rise: RISES } : {})} />
      <Animated.View style={rises ? words : null}>
        <Text variant="title" accessibilityRole="header">
          {t("mobile.activityNow.clear.title")}
        </Text>
        {/* With no team yet there is nobody to go on without you. */}
        {team ? (
          <Text variant="subhead" tone="muted">
            {t("mobile.activityNow.clear.text")}
          </Text>
        ) : null}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  note: {
    alignItems: "flex-start",
    gap: SPACE[2],
    paddingTop: SPACE[4],
    paddingBottom: SPACE[6],
    paddingHorizontal: PAGE_X,
  },
});
