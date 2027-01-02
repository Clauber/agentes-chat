import { Stack, useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { type SharedValue, useAnimatedReaction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { PageStatusBar } from "@/features/shared/UnderBar";
import { dockRoom, PAGE_X, SCREEN_X, Text } from "@/ui";
import { useBleed } from "@/ui/area";
import { BUTTON_SIZES } from "@/ui/Button";
import { NavBarScrim } from "@/ui/navigation";
import { PageFoot } from "@/ui/PageFoot";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { os } from "@/ui/Text";
import { useColors } from "../shared/hooks";
import { groundComes, PaperBar, usePaper } from "../shared/PaperPage";

const ANDROID = Platform.OS === "android";
/**
 * The bar's height on iOS (Android's is the navigator's), and the cover under it (the scene at its foot): short enough
 * that a key's field stands over the docked action on a phone (at 150 the action covered it).
 */
const BAR_HEIGHT = 44;
export const COVER_SCENE = 112;
/**
 * The back arrow over the sky, night or day, in both themes (the clock over it is white too): the top of the day's sky
 * is a deep blue, where white reads better than the page's dark ink.
 */
const SKY_INK = "#ffffff";
/** Between a focused field and the keyboard (or the action over it) when the page scrolls it into view. */
const FIELD_CLEARANCE = 24;
/** Half the way over which the bar's ground comes in. */
const GROUND_HALF = 8;
/** The page's words start this far under the scene. */
const UNDER_SCENE = 4;
/** The bar of a step that ended the flow. */
const NO_WAY_BACK = { headerBackVisible: false, gestureEnabled: false };

/**
 * A step under a cover of sky (every page of Adicionar IA, and "Quem usa?"): the scene edge to edge and up behind the
 * clear bar (`scene`, given the scroll and its whole height), then the step's title, big, with one line under it
 * (`line`: whose account, whom they answer; words, or a line of its own), then the page. The bar takes the title once it
 * has scrolled under it; over the sky the clock reads in white, and on Android the back arrow too, until the bar's
 * ground comes over it. Where the clock stands at the window's side the scene runs under it too, or its white is on the
 * page's. `fields`: the page has a field, scrolled clear of the keyboard on both systems. `foot`: the step's one action,
 * at the screen's foot over the keyboard (`PageFoot`). `onEnd`: the flow is over, so nothing goes back to a step already
 * done: the bar has no arrow, a swipe does nothing and Android's back leaves as the button at the foot does.
 */
export function CoverStep({
  scene,
  title,
  line,
  fields = false,
  onEnd,
  foot,
  children,
}: {
  scene: (y: SharedValue<number>, height: number) => ReactNode;
  title: string;
  line?: ReactNode;
  fields?: boolean;
  onEnd?: () => void;
  foot?: ReactNode;
  children?: ReactNode;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const bleed = useBleed();
  const { paper, onScroll } = usePaper();
  const { y, bar, covers, gone } = paper;
  // The scene goes up behind the bar: on Android the navigator's own (Material 3's 64 points under the clock).
  const cover = (ANDROID ? bar : insets.top + BAR_HEIGHT) + COVER_SCENE;
  // Whether the bar still stands over the sky, its ground less than half in.
  const turns = groundComes(cover, covers) + GROUND_HALF;
  const [overSky, setOverSky] = useState(true);
  useAnimatedReaction(
    () => y.value < turns,
    (now, before) => {
      if (now !== before) scheduleOnRN(setOverSky, now);
    },
    [turns],
  );
  const focused = useIsFocused();
  const tint = useMemo(() => ({ headerTintColor: overSky ? SKY_INK : c.ink }), [overSky, c.ink]);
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
      {/* The sky stays behind as the page goes up: the page passes over it, on a ground of its own. */}
      <View
        style={[
          styles.body,
          { backgroundColor: c.bg, paddingLeft: SCREEN_X + insets.left, paddingRight: SCREEN_X + insets.right },
        ]}
      >
        <View style={styles.intro}>
          <Text
            variant="display2"
            accessibilityRole="header"
            onLayout={({ nativeEvent: { layout } }) =>
              gone.set(cover + UNDER_SCENE + layout.y + layout.height - covers)
            }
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
          style={bleed.out}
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
          style={bleed.out}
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
      {focused && overSky ? <PageStatusBar style="light" /> : null}
      <PaperBar paper={paper} title={title} cover={cover} />
      {ANDROID ? <Stack.Screen options={tint} /> : null}
      {ended ? <Stack.Screen options={NO_WAY_BACK} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingTop: UNDER_SCENE },
  // The step's words under the cover, where every page's title starts, 24 clear of what follows.
  intro: { paddingHorizontal: PAGE_X - SCREEN_X, paddingTop: 16, paddingBottom: 24, gap: 8 },
});
