import { Stack, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { type SharedValue, useAnimatedReaction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { dockRoom, PAGE_X, SCREEN_X, Text, useTheme } from "@/ui";
import { BUTTON_SIZES } from "@/ui/Button";
import { NavBarScrim } from "@/ui/navigation";
import { PageFoot } from "@/ui/PageFoot";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { os } from "@/ui/Text";
import { groundComes, PaperBar, usePaper } from "../shared/PaperPage";

const ANDROID = Platform.OS === "android";
/**
 * The bar's height on iOS (Android's is the navigator's), and the cover under it (the scene at its foot): short enough
 * that a key's field stands over the docked action on a phone (at 150 the action covered it).
 */
const BAR_HEIGHT = 44;
export const COVER_SCENE = 112;
/** The back arrow over the night, in both themes (the clock over it is white too). */
const NIGHT_INK = "#ffffff";
/** Between a focused field and the keyboard (or the action over it) when the page scrolls it into view. */
const FIELD_CLEARANCE = 24;
/** Half the way over which the bar's ground comes in. */
const GROUND_HALF = 8;
/** The page's words start this far under the scene. */
const UNDER_SCENE = 4;
/** The bar of a step that ended the flow. */
const NO_WAY_BACK = { headerBackVisible: false, gestureEnabled: false };

/**
 * A step under a night cover (every page of Adicionar IA, and "Quem usa?"): the scene edge to edge and up behind the
 * clear bar (`scene`, given the scroll and its whole height), then the step's title, big, with one line under it
 * (`line`: whose account, whom they answer; words, or a line of its own), then the page. The bar takes the title once it
 * has scrolled under it; over the night the clock reads in white, and on Android the back arrow too, until the bar's
 * ground comes over it. `fields`: the page has a field, scrolled clear of the keyboard on both systems. `foot`: the
 * step's one action, at the screen's foot over the keyboard (`PageFoot`). `day`: the scene is the day (a key that now thinks,
 * ADR 0160, addendum of 2026-12-13), whose light theme takes the page's own ink. `onEnd`: the flow is over, so nothing
 * goes back to a step already done: the bar has no arrow, a swipe does nothing and Android's back leaves as the button at
 * the foot does.
 */
export function CoverStep({
  scene,
  title,
  line,
  fields = false,
  day = false,
  onEnd,
  foot,
  children,
}: {
  scene: (y: SharedValue<number>, height: number) => ReactNode;
  title: string;
  line?: ReactNode;
  fields?: boolean;
  day?: boolean;
  onEnd?: () => void;
  foot?: ReactNode;
  children?: ReactNode;
}) {
  const { colors: c, scheme } = useTheme();
  // A light sky under the bar: the clock and the back arrow keep the theme's own dark ink.
  const night = !(day && scheme === "light");
  const insets = useSafeAreaInsets();
  const { paper, onScroll } = usePaper();
  const { y, bar, gone } = paper;
  // The scene goes up behind the bar: on Android the navigator's own (Material 3's 64 points under the clock).
  const cover = (ANDROID ? bar : insets.top + BAR_HEIGHT) + COVER_SCENE;
  // Whether the bar still stands over the night, its ground less than half in.
  const turns = groundComes(cover, bar) + GROUND_HALF;
  const [overNight, setOverNight] = useState(true);
  useAnimatedReaction(
    () => y.value < turns,
    (now, before) => {
      if (now !== before) scheduleOnRN(setOverNight, now);
    },
    [turns],
  );
  const focused = useIsFocused();
  const tint = useMemo(() => ({ headerTintColor: overNight && night ? NIGHT_INK : c.ink }), [overNight, night, c.ink]);
  const ended = onEnd !== undefined;
  useEffect(() => {
    if (!onEnd || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onEnd();
      return true;
    });
    return () => sub.remove();
  });
  // The action rides over the keyboard, and a focused field is kept clear of it.
  const [footHeight, setFootHeight] = useState<number>(BUTTON_SIZES.md.height);
  const content = (
    <>
      {scene(y, cover)}
      {/* The night stays behind as the page goes up: the page passes over it, on a ground of its own. */}
      <View style={[styles.body, { backgroundColor: c.bg }]}>
        <View style={styles.intro}>
          <Text
            variant="display2"
            accessibilityRole="header"
            onLayout={({ nativeEvent: { layout } }) => gone.set(cover + UNDER_SCENE + layout.y + layout.height - bar)}
          >
            {title}
          </Text>
          {typeof line !== "string" ? (
            line
          ) : line ? (
            <Text variant="subhead" tone="muted">
              {line}
            </Text>
          ) : null}
        </View>
        {children}
      </View>
    </>
  );
  const padding = { paddingBottom: foot ? dockRoom(os, insets.bottom, footHeight) : insets.bottom + 32 };
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      {fields ? (
        <KeyboardAwareScrollView
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={SCROLL_BARS}
          bottomOffset={(foot ? footHeight : 0) + FIELD_CLEARANCE}
          contentContainerStyle={padding}
        >
          {content}
        </KeyboardAwareScrollView>
      ) : (
        <Animated.ScrollView
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={SCROLL_BARS}
          contentContainerStyle={padding}
        >
          {content}
        </Animated.ScrollView>
      )}
      {foot ? (
        <PageFoot height={footHeight} onHeight={setFootHeight}>
          {foot}
        </PageFoot>
      ) : (
        <NavBarScrim color={c.bg} />
      )}
      {focused && night && overNight ? <StatusBar style="light" /> : null}
      <PaperBar paper={paper} title={title} cover={cover} />
      {ANDROID ? <Stack.Screen options={tint} /> : null}
      {ended ? <Stack.Screen options={NO_WAY_BACK} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingHorizontal: SCREEN_X, paddingTop: UNDER_SCENE },
  // The step's words under the cover, where every page's title starts, 24 clear of what follows.
  intro: { paddingHorizontal: PAGE_X - SCREEN_X, paddingTop: 16, paddingBottom: 24, gap: 8 },
});
