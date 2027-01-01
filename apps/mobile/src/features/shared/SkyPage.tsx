import { type ReactNode, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { useStillWhileScrolling } from "@/agent/live";
import { useStageScroll } from "@/features/preview/stage";
import { progress } from "@/lib/parallax";
import type { SkyLook } from "@/sky/PixelSky";
import { PlaceSky, PlaceSkyBar } from "@/sky/PlaceSky";
import { FOLDS } from "@/sky/pixel-sky";
import { type ArtPlace, type HeaderAction, LivePause, useReducedMotion } from "@/ui";
import { useBleed, useReadableSide } from "@/ui/area";
import { DRAG_DISMISS } from "@/ui/auth/AuthScaffold";
import { useCoverScroll } from "@/ui/cover";
import { chatScrollAnchor } from "@/ui/EdgeBlur";
import { ListGlide, useListGlide } from "@/ui/list-glide";
import { PAGE_X } from "@/ui/page";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { closeWaitingRows } from "@/ui/swipe-open";
import { useColors, usePushEnded } from "./hooks";
import { PushedHeader } from "./parts";
import { standing } from "./sky-head";
import { usePageBar } from "./usePageBar";

/** The room under the page, over the system's own. */
const FOOT = 40;
/** Over how many points the bar takes what the page is about, and how far under its place it comes from. */
const TAKES = 24;
const FROM_UNDER = 6;
/** What the bar's buttons take at each of its ends. */
const BUTTONS = 72;

export interface SkyPageProps {
  /** The sky the page stands in: its own, whatever the hour of the workspace's. */
  look: SkyLook;
  /** How far under the bar that sky goes, and over how much of its foot it melts into the page. */
  tall: number;
  melt: number;
  /** What the page is about, large in its sky. `arrived`: the page's slide has ended, so what lives on it may move. */
  head: (at: ArtPlace, arrived: boolean) => ReactNode;
  /** The same thing small, for the bar, once the large one went under it: `takes` points up the page. */
  small: ReactNode;
  takes: number;
  /** The bar's buttons. */
  actions?: HeaderAction[] | undefined;
  /** A new number brings the page back to its top, for what is about to change there. */
  toTop?: number | undefined;
  children?: ReactNode;
}

/**
 * The page of someone (an agent, you): they stand large in a sky of their own, which goes with the page and melts into it,
 * and once the page has taken them under the bar the bar says who, small. The bar's own sky comes in only then, so it
 * never covers what the page is about while that is still there. On a large screen (ADR 0212) the sky runs edge to edge,
 * under what the system keeps at the window's side too, and the content keeps to the readable column.
 */
export function SkyPage({ look, tall, melt, head, small, takes, actions, toTop = 0, children }: SkyPageProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { bar, covers, row, beside } = usePageBar();
  const side = useReadableSide();
  const bleed = useBleed();
  const list = useAnimatedRef<Animated.ScrollView>();
  const glide = useListGlide(list);
  // A measuring build's preview takes the page under the bar; nothing in any other build.
  useStageScroll(list);
  const { hold, settle } = useStillWhileScrolling();
  const { y, onScroll } = useCoverScroll();
  const nothing = useSharedValue(0);
  // An iPhone Duo's bar comes further down than where the page starts: it takes who the page is about that much sooner.
  const sooner = covers - bar;
  const at = useMemo<ArtPlace>(() => ({ y, bar, head: nothing, sooner }), [y, bar, nothing, sooner]);
  const inBar = useMemo<ArtPlace>(() => ({ y, bar: covers, head: nothing }), [y, covers, nothing]);
  const taken = takes - sooner;
  const ends = beside === "nothing" ? PAGE_X : BUTTONS;
  // What lives in the sky starts once the slide has the threads no more, and rests while it is out of sight.
  const arrived = usePushEnded();
  const [away, setAway] = useState(false);
  const out = taken + TAKES;
  useAnimatedReaction(
    () => y.value > out,
    (now, before) => {
      if (now !== (before ?? false)) scheduleOnRN(setAway, now);
    },
    [out],
  );
  const reduced = useReducedMotion();
  useEffect(() => {
    if (toTop) list.current?.scrollTo({ y: 0, animated: !reduced });
  }, [toTop, list, reduced]);
  const said = useAnimatedStyle(() => {
    const k = progress(y.value, taken, taken + TAKES);
    return { opacity: k, transform: [{ translateY: reduced ? 0 : (1 - k) * FROM_UNDER }] };
  });
  return (
    <View style={[styles.page, bleed.out, { backgroundColor: c.bg }]}>
      <Animated.ScrollView
        ref={list}
        showsVerticalScrollIndicator={SCROLL_BARS}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          hold();
          closeWaitingRows();
        }}
        onScrollEndDrag={settle}
        onMomentumScrollBegin={hold}
        onMomentumScrollEnd={settle}
        // A card's own field: its buttons and the page take a tap with the keyboard up, and a drag down takes it away.
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={DRAG_DISMISS}
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ ...bleed.in, paddingBottom: insets.bottom + FOOT }}
      >
        <ListGlide.Provider value={glide}>
          {chatScrollAnchor}
          <LivePause paused={!arrived || away}>
            <View pointerEvents="none" style={[styles.sky, { height: bar + tall }]}>
              <PlaceSky at={at} look={look} head={tall} melt={melt} />
            </View>
            <View style={{ paddingTop: bar, paddingHorizontal: side }}>{head(at, arrived)}</View>
          </LivePause>
          <View style={{ paddingHorizontal: side }}>{children}</View>
        </ListGlide.Provider>
      </Animated.ScrollView>
      <PlaceSkyBar at={inBar} look={look} late={taken - FOLDS.to} />
      {/* Ours and not the bar's title: on iOS 26 a view of our own there stands in a glass capsule. */}
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.small, row, { left: insets.left + ends, right: insets.right + ends }, said]}
      >
        {small}
      </Animated.View>
      <PushedHeader title="" plate solid={false} {...(actions ? { actions } : {})} />
    </View>
  );
}

/** Who the page is about stands on its name (`useStands`). */
export const FEET = { transformOrigin: "50% 100%" } as const;

/** They shrink onto their name as the page goes up, over `shrinks` points of it, until the bar says who (`standing`). */
export function useStands({ y, sooner = 0 }: ArtPlace, shrinks: number) {
  const reduced = useReducedMotion();
  return useAnimatedStyle(() => {
    const { scale, opacity } = standing(y.value, shrinks - sooner, reduced);
    return { opacity, transform: [{ scale }] };
  });
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // Not clipped: a pull shows the sky that stands over the screen.
  sky: { position: "absolute", top: 0, left: 0, right: 0 },
  small: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
});
