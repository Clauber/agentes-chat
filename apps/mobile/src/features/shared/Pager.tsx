import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PixelRatio,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { useReducedMotion } from "@/ui";
import { useLatest } from "./parts";

type Scrolled = NativeSyntheticEvent<NativeScrollEvent>;

/** A page's width in whole pixels: the system pages by them, and past a hundred pages a part of one adds up. */
export const pageWidth = (width: number) => PixelRatio.roundToNearestPixel(width);

/**
 * Pages side by side in the system's own paging, on the native thread: a calendar's months, its weeks, its days. There
 * may be hundreds of them: only the one in view, the ones beside it and the one just left are drawn, each at its place.
 *
 * `onPage` tells the page that takes over as it passes half of the box, so what goes by it changes under the finger. A
 * page chosen from outside (`at`) slides in when it is the next one, and is simply there when it is farther.
 */
export function Pager({
  count,
  at,
  width,
  onPage,
  page,
}: {
  count: number;
  at: number;
  /** From `pageWidth`. */
  width: number;
  onPage: (index: number) => void;
  page: (index: number, inView: boolean) => ReactNode;
}) {
  const reduced = useReducedMotion();
  const scroll = useRef<ScrollViewInstance>(null);
  const [first] = useState(() => ({ x: at * width, y: 0 }));
  const [near, setNear] = useState({ at, before: at });
  if (near.at !== at) setNear({ at, before: near.at });

  // The page it stands at, as the finger or the last call left it.
  const stands = useRef(at);
  // A finger is moving it, or it glides from one: what the system does as it lays the pages out is nobody's choice.
  const held = useRef(false);
  const passes = useLatest(({ nativeEvent: { contentOffset } }: Scrolled) => {
    const index = Math.min(count - 1, Math.max(0, Math.round(contentOffset.x / width)));
    if (index === stands.current) return;
    stands.current = index;
    onPage(index);
  });
  const hold = () => {
    held.current = true;
  };

  const last = useRef(width);
  useEffect(() => {
    const resized = last.current !== width;
    last.current = width;
    if (stands.current === at && !resized) return;
    const slides = Math.abs(stands.current - at) === 1 && !resized && !reduced;
    stands.current = at;
    held.current = false;
    // Once it is drawn there: Android runs a command before what the same commit brings.
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ x: at * width, y: 0, animated: slides }));
    return () => cancelAnimationFrame(frame);
  }, [at, width, reduced]);

  const drawn = [...new Set([near.before, at - 1, at, at + 1])].filter((i) => i >= 0 && i < count);
  return (
    <ScrollView
      ref={scroll}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      contentOffset={first}
      scrollEventThrottle={16}
      onScrollBeginDrag={hold}
      onScroll={(e) => {
        if (held.current) passes(e);
      }}
      onScrollEndDrag={hold}
      onMomentumScrollEnd={(e) => {
        passes(e);
        held.current = false;
      }}
      style={[styles.box, { width }]}
      contentContainerStyle={{ width: count * width }}
    >
      {drawn.map((index) => (
        <View
          key={index}
          collapsable={false}
          accessibilityElementsHidden={index !== at}
          importantForAccessibility={index === at ? "auto" : "no-hide-descendants"}
          style={[styles.page, { left: index * width, width }]}
        >
          {page(index, index === at)}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // As tall as what it stands in, and as wide as its page to the pixel.
  box: { flexGrow: 0, height: "100%" },
  page: { position: "absolute", top: 0, bottom: 0 },
});
