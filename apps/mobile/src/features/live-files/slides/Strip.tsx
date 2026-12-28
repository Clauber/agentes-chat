import type { SlideView as SlideData, ThemeId } from "@agenteschat/live/slides";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, type FlatListInstance, StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { haptics, PressScale, useReducedMotion } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { slideHeight } from "./logic";
import { RING_OUT, SlidePaper, SlideRing, useSlideFrame } from "./SlidePaper";
import type { PictureOf } from "./SlideView";

/** A small slide, and from one to the next. */
const MINI = 92;
const STEP = MINI + SPACE[2];
/** What the strip takes: the ring stands out of a slide, up and down too. */
export const STRIP = Math.round(slideHeight(MINI)) + RING_OUT * 2;

/**
 * The whole presentation as a strip of small slides under the one in sight (ADR 0339): the ring goes along with the
 * finger that swipes from one to the next (`x`, of pages this wide), and the one in sight keeps to the strip's middle.
 * A tap goes there, a hold says what may be done to it.
 */
export const Strip = memo(function Strip({
  slides,
  theme,
  picture,
  sight,
  page,
  side,
  x,
  onPick,
  onHold,
}: {
  slides: readonly SlideData[];
  theme: ThemeId;
  picture: PictureOf;
  sight: string | null;
  page: number;
  side: number;
  x: SharedValue<number>;
  onPick: (slideId: string) => void;
  onHold: (slide: SlideData) => void;
}) {
  const reduced = useReducedMotion();
  const list = useRef<FlatListInstance>(null);
  const at = Math.max(
    0,
    slides.findIndex((s) => s.id === sight),
  );
  // In the middle, as far as the strip has slides on both of its sides.
  const end = Math.max(0, side * 2 + slides.length * STEP - page);
  const middle = Math.min(end, Math.max(0, side + at * STEP + MINI / 2 - page / 2));
  const [first] = useState({ at, offset: { x: middle, y: 0 } });
  const stands = useRef(middle);
  useEffect(() => {
    if (stands.current === middle) return;
    stands.current = middle;
    // Once a slide just made is there: Android runs a command before what the same commit brings.
    const frame = requestAnimationFrame(() => list.current?.scrollToOffset({ offset: middle, animated: !reduced }));
    return () => cancelAnimationFrame(frame);
  }, [middle, reduced]);
  const along = useAnimatedStyle(() => ({ transform: [{ translateX: (x.get() / page) * STEP }] }), [x, page]);
  const drawn = Math.ceil(page / STEP) + 1;
  const render = useCallback(
    ({ item }: { item: SlideData }) => (
      <Mini slide={item} theme={theme} picture={picture} on={item.id === sight} onPick={onPick} onHold={onHold} />
    ),
    [theme, picture, sight, onPick, onHold],
  );
  return (
    <FlatList
      ref={list}
      horizontal
      data={slides}
      keyExtractor={(slide) => slide.id}
      renderItem={render}
      getItemLayout={(_, index) => ({ length: STEP, offset: side + STEP * index, index })}
      initialScrollIndex={Math.max(0, first.at - Math.floor(drawn / 2))}
      contentOffset={first.offset}
      initialNumToRender={drawn}
      maxToRenderPerBatch={drawn}
      windowSize={5}
      // The ring stands in a head with no width of its own: out of the window for the list, never for the eye.
      removeClippedSubviews={false}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={styles.strip}
      contentContainerStyle={[styles.slides, { paddingHorizontal: side }]}
      ListHeaderComponent={
        <Animated.View pointerEvents="none" style={along}>
          <SlideRing width={MINI} />
        </Animated.View>
      }
    />
  );
});

const Mini = memo(function Mini({
  slide,
  theme,
  picture,
  on,
  onPick,
  onHold,
}: {
  slide: SlideData;
  theme: ThemeId;
  picture: PictureOf;
  on: boolean;
  onPick: (slideId: string) => void;
  onHold: (slide: SlideData) => void;
}) {
  const { t } = useTranslation();
  const frame = useSlideFrame(MINI);
  const n = slide.index + 1;
  return (
    <View style={styles.step}>
      <PressScale
        to={0.95}
        haptic={false}
        onPress={() => {
          if (!on) haptics.selection();
          onPick(slide.id);
        }}
        onLongPress={() => onHold(slide)}
        accessibilityRole="button"
        accessibilityLabel={t(slide.hidden ? "live.slides.rail.slideHidden" : "live.slides.rail.slide", { n })}
        accessibilityState={{ selected: on }}
        accessibilityActions={[{ name: "menu", label: t("live.slides.rail.more", { n }) }]}
        onAccessibilityAction={() => onHold(slide)}
        style={frame}
      >
        <SlidePaper
          slide={slide}
          theme={theme}
          width={MINI}
          picture={picture}
          mode="thumb"
          faded={slide.hidden === true}
        />
      </PressScale>
    </View>
  );
});

const styles = StyleSheet.create({
  strip: { flexGrow: 0, height: STRIP },
  slides: { paddingVertical: RING_OUT },
  step: { width: STEP },
});
