import type { LiveRoom } from "@agenteschat/client";
import type { PeerUser } from "@agenteschat/live/awareness";
import type { ImageSource } from "expo-image";
import { type ComponentProps, startTransition, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { LayoutAnimationConfig, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { haptics } from "@/ui";
import { touchHeld, touchLanded } from "@/ui/touched";
import { useLatest } from "../../shared/parts";
import { HOLDER } from "../shared/holder";
import type { TalkPin } from "../talk/logic";
import { BoardThings } from "./BoardThings";
import { type Laid, laidFor } from "./board";
import { type Cam, type Frame, overlaps, type Pt, toWorld, type WBox } from "./camera";
import { NOTHING, ringsOf } from "./hand";
import { type ArrowStyle, Ink, useBending } from "./Ink";
import type { PenStyle } from "./logic";
import { PinMark, RingMark, SectionName } from "./Marks";
import { OthersPicks, OthersPointers } from "./Others";
import { useWorld } from "./Placed";
import { frameOf, type PlaneCamera, resizes } from "./plane-camera";
import { type PlaneTells, type PlaneTool, usePlaneTouch } from "./plane-touch";
import { isNamed, type Under, underTap } from "./press";
import { useHand } from "./useHand";
import { useLines } from "./useLines";
import { type Hears, usePlaneGestures } from "./usePlaneGestures";

/** Where a finger tapped or rested: what is under it, and the place itself in the world. */
export interface Press {
  under: Under;
  at: Pt;
}

interface PlaneProps extends Omit<Parameters<typeof useLines>[0], "touch"> {
  room: LiveRoom;
  camera: PlaneCamera;
  chosen: readonly string[];
  /** Whether a finger moves and stretches what is chosen. */
  free: boolean;
  tool: PlaneTool;
  pen: PenStyle;
  arrow: ArrowStyle;
  pins: readonly TalkPin[];
  picture: (asset: string) => ImageSource;
  me: PeerUser | null;
  /** How a screen reader finds it. */
  told?: ComponentProps<typeof View> | null;
  /** `twice`: the second of two quick taps on the plane itself, at one place. */
  onTap: (press: Press, twice: boolean) => void;
  onHold: (press: Press) => void;
  /** The person moves the view by themselves. */
  onMoved: () => void;
  onDrop: (ids: readonly string[], by: Pt) => boolean;
  onStretch: (id: string, box: WBox) => void;
}

/** Two taps this close in time (ms) and place (points) are one double tap. */
const TWICE_MS = 300;
const TWICE_NEAR = 32;

/**
 * A canvas on the phone (ADR 0196 §2, ADR 0339): everything on it, over the page's `Ground`, and what a finger does
 * there. One finger moves the plane, or what is chosen when it lands on it; two always move and zoom it; with the pen or an arrow one
 * draws. All of that is the UI thread's: React draws a thing when the thing changes, and what comes into sight.
 */
export function Plane({
  room,
  view: file,
  camera,
  chosen,
  free,
  tool,
  pen,
  arrow,
  pins,
  picture,
  me,
  told = null,
  onTap,
  onHold,
  onMoved,
  onDrop,
  onStretch,
  onStroke,
  onArrow,
}: PlaneProps) {
  const laid = useLaid(camera);
  const world = useWorld(camera);
  const { touch, travel } = usePlaneTouch(camera, tool);
  const hand = useHand({ touch, travel, view: file, chosen, free, onDrop, onStretch });
  const { view, lift, carried, rings } = hand;
  const { shows, veil } = useBending(touch, travel);
  const lines = useLines({ touch, view: file, onStroke, onArrow });

  const draws = tool === "pen" || tool === "arrow";
  const last = useRef<{ when: number; p: Pt } | null>(null);
  const tapped = useLatest<Parameters<Hears>, void>((p: Pt, cam: Cam, frame: Frame) => {
    const at = toWorld(p, cam);
    if (draws) {
      // A tap with the pen is a dot.
      if (tool === "pen") onStroke([at.x, at.y], cam.s);
      return;
    }
    const under = underTap(p, cam, frame, file, pins);
    const now = Date.now();
    const { when = 0, p: there = p } = last.current ?? {};
    const twice = !under && now - when < TWICE_MS && Math.hypot(p.x - there.x, p.y - there.y) < TWICE_NEAR;
    last.current = under || twice ? null : { when: now, p };
    onTap({ under, at }, twice);
  });
  const held = useLatest<Parameters<Hears>, void>((p: Pt, cam: Cam, frame: Frame) => {
    haptics.medium();
    touchHeld();
    onHold({ under: underTap(p, cam, frame, file, pins), at: toWorld(p, cam) });
  });
  const moved = useLatest(() => {
    lines.lets();
    onMoved();
  });
  const lifted = useLatest(() => haptics.light());
  const { drops, pulled, stretches } = hand;
  const { drew, aims, tied } = lines;
  const tells = useMemo<PlaneTells>(
    () => ({ moved, lifted, dropped: drops, pulled, stretched: stretches, drew, aims, tied }),
    [moved, lifted, drops, pulled, stretches, drew, aims, tied],
  );
  const gestures = usePlaneGestures(touch, tells, { draws, tapped, held });

  const measured = ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
    scheduleOnUI(resizes, camera, { width: layout.width, height: layout.height });

  const { k } = laid;
  const { zoom } = camera;
  const names = useMemo(
    () => view.list.filter((one) => one.type === "frame" && !one.hidden && isNamed(one, k) && overlaps(one, laid.box)),
    [view, laid, k],
  );
  const aimed = useMemo(() => lines.on.flatMap((id) => ringsOf([id], file, NOTHING)), [lines.on, file]);
  return (
    // What it holds grows its menu from the finger: this one stands still, whatever moves under it.
    <View {...told} style={styles.fill} onLayout={measured} onTouchStart={touchLanded}>
      <GestureDetector gesture={gestures}>
        <View collapsable={false} style={styles.fill}>
          <Animated.View pointerEvents="none" style={[HOLDER, world]}>
            <BoardThings view={view} laid={laid} carried={carried} lift={lift} veil={veil} picture={picture} me={me} />
          </Animated.View>
          {draws || carried.bent.length > 0 ? (
            <Ink
              touch={touch}
              travel={travel}
              camera={camera}
              pen={pen}
              arrow={arrow}
              aimed={lines.aimed}
              bent={carried.bent}
              shows={shows}
            />
          ) : null}
          <Animated.View pointerEvents="none" style={[HOLDER, world]}>
            <LayoutAnimationConfig key={k} skipEntering>
              <View collapsable={false} style={HOLDER}>
                {names.map((one) => (
                  <SectionName
                    key={one.id}
                    shape={one}
                    k={k}
                    zoom={zoom}
                    lift={carried.along.has(one.id) ? lift : null}
                  />
                ))}
                <OthersPicks room={room} view={view} k={k} camera={camera} />
                {aimed.map((ring) => (
                  <RingMark key={`aimed ${ring.key}`} ring={ring} k={k} zoom={zoom} lift={null} veil={null} />
                ))}
                {rings.map((ring) => (
                  <RingMark key={ring.key} ring={ring} k={k} zoom={zoom} lift={lift} veil={veil} handle={hand.pulls} />
                ))}
                {pins.map(({ messageId, at, author }) => (
                  <PinMark key={messageId} x={at.x} y={at.y} k={k} zoom={zoom} author={author} />
                ))}
              </View>
            </LayoutAnimationConfig>
          </Animated.View>
          <OthersPointers room={room} camera={camera} />
        </View>
      </GestureDetector>
    </View>
  );
}

/** What of the world is laid out, and at what size: a step behind the finger, which moves what is there already. */
function useLaid(camera: PlaneCamera): Laid {
  const { cam, rest } = camera;
  const [laid, setLaid] = useState(() => laidFor(null, cam.get(), rest.get(), frameOf(camera)));
  const now = useSharedValue(laid);
  const lays = useLatest((next: Laid) => startTransition(() => setLaid(next)));
  useAnimatedReaction(
    () => laidFor(now.get(), cam.get(), rest.get(), frameOf(camera)),
    (next) => {
      if (next === now.get()) return;
      now.set(next);
      scheduleOnRN(lays, next);
    },
    [now, cam, rest, camera, lays],
  );
  return laid;
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
});
