import { type ComponentRef, memo, type ReactNode, type RefObject, useMemo } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { ArtPlace } from "@/ui";
import { BarHold } from "@/ui/BarFade";
import { BAR_FADE } from "@/ui/bar-fade";
import { useScrollFade } from "@/ui/cover";
import { useContentWidth } from "@/ui/pane";
import { useReducedMotion } from "@/ui/theme";
import {
  cloudSize,
  FROM_LEFT,
  SKY_CELL,
  SkyCloud,
  SkyField,
  type SkyLook,
  SkyStars,
  useSkyLook,
  useSkyMoves,
} from "./PixelSky";
import {
  BAR_CLOUDS,
  barCloudAt,
  depthShift,
  FOLDED_CLOUDS,
  FOLDS,
  placesOn,
  SKY_CLOUDS,
  SKY_FOOT,
  SKY_HEAD,
  SKY_MELT,
  type SkyPlace,
  smooth,
  uncovered,
} from "./pixel-sky";

/** As much of the screen's height as a pull ever uncovers, which stands drawn over the bar. */
const PULLED_OPEN = 0.36;
const DEPTHS = ["far", "mid", "near"] as const;

/** Where a place's sky stands. */
export interface PlaceSkyProps {
  at: ArtPlace;
  /**
   * How far under what the bar holds the sky goes on where nothing of the head stands there (a strip of cards is the
   * list's own, and scrolls over it): with it every place has the same sky, Conversas' field under the bar or not.
   */
  under?: number;
  /** Another sky than the workspace's: an agent's own, on its page. */
  look?: SkyLook;
}

/**
 * The sky behind a place's bar (Conversas, Drive, Agentes, Caixa) and what stands first under it: a field that goes with
 * the page and melts under it, with clouds at three depths that a pull and the scroll leave behind one another. Pulled
 * down, more of the sky comes from over the screen. A place draws again at every message and step, and none of this with
 * it. `root` is the view it is drawn in, whose corner is the screen's while the page rests. `head`: how tall what stands
 * under the bar is where it isn't a place's, and `melt` over how much of its foot that sky melts.
 */
export const PlaceSky = memo(function PlaceSky({
  at,
  under = 0,
  look: own,
  head = SKY_HEAD,
  melt = SKY_MELT,
  root,
}: PlaceSkyProps & { head?: number; melt?: number; root?: RefObject<ComponentRef<typeof View> | null> }) {
  const workspace = useSkyLook();
  const look = own ?? workspace;
  const moving = useSkyMoves();
  const width = useContentWidth();
  const pull = PULLED_OPEN * useWindowDimensions().height;
  // Drawn for a header as tall as it usually is, and moved by what it measures.
  const tall = pull + at.bar + head + SKY_FOOT;
  const clouds = useMemo(
    () => placesOn(SKY_CLOUDS, width).filter((place) => uncovered(place, SKY_CELL, at.bar, pull)),
    [width, at.bar, pull],
  );
  return (
    <View
      ref={root}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, FROM_LEFT, { bottom: -under }]}
    >
      <SkyField look={look} width={width} height={tall} melt={melt} style={styles.field} />
      {DEPTHS.map((depth) => (
        <Layer key={depth} at={at} depth={depth} over={pull}>
          {depth === "far" && look.hour === "dusk" ? (
            <SkyStars look={look} width={width} height={tall} melt={melt} />
          ) : (
            clouds
              .filter((place) => place.depth === depth)
              .map((place) => (
                <SkyCloud
                  key={`${place.x} ${place.y}`}
                  place={place}
                  look={look}
                  width={width}
                  top={pull + at.bar + place.y}
                  moving={moving}
                />
              ))
          )}
        </Layer>
      ))}
    </View>
  );
});

