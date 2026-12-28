import { type Box, cropWindow, fullImageBox, type ImageCrop, type ShapeView } from "@agenteschat/live/canvas";
import { Image, type ImageSource } from "expo-image";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, type PanGestureConfig, usePanGesture } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { EdgeGrip, useTheme } from "@/ui";
import { FADE_IN, FADE_OUT } from "@/ui/entrances";
import { withAlpha } from "@/ui/palette";
import { crisp } from "../shared/crisp";
import { HOLDER } from "../shared/holder";
import { ON_THE_PAGE } from "../shared/page-pan";
import { laidAt, pictureAt } from "./board";
import { boxOnScreen, type Cam } from "./camera";
import {
  CORNER,
  type Cut,
  type CutHold,
  cornerAt,
  type Edges,
  lineAt,
  outAt,
  pulls,
  REACH,
  type Side,
  takes,
} from "./cropping";
import { LaidOut, Placed, useWorld } from "./Placed";
import type { PlaneCamera } from "./plane-camera";

/** Where a box of the world stands on the screen, each edge on a whole pixel: what is against one leaves no gap. */
const edgesOf = (box: Box, cam: Cam): Edges => {
  "worklet";
  const { x, y, w, h } = boxOnScreen(box, cam);
  return { left: crisp(x), top: crisp(y), right: crisp(x + w), bottom: crisp(y + h) };
};

const SIDES = ["left", "top", "right", "bottom"] as const satisfies readonly Side[];
const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/** The window's line (points). */
const LINE = 1.5;
/** How much of what goes is still seen through the page's own colour. */
const SEEN = 0.35;
/** The closest the plane comes to a picture by itself. */
const CLOSE = 2;

/**
 * The picture one cuts on a canvas (ADR 0196 §2, ADR 0339): all of it, also what an earlier cut left out, faint but for
 * the window that keeps a part. A finger takes the window by a side, a corner or whole. It stands over the plane
 * meanwhile, so nothing else moves, and the page's glass ends it.
 */
