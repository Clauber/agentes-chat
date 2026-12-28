import { type ComponentProps, type ReactNode, useLayoutEffect, useState } from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { FADE_IN } from "@/ui/entrances";
import { flat } from "@/ui/flat";
import { crisp } from "../shared/crisp";
import { HOLDER } from "../shared/holder";
import type { Pt } from "./camera";
import type { PlaneCamera } from "./plane-camera";

/*
 * How the things of a canvas stand on the plane (ADR 0339). The world is one view, moved and scaled by the camera
 * alone; in it each thing stands at its place in the world's own units, and what it is made of is laid out at the
 * plane's zoom inside. So nothing is drawn again as a finger moves the plane, and at rest all of it is sharp.
 */

/** How far a finger took what it has, in world units: all its drags together, for the choice they belong to. */
export interface Travel extends Pt {
  of: number;
}

/** What is in the person's hands: which choice it is, and how much of its way the file holds already. */
export interface Lift {
  travel: Pick<SharedValue<Travel>, "get">;
  of: number;
  dropped: Pt;
}

/** A thing's box in the world, and its turn about its middle (degrees). */
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number | undefined;
}

/** Its corner stands on a whole pixel of the screen when the plane rests at `k`, and its words with it. */
export const placed = (x: number, y: number, w: number, h: number, rot: number, k: number) => {
  "worklet";
  const left = crisp(x * k) / k;
  const top = crisp(y * k) / k;
  if (!rot) return [{ translateX: left }, { translateY: top }];
  return [
    { translateX: left + w / 2 },
    { translateY: top + h / 2 },
    { rotate: `${rot}deg` },
    { translateX: -w / 2 },
    { translateY: -h / 2 },
  ];
};

/** The world's style: a view with it holds things at their places in the world. */
export function useWorld({ cam }: PlaneCamera) {
  return useAnimatedStyle(() => {
    const { x, y, s } = cam.get();
    return { transform: [{ translateX: crisp(-x * s) }, { translateY: crisp(-y * s) }, ...flat(s)] };
  }, [cam]);
}

type MovingStyle = ComponentProps<typeof Animated.View>["style"];
type Read = Pick<SharedValue<number>, "get">;

/** One thing at its place. While it is in the person's hands it goes with the finger, in the finger's own frame. */
export function Placed({
  at: { x, y, w, h, rot = 0 },
  k,
  lift,
  veil = null,
  fresh = false,
  children,
}: {
  at: Place;
  k: number;
  lift: Lift | null;
  /** How much of it shows (0..1), while something else may be drawn in its place. */
  veil?: Read | null;
  /** It comes in softly: someone else just put it there. */
  fresh?: boolean;
  children: ReactNode;
}) {
  const [had, setHad] = useState(lift);
  if (lift && lift !== had) setHad(lift);
  const [follows, setFollows] = useState<MovingStyle>(null);
  const [hid, setHid] = useState(veil);
  if (veil && veil !== hid) setHid(veil);
  const [shows, setShows] = useState<MovingStyle>(null);
  return (
    <Animated.View
      collapsable={false}
      {...(fresh ? { entering: FADE_IN } : {})}
      style={[HOLDER, { transform: placed(x, y, w, h, rot, k) }, follows, shows]}
    >
      {had ? (
        <Follows x={x} y={y} w={w} h={h} rot={rot} k={k} lift={had} held={lift !== null} onStyle={setFollows} />
      ) : null}
      {hid ? <Shows veil={hid} on={veil !== null} onStyle={setShows} /> : null}
      {children}
    </Animated.View>
  );
}

/**
 * The way a thing goes with the finger, apart from the thing: only what was once in someone's hands has one, and
 * getting it draws nothing of the thing again. It stays for as long as the thing is there, since a view never lets go
 * of a style that moved it: at rest it says the thing's own place.
 */
function Follows({
  x,
  y,
  w,
  h,
  rot,
  k,
  lift: { travel, of, dropped },
  held,
  onStyle,
}: Required<Place> & { rot: number; k: number; lift: Lift; held: boolean; onStyle: (style: MovingStyle) => void }) {
  const { x: goneX, y: goneY } = dropped;
  const style = useAnimatedStyle(() => {
    const now = travel.get();
    const goes = held && now.of === of;
    return {
      transform: placed(x + (goes ? now.x - goneX : 0), y + (goes ? now.y - goneY : 0), w, h, rot, k),
    };
  }, [travel, of, held, goneX, goneY, x, y, w, h, rot, k]);
  // The first one is it: the same one follows whatever changes after.
  // biome-ignore lint/correctness/useExhaustiveDependencies: given once
  useLayoutEffect(() => onStyle(style), []);
  return null;
}

/** How much of a thing shows, apart from it in the same way. */
function Shows({ veil, on, onStyle }: { veil: Read; on: boolean; onStyle: (style: MovingStyle) => void }) {
  const style = useAnimatedStyle(() => ({ opacity: on ? veil.get() : 1 }), [veil, on]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: given once
  useLayoutEffect(() => onStyle(style), []);
  return null;
}

/**
 * A box of the world, `out` units larger on each side, laid out at `k` points a unit and drawn at its own size. It is
 * always a view of its own: at a zoom that asks nothing of it, React Native would take it out and put what it holds in
 * its parent, to be drawn again at the next one.
 */
export function LaidOut({
  w,
  h,
  k,
  out = 0,
  style,
  ...props
}: { w: number; h: number; k: number; out?: number } & ViewProps) {
  // Never of no size at all, as what holds others outside its box (`HOLDER`).
  const width = Math.max(1, (w + 2 * out) * k);
  const height = Math.max(0, (h + 2 * out) * k);
  const transform = [{ translateX: -out }, { translateY: -out }, ...flat(1 / k)];
  return <View collapsable={false} {...props} style={[styles.laid, { width, height, transform }, style]} />;
}

const styles = StyleSheet.create({
  laid: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
});