/** What stands at one depth, the size of the sky itself, moved off the page by how far it is. */
function Layer({
  at,
  depth,
  over,
  children,
}: {
  at: ArtPlace;
  depth: SkyPlace["depth"];
  over: number;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { y } = at;
  const away = useAnimatedStyle(() => ({ transform: [{ translateY: reduced ? 0 : depthShift(depth, y.value) }] }));
  return <Animated.View style={[styles.layer, { top: -over }, away]}>{children}</Animated.View>;
}

/** Over how much of its foot the bar's own sky melts, and how much deeper than the header's it is there. */
const BAR_MELT = 26;
const BAR_LIFT = 34;
/** How much of the bar's sky stands over the screen while it is still on its way up with the header's. */
const BAR_OVER = 96;

/**
 * What a place's bar stands on once the list goes under it: the sky's own foot, which the header's comes up to and stops
 * at. Its clouds go up with the list, far slower than it, and come in again from under the bar. `late`: how far the page
 * goes first, where what stands in the header's sky is the page's own and must not be covered while it is there. Nothing
 * is pressed through it (`BarHold`), where the bar is and not where this sky still comes up to it.
 */
export const PlaceSkyBar = memo(function PlaceSkyBar({
  at,
  under = 0,
  look: own,
  late = 0,
}: PlaceSkyProps & { late?: number }) {
  const workspace = useSkyLook();
  const look = own ?? workspace;
  const moving = useSkyMoves();
  const width = useContentWidth();
  const { y, head, bar } = at;
  const clouds = useMemo(
    () => placesOn(BAR_CLOUDS, width).filter((place) => look.hour === "day" || place.depth !== "far"),
    [width, look.hour],
  );
  const folds = useAnimatedStyle(() => {
    const gone = Math.max(0, y.value - late);
    return {
      opacity: smooth(FOLDS.from, FOLDS.to, gone),
      transform: [{ translateY: Math.max(0, head.value + under + SKY_FOOT - BAR_FADE - gone) }],
    };
  });
  const holds = useScrollFade(y, late + FOLDS.from, late + FOLDS.to, true);
  const height = BAR_OVER + bar + BAR_FADE;
  return (
    <>
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.bar, FROM_LEFT, { height }, folds]}
      >
        <SkyField look={look} width={width} height={height} melt={BAR_MELT} lift={BAR_LIFT} style={styles.barField} />
        {clouds.map((place) => (
          <BarCloud key={`${place.x} ${place.y}`} at={at} late={late} place={place}>
            <SkyCloud place={place} look={look} width={width} top={0} moving={moving} />
          </BarCloud>
        ))}
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, holds]}>
        <BarHold bar={bar} />
      </Animated.View>
    </>
  );
});

/** Over how many points a cloud comes in at the bar's foot. */
const COMES_IN = 30;
/** The least a cloud in the bar goes at once, in points: under it there is nothing to see, and every step is work. */
const STEP = 0.5;

function BarCloud({
  at,
  late,
  place,
  children,
}: {
  at: ArtPlace;
  late: number;
  place: SkyPlace & { up: number };
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { y, bar } = at;
  const tall = cloudSize(place.shape).height;
  const goes = useAnimatedStyle(() => {
    const gone = y.value - late;
    const top = barCloudAt(place, tall, bar, reduced ? 0 : gone);
    return {
      opacity: smooth(FOLDED_CLOUDS.from, FOLDED_CLOUDS.to, gone) * Math.min(1, Math.max(0, (bar - top) / COMES_IN)),
      transform: [{ translateY: Math.round(top / STEP) * STEP }],
    };
  });
  return <Animated.View style={[styles.barCloud, { height: tall }, goes]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  field: { bottom: -SKY_FOOT },
  layer: { position: "absolute", left: 0, right: 0, bottom: -SKY_FOOT },
  bar: { position: "absolute", top: -BAR_OVER, left: 0, right: 0 },
  barField: { bottom: 0 },
  barCloud: { position: "absolute", top: BAR_OVER, left: 0, right: 0 },
});
