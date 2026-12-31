import { type SlideView as SlideData, type ThemeId, themeOf } from "@agenteschat/live/slides";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { type ScrollViewInstance, StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedReaction, useAnimatedScrollHandler } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useLatest } from "../../shared/parts";
import { slideHeight } from "./logic";
import { SlidePaper, useSlideFrame } from "./SlidePaper";
import type { PictureOf } from "./SlideView";

/** Room over and under the slide, for what stands out of it: whoever else is on a part of it, by their face. */
export const STAGE_AIR = SPACE[3];
/** How far from the one in sight a slide is drawn, and how far its paper is there, for a finger faster than that. */
const DRAWN = 1;
const PAPERS = 4;
/** The slides lately in sight stay drawn: one still stands there while another is on its way. */
const LATELY = 3;
/** By now the system has kept the slide in sight where it was, whatever came in before it. */
const KEPT_MS = 100;

/**
 * A presentation's slides side by side, one to a page, at the screen's width (ADR 0196 §9, ADR 0339). `sight` is the
 * one in sight, wherever the others go: a finger passes to the next one (`onPass`), and another one asked for comes by
 * itself, from beside it with a glide and from further at once, drawn before it is there. `x`: how far it is scrolled,
 * for what moves along. `over`: what stands on the one in sight.
 */
export const Stage = memo(function Stage({
  slides,
  theme,
  picture,
  edits,
  sight,
  page,
  side,
  x,
  over,
  onPass,
  onTake,
}: {
  slides: readonly SlideData[];
  theme: ThemeId;
  picture: PictureOf;
  edits: boolean;
  sight: string | null;
  /** How wide a page is, and how far a slide keeps from its sides. */
  page: number;
  side: number;
  x: SharedValue<number>;
  over: ReactNode;
  onPass: (slideId: string) => void;
  /** A finger moves it. */
  onTake: () => void;
}) {
  const reduced = useReducedMotion();
  const width = page - side * 2;
  const scroll = useRef<ScrollViewInstance>(null);
  const at = slides.findIndex((s) => s.id === sight);
  const [first] = useState(() => ({ x: Math.max(0, at) * page, y: 0 }));
  const [lately, setLately] = useState([sight]);
  if (lately[0] !== sight) setLately([sight, ...lately.slice(0, LATELY - 1)]);

  /** The page it stands at, as it last told. */
  const stands = useRef(Math.max(0, at));
  const pass = useLatest((index: number) => {
    stands.current = index;
    const slide = slides[index];
    if (slide) onPass(slide.id);
  });
  const onScroll = useAnimatedScrollHandler({ onScroll: (e) => x.set(e.contentOffset.x) });
  useAnimatedReaction(
    () => Math.round(x.get() / page),
    (now, was) => {
      if (was !== null && now !== was) scheduleOnRN(pass, now);
    },
    [x, page, pass],
  );

  const last = useRef({ sight, page });
  useEffect(() => {
    const was = last.current;
    last.current = { sight, page };
    const resized = was.page !== page;
    if (at < 0 || (stands.current === at && !resized)) return;
    const go = (animated: boolean) => {
      if (resized || stands.current !== at) scroll.current?.scrollTo({ x: at * page, y: 0, animated });
    };
    // Others moved it, or put one before it: the system keeps it in sight by itself, and is only helped if it didn't.
    if (was.sight === sight && !resized) {
      const late = setTimeout(() => go(false), KEPT_MS);
      return () => clearTimeout(late);
    }
    // Once it is drawn there: Android runs a command before what the same commit brings.
    const beside = Math.abs(stands.current - at) === 1;
    const frame = requestAnimationFrame(() => go(beside && !resized && !reduced));
    return () => cancelAnimationFrame(frame);
  }, [at, sight, page, reduced]);

  return (
    <Animated.ScrollView
      ref={scroll}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      contentOffset={first}
      maintainVisibleContentPosition={KEEPS_ITS_PLACE}
      // A tap on the words of another box writes there, and the keyboard stays.
      keyboardShouldPersistTaps="always"
      onScroll={onScroll}
      scrollEventThrottle={1}
      onScrollBeginDrag={onTake}
      contentContainerStyle={styles.pages}
    >
      {slides.map((slide, i) => {
        const far = Math.abs(i - at);
        const late = lately.includes(slide.id);
        return (
          <Page
            key={slide.id}
            slide={slide}
            theme={theme}
            picture={picture}
            edits={edits}
            page={page}
            side={side}
            width={width}
            shows={far <= DRAWN || late ? "slide" : far <= PAPERS ? "paper" : null}
            inSight={i === at}
            over={i === at ? over : null}
          />
        );
      })}
    </Animated.ScrollView>
  );
});

const KEEPS_ITS_PLACE = { minIndexForVisible: 0 };

const Page = memo(function Page({
  slide,
  theme,
  picture,
  edits,
  page,
  side,
  width,
  shows,
  inSight,
  over,
}: {
  slide: SlideData;
  theme: ThemeId;
  picture: PictureOf;
  edits: boolean;
  page: number;
  side: number;
  width: number;
  shows: "slide" | "paper" | null;
  inSight: boolean;
  over: ReactNode;
}) {
  const frame = useSlideFrame(width);
  const height = slideHeight(width);
  const paper = typeof slide.bg === "string" ? slide.bg : themeOf(theme).colors.bg;
  return (
    <View
      // Its place among the others is what keeps the one in sight there, so it is there however empty.
      collapsable={false}
      accessibilityElementsHidden={!inSight}
      importantForAccessibility={inSight ? "auto" : "no-hide-descendants"}
      style={{ width: page, height, paddingHorizontal: side }}
    >
      {shows ? (
        <View style={[frame, { height, backgroundColor: paper }]}>
          {shows === "slide" ? (
            <SlidePaper slide={slide} theme={theme} width={width} picture={picture} mode={edits ? "edit" : "thumb"} />
          ) : null}
        </View>
      ) : null}
      {over}
    </View>
  );
});

const styles = StyleSheet.create({
  pages: { paddingVertical: STAGE_AIR },
});
