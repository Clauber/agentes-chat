import { useFocusEffect } from "expo-router/react-navigation";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { useKeyboardContext } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useDerivedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FADE_IN, FADE_OUT, PAGE_X, RefreshControl, RoomyPage, Text, useTheme } from "@/ui";
import { useBleed } from "@/ui/area";
import { BarFade } from "@/ui/BarFade";
import { useCoverScroll } from "@/ui/cover";
import { ReadableColumn } from "@/ui/ReadableColumn";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { StartPullContext } from "@/ui/start-pull";
import { closeWaitingRows } from "@/ui/swipe-open";
import { FootGround } from "@/ui/TabFoot";
import { Paper } from "@/ui/theme";
import { type SearchWords, useSearchModel, useSearchPull } from "../search/model";
import { SearchBody } from "../search/SearchBody";
import { FocusLive, useLatest } from "../shared/parts";
import { UNDER_BUTTONS } from "../shared/usePageBar";
import { BAR, type BarParts, searchTop } from "./bar";
import { type BarControl, useBarState } from "./control";
import type { BarMotion } from "./use-bar-motion";

const IOS = Platform.OS === "ios";
/** The system's bar over it: the navigation bar's 44, Material's small top bar's 64. */
const HEAD = IOS ? 44 : 64;
/** From the end of what was found to the field. */
const END = SPACE[6];

/**
 * The search over the place in front (`BottomBar`): the page, its name in the bar's row, and what the search shows
 * (`SearchBody`) in a list of its own, on the conversations' measures, that ends over the field, the keyboard up or put
 * away. It fades in as the field goes up with the keyboard, and gives the place back as it was. Android's back closes
 * it, as its × does.
 */
export function SearchLayer({ control, motion, parts }: { control: BarControl; motion: BarMotion; parts: BarParts }) {
  const { t } = useTranslation();
  const { colors, reducedMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const sides = useBleed().in;
  const top = searchTop(
    useBarState(control, (s) => s.top),
    HEAD,
    UNDER_BUTTONS,
    insets.top,
  );
  const q = useBarState(control, (s) => s.words);
  const words = useMemo<SearchWords>(
    () => ({
      q,
      setQ: control.say,
      searching: true,
      setSearching: (on) => (on ? control.open() : control.close()),
      focus: () => control.field.get()?.focus(),
      blur: () => control.field.get()?.blur(),
    }),
    [q, control],
  );
  const model = useSearchModel(words);
  const pull = useSearchPull(model);
  const change = useLatest(model.change);
  const remember = useLatest(model.remember);
  useEffect(() => control.search.hand({ change, remember }), [control, change, remember]);
  // A row left open under it would take the first tap on what is found.
  useEffect(() => void closeWaitingRows(), []);
  // What was found opens over it: its focus is heard, and nothing of it is drawn again behind that screen.
  useFocusEffect(
    useCallback(() => {
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        control.close();
        return true;
      });
      return () => back.remove();
    }, [control]),
  );

  // The list ends over the field wherever it stands: at the foot, or on the keyboard once that is all the way up (one
  // layout each way, none while it moves).
  const { height, progress } = useKeyboardContext().reanimated;
  const keyboard = useDerivedValue<number>(() => (progress.get() === 1 ? -height.get() : 0), [progress, height]);
  const { places } = parts;
  const room = useAnimatedStyle(
    () => ({ height: (keyboard.get() > 0 ? keyboard.get() + BAR.gap : places) + BAR.field + END }),
    [places],
  );

  const head = top + HEAD;
  // A bar of the app's over the page or gone leaves the list where the person has it.
  const { y, onScroll } = useCoverScroll(IOS ? head : 0);
  const contentOffset = useMemo(() => ({ x: 0, y: y.get() - head }), [y, head]);
  const title = t("mobile.tabs.search");
  return (
    <Animated.View
      entering={reducedMotion ? undefined : FADE_IN}
      exiting={reducedMotion ? undefined : FADE_OUT}
      style={[styles.page, { backgroundColor: colors.bg }]}
    >
      <FocusLive>
        <Animated.ScrollView
          style={styles.list}
          onScroll={onScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={SCROLL_BARS}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="never"
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              {...(IOS ? {} : { progressViewOffset: head })}
            />
          }
          {...(IOS
            ? {
                contentInset: { top: head },
                scrollIndicatorInsets: { top: head },
                contentOffset,
                contentContainerStyle: sides,
              }
            : { contentContainerStyle: [sides, { paddingTop: head }] })}
        >
          {/* Its shelves keep every drag: a pull there is nobody's (`features/menu`). */}
          <StartPullContext value={null}>
            <RoomyPage>
              <Paper>
                <ReadableColumn>
                  <SearchBody model={model} />
                </ReadableColumn>
              </Paper>
            </RoomyPage>
          </StartPullContext>
          <Animated.View style={room} />
        </Animated.ScrollView>
      </FocusLive>
      <FootGround bar={motion.foot} color={colors.bg} />
      <BarFade color={colors.bg} bar={head} />
      <View pointerEvents="none" style={[styles.head, { top, left: insets.left, right: insets.right }]}>
        <Text variant={IOS ? "title" : "title2"} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: StyleSheet.absoluteFill,
  list: { flex: 1 },
  head: {
    position: "absolute",
    height: HEAD,
    justifyContent: "center",
    paddingHorizontal: PAGE_X,
    ...(IOS ? { alignItems: "center" } : null),
  },
});
