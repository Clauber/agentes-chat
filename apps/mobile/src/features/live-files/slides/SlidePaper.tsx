import type { SlideView as SlideData, ThemeId } from "@agenteschat/live/slides";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { type Corners, corners, insetCorners, RADIUS, usePulse, useTheme } from "@/ui";
import { type ElementFrame, slideHeight } from "./logic";
import { type DrawSlide, type PictureOf, type SlideMode, SlideView } from "./SlideView";

/** Its corners, as every file's card has them: round, tight where its foot begins. A small one's are smaller. */
const LARGE = corners(RADIUS.section, RADIUS.section, RADIUS.section, RADIUS.sm);
const SMALL = corners(9, 9, 9, 3);
/** A slide this wide or less is a small one. */
const SMALL_WIDTH = 160;
const cornersOf = (width: number) => (width <= SMALL_WIDTH ? SMALL : LARGE);

/**
 * A slide `width` wide as a sheet of its own (ADR 0339), worn by what holds it: its corners a card's, and a hairline
 * around it, since a white slide on a white page has no other edge.
 */
export function useSlideFrame(width: number): ViewStyle {
  const { line2 } = useTheme().colors;
  return useMemo(
    () => ({
      width,
      overflow: "hidden",
      borderCurve: "continuous",
      ...cornersOf(width),
      boxShadow: `0px 0px 0px 0.5px ${line2}`,
    }),
    [width, line2],
  );
}

/** What the presentation doesn't show stands back among the others. */
const HIDDEN = 0.45;

/**
 * What is on a slide of the file, drawn again only when that changes, not when its place among the others does.
 * `faded`: the presentation skips it.
 */
export const SlidePaper = memo(function SlidePaper({
  slide,
  theme,
  width,
  picture,
  mode,
  faded = false,
}: {
  slide: Pick<SlideData, "bg" | "elements">;
  theme: ThemeId;
  width: number;
  picture: PictureOf;
  mode: SlideMode;
  faded?: boolean;
}) {
  const { bg, elements } = slide;
  const drawn = useMemo<DrawSlide>(() => ({ ...(bg ? { bg } : {}), elements }), [bg, elements]);
  return (
    <View style={faded ? styles.faded : null}>
      <SlideView theme={theme} slide={drawn} width={width} picture={picture} mode={mode} radius={0} />
    </View>
  );
});

/** The slides' places while the presentation is on its way: `count` of them, one every `step`. */
export function SlideBones({ width, step, count }: { width: number; step: number; count: number }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const pulse = usePulse();
  const frame = useSlideFrame(width);
  return (
    <Animated.View
      accessible
      accessibilityLabel={t("mobile.common.loading")}
      accessibilityState={{ busy: true }}
      style={pulse}
    >
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: places with nothing of their own, always as many.
        <View key={i} style={{ height: step }}>
          <View style={[frame, { height: slideHeight(width), backgroundColor: c.plate }]} />
        </View>
      ))}
    </Animated.View>
  );
}

/** From a slide to the ring around it, and the ring's own line. */
const GAP = 2;
const LINE = 2;
export const RING_OUT = GAP + LINE;

/** Around a slide `width` wide at its parent's corner: the one in sight or worn among others, or the one spoken of. */
export function SlideRing({ width }: { width: number }) {
  const { colors: c } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.ring,
        insetCorners(cornersOf(width), -RING_OUT),
        { width: width + RING_OUT * 2, height: slideHeight(width) + RING_OUT * 2, borderColor: c.ink },
      ]}
    />
  );
}

/** A part this near the slide's own corner fills it. */
const FILLS = 2;

/** The corners of a line that stands `out` of a part of a slide: the slide's own where the part fills them. */
export function lineCorners(
  { left, top, width: w, height: h, rot }: ElementFrame,
  width: number,
  out: number,
): Corners {
  const slide = cornersOf(width);
  const [up, down] = [top <= FILLS, top + h >= slideHeight(width) - FILLS];
  const [start, end] = [left <= FILLS, left + w >= width - FILLS];
  const own = (fills: boolean, corner: keyof Corners) => (fills && !rot ? slide[corner] : out) + out;
  return corners(
    own(up && start, "borderTopLeftRadius"),
    own(up && end, "borderTopRightRadius"),
    own(down && end, "borderBottomRightRadius"),
    own(down && start, "borderBottomLeftRadius"),
  );
}

const styles = StyleSheet.create({
  faded: { opacity: HIDDEN },
  ring: { position: "absolute", left: -RING_OUT, top: -RING_OUT, borderWidth: LINE, borderCurve: "continuous" },
});
