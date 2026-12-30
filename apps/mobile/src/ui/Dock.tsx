import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DOCK, dockCorner, dockLift, footGround, footOver } from "./dock-shape";
import { composerGlass } from "./field-surface";
import { liquidHere, useShown } from "./Glass";
import { GlassShape } from "./GlassShape";
import { useContentWidth, usePane, useReadableSide } from "./pane";
import { FootGround } from "./TabFoot";
import { os } from "./Text";
import { ToastAnchorInView } from "./Toast";
import { useFoldRoom } from "./TwoPane";
import { motion, useTheme } from "./theme";
import { LEAVES, Rises } from "./useFieldSurface";
import { useLeaving } from "./useLeaving";

export interface DockShape {
  /** Names it: under the same name the glass only grows with what it holds, under another it turns into this one. */
  key: string;
  height: number;
  /** How far from the screen's sides (the page's own, by default). */
  side?: number | undefined;
  /** Its words have a ground of their own in the glass (`dockVeil`), over a plain page too. */
  veiled?: boolean | undefined;
  /** What it holds, laid out once at this shape's own size, whatever the glass measures on its way to it. */
  content: ReactNode;
}

/**
 * The one glass that floats at the foot of a page (ADR 0339), in place of a bar over a bar: the page says its shape and
 * it turns from one into the next where it stands, what it says changing as it goes. It rides the keyboard of any field
 * of the page, its own or the page's. On iOS 26 it is the system's Liquid Glass; elsewhere the lifted fill of the
 * search's field at the tabs' foot, whose place it takes, so from a place into a page the glass never moves. A page with
 * nothing to do there says no shape: the glass leaves, and rises again once there is something.
 *
 * `ground`: what scrolls under it dissolves into the page's color before it. `null` over a drawing that runs to the
 * screen's edges, whatever it holds: its words then have a ground of their own in the glass (`dockVeil`). `bright`: what
 * goes by under it is light whatever the theme (a PDF's pages, slides), so in the dark they have that ground too. Place
 * it last in the page, which keeps `dockRoom` at its own end.
 */
export function Dock({ shape, ground, bright = false }: { shape: DockShape | null; ground?: null; bright?: boolean }) {
  const { reducedMotion } = useTheme();
  const { shown, leaving } = useLeaving(shape, reducedMotion ? 0 : motion.fast);
  // The one a page opens with just stands there.
  const [there, setThere] = useState(true);
  if (there && !shape) setThere(false);
  return shown ? <Floating shape={shown} on={!leaving} there={there} ground={ground} bright={bright} /> : null;
}

/** The glass itself, for as long as it is on screen: `on` until it leaves, `there` if its page opened with it. */
function Floating({
  shape,
  on,
  there,
  ground,
  bright,
}: {
  shape: DockShape;
  on: boolean;
  there: boolean;
  ground: null | undefined;
  bright: boolean;
}) {
  const theme = useTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const below = usePane()?.below ?? 0;
  const width = useContentWidth();
  const edge = (shape.side ?? DOCK.side) + useReadableSide();
  const fold = useFoldRoom();
  const left = edge + (fold?.left ?? 0);
  const right = edge + (fold?.right ?? 0);
  const glass = composerGlass(liquidHere, theme);
  const rest = footOver(os, insets.bottom);
  const lift = useFootRide(rest, below);
  const rides = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }), [lift]);
  const top = rest + DOCK.height;
  const bar = useMemo(() => ({ lift, ground: footGround(top, glass) }), [lift, top, glass]);
  const shown = useShown(on, there);
  return (
    <>
      {ground === null ? null : (
        <Fades on={shown}>
          <FootGround bar={bar} color={colors.bg} />
        </Fades>
      )}
      <Animated.View pointerEvents={on ? "box-none" : "none"} style={[StyleSheet.absoluteFill, rides]}>
        {/* No glass is drawn under an opacity: one that has it comes and goes by itself, and what it says over it. */}
        <Fades on={on || glass}>
          <Rises glass={glass} there={there} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            <GlassShape
              name={shape.key}
              box={{ left, right, bottom: rest, height: shape.height, corner: dockCorner(shape.height) }}
              width={width}
              glass={glass}
              on={on}
              there={there}
              veiled={ground === null || shape.veiled === true || (bright && theme.scheme === "dark")}
            >
              {shape.content}
            </GlassShape>
          </Rises>
        </Fades>
      </Animated.View>
      {Platform.OS === "android" && on ? (
        <ToastAnchorInView height={rest + shape.height} ridesKeyboard keyboardLift={rest - DOCK.keys.gap + below} />
      ) : null}
    </>
  );
}

/** A layer as large as the page, whole while `on` and faded out of sight after it. */
function Fades({ on, children }: { on: boolean; children: ReactNode }) {
  const { reducedMotion } = useTheme();
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, reducedMotion ? null : LEAVES, { opacity: on ? 1 : 0 }]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * How much of its page's foot the glass takes while it is `height` tall (0: there is none), the keyboard under it too:
 * what a page that moves by a camera of its own (a sheet, a drawing) keeps clear of. One that scrolls keeps `dockRoom`
 * at its end.
 */
export function useDockRoom(height: number): SharedValue<number> {
  const rest = footOver(os, useSafeAreaInsets().bottom);
  const lift = useFootRide(rest, usePane()?.below ?? 0);
  return useDerivedValue(() => rest + lift.get() + height + DOCK.air, [rest, lift, height]);
}

/**
 * How far what floats at a page's foot (`rest` over the screen's edge) stands over its place, as the keyboard goes.
 * Whose keyboard it is is settled while it is down: the page's in front. So a page that has another over it by the time
 * one comes up keeps its glass at its foot, and one that comes back while the other's keyboard still leaves doesn't jump
 * to meet it. `below`: how far the page's own edge is over the window's (a pane's). `bar`: what stands on the keyboard
 * itself (a form's ‹ › on iOS), which comes and goes with it.
 */
export function useFootRide(rest: number, below: number, bar = 0): SharedValue<number> {
  const { height, progress } = useReanimatedKeyboardAnimation();
  const focused = useIsFocused();
  const front = useSharedValue(focused);
  const mine = useSharedValue(focused);
  useEffect(() => front.set(focused), [focused, front]);
  useAnimatedReaction(
    () => (height.get() === 0 ? front.get() : null),
    (now) => {
      if (now !== null) mine.set(now);
    },
    [height, front, mine],
  );
  return useDerivedValue(
    () => (mine.get() ? dockLift(bar * progress.get() - height.get() - below, rest) : 0),
    [height, progress, mine, below, rest, bar],
  );
}