export function Crop({
  shape,
  kept,
  camera,
  picture,
}: {
  shape: ShapeView;
  /** The part the window is over, in shares of the whole picture. */
  kept: SharedValue<ImageCrop>;
  camera: PlaneCamera;
  picture: (asset: string) => ImageSource;
}) {
  const { colors: c } = useTheme();
  const { x, y, w, h, crop, asset } = shape;
  const full = useMemo(() => fullImageBox({ x, y, w, h, crop }), [x, y, w, h, crop]);
  const cut = useMemo<Cut>(() => ({ full, kept, camera }), [full, kept, camera]);
  const hold = useSharedValue<CutHold | null>(null);
  const world = useWorld(camera);
  const [k] = useState(() => laidAt(full.w, full.h, pictureAt(Math.max(CLOSE, camera.cam.get().s))));
  const finger = useMemo(
    () =>
      ({
        ...ON_THE_PAGE,
        minDistance: 0,
        maxPointers: 1,
        onBegin: (e) => {
          "worklet";
          takes(cut, hold, { x: e.x, y: e.y });
        },
        onUpdate: (e) => {
          "worklet";
          pulls(cut, hold, { x: e.x, y: e.y });
        },
        onFinalize: () => {
          "worklet";
          hold.set(null);
        },
      }) satisfies PanGestureConfig,
    [cut, hold],
  );
  const pan = usePanGesture(finger);
  return (
    <Animated.View
      {...(camera.still ? null : { entering: FADE_IN, exiting: FADE_OUT })}
      style={StyleSheet.absoluteFill}
      testID="crop"
    >
      <GestureDetector gesture={pan}>
        <View collapsable={false} style={styles.fill}>
          <Animated.View pointerEvents="none" style={[HOLDER, world]}>
            <Placed at={full} k={k} lift={null}>
              <LaidOut w={full.w} h={full.h} k={k}>
                {asset ? (
                  <Image
                    source={picture(asset)}
                    recyclingKey={asset}
                    contentFit="fill"
                    style={StyleSheet.absoluteFill}
                    accessible={false}
                  />
                ) : null}
              </LaidOut>
            </Placed>
          </Animated.View>
          {SIDES.map((side) => (
            <Strip key={`out ${side}`} of="out" side={side} cut={cut} color={withAlpha(c.bg, 1 - SEEN)} />
          ))}
          {SIDES.map((side) => (
            <Strip key={`line ${side}`} of="line" side={side} cut={cut} color={c.ink} />
          ))}
          {CORNERS.map(([across, down]) => (
            <Corner key={`${across} ${down}`} across={across} down={down} cut={cut} color={c.ink} />
          ))}
          <Middle across={-1} cut={cut} />
          <Middle across={1} cut={cut} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

interface PieceProps {
  cut: Cut;
  color: string;
}

/** What goes at one side of the window, or its line there: a point of a colour, stretched. */
function Strip({ of, side, cut: { full, kept, camera }, color }: PieceProps & { of: "out" | "line"; side: Side }) {
  const { cam } = camera;
  const there = useAnimatedStyle(() => {
    const now = cam.get();
    const at = edgesOf(cropWindow(full, kept.get()), now);
    const { x, y, w, h } = of === "out" ? outAt(side, edgesOf(full, now), at) : lineAt(side, at, crisp(LINE));
    return { transform: [{ translateX: x }, { translateY: y }, { scaleX: w }, { scaleY: h }] };
  }, [of, side, full, kept, cam]);
  return <Animated.View pointerEvents="none" style={[styles.point, { backgroundColor: color }, there]} />;
}

/** A corner, where a finger takes two sides at once. */
function Corner({ across, down, cut: { full, kept, camera }, color }: PieceProps & { across: -1 | 1; down: -1 | 1 }) {
  const { cam } = camera;
  const there = useAnimatedStyle(() => {
    const { x, y } = cornerAt(across, down, edgesOf(cropWindow(full, kept.get()), cam.get()));
    return { transform: [{ translateX: x }, { translateY: y }] };
  }, [across, down, full, kept, cam]);
  const paint = { backgroundColor: color };
  return (
    <Animated.View pointerEvents="none" style={[styles.corner, there]}>
      <View style={[styles.along, paint, down < 0 ? styles.top : styles.bottom]} />
      <View style={[styles.up, paint, across < 0 ? styles.left : styles.right]} />
      <EdgeGrip reach={REACH - CORNER.long / 2} />
    </Animated.View>
  );
}

/** Of a side of the screen Android's way back leaves alone 200 points: two corners, and as much of the line's middle. */
const MIDDLE = 200 - 2 * 2 * REACH;

/** The middle of the window's left or right line, where a finger that takes it isn't on its way back. */
function Middle({ across, cut: { full, kept, camera } }: Pick<PieceProps, "cut"> & { across: -1 | 1 }) {
  const { cam } = camera;
  const there = useAnimatedStyle(() => {
    const { left, top, right, bottom } = edgesOf(cropWindow(full, kept.get()), cam.get());
    const x = across < 0 ? left : right;
    return { transform: [{ translateX: x - REACH }, { translateY: (top + bottom - MIDDLE) / 2 }] };
  }, [across, full, kept, cam]);
  return (
    <Animated.View pointerEvents="none" style={[styles.middle, there]}>
      <EdgeGrip />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  point: { position: "absolute", left: 0, top: 0, width: 1, height: 1, transformOrigin: "left top" },
  corner: { position: "absolute", left: 0, top: 0, width: CORNER.long, height: CORNER.long },
  middle: { position: "absolute", left: 0, top: 0, width: 2 * REACH, height: MIDDLE },
  along: { position: "absolute", left: 0, right: 0, height: CORNER.thick },
  up: { position: "absolute", top: 0, bottom: 0, width: CORNER.thick },
  top: { top: 0 },
  bottom: { bottom: 0 },
  left: { left: 0 },
  right: { right: 0 },
});
