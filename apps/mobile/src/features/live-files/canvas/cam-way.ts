import { type AnimationObject, defineAnimation } from "react-native-reanimated";
import { afterLetGo } from "@/ui/scroll-physics";
import { os } from "@/ui/Text";
import { betweenCams, type Cam, type Pt, panBy } from "./camera";

/**
 * How a camera whose place and zoom are one value moves by itself: thrown by a finger at that speed (points a second),
 * between its ends where it has any, evenly at that speed for as long as something keeps it going, or sent somewhere.
 */
export type CamWay = { thrown: Pt; low?: Pt; high?: Pt } | { steady: Pt } | { to: Cam; lasts: number };

/** One axis of it as it is thrown, in points. */
function flies(
  from: number,
  velocity: number,
  low: number | undefined,
  high: number | undefined,
  s: number,
  ms: number,
) {
  "worklet";
  const ends = {
    low: low === undefined ? Number.NEGATIVE_INFINITY : low * s,
    high: high === undefined ? Number.POSITIVE_INFINITY : high * s,
  };
  const { at, over } = afterLetGo({ from: from * s, velocity: -velocity, ...ends }, ms / 1000, os);
  return { at: at / s, over };
}

/** Where it is on its way `ms` after it left, and whether it is there. */
export function along(from: Cam, way: CamWay, ms: number): { at: Cam; over: boolean } {
  "worklet";
  if ("thrown" in way) {
    const { thrown, low, high } = way;
    const x = flies(from.x, thrown.x, low?.x, high?.x, from.s, ms);
    const y = flies(from.y, thrown.y, low?.y, high?.y, from.s, ms);
    return { at: { x: x.at, y: y.at, s: from.s }, over: x.over && y.over };
  }
  if ("steady" in way) return { at: panBy(from, (way.steady.x * ms) / 1000, (way.steady.y * ms) / 1000), over: false };
  const left = 1 - Math.min(1, ms / way.lasts);
  // It answers at once and comes to rest softly.
  return left <= 0 ? { at: way.to, over: true } : { at: betweenCams(from, way.to, 1 - left ** 3), over: false };
}

/** Where it comes to rest on that way. */
export const restsAt = (from: Cam, way: CamWay): Cam => {
  "worklet";
  return along(from, way, 60_000).at;
};

interface Moving extends AnimationObject {
  from: Cam;
  since: number;
}

/** The camera's value on such a way, from wherever it is as it is given to it. */
export function withWay(way: CamWay): Cam {
  "worklet";
  return defineAnimation<Moving>(0 as never, () => {
    "worklet";
    return {
      // Its value is one whole thing: taken as it is, not key by key as the library's own animations take an object.
      isHigherOrder: true,
      since: 0,
      onStart: (moving: Moving, from: Cam, now: number) => {
        moving.from = from;
        moving.since = now;
        moving.current = { ...from };
      },
      onFrame: (moving: Moving, now: number) => {
        // The frame it starts in may be told as a little earlier than the finger that let go.
        if (now < moving.since) moving.since = now;
        const { at, over } = along(moving.from, way, now - moving.since);
        moving.current = { ...at };
        return over;
      },
    } as unknown as Moving;
  }) as unknown as Cam;
}

/** The least and the most a way across the plane lasts (ms). */
const SHORT = 260;
const LONG = 520;

/** The way to `to`: the farther it is, in screens of `w` by `h` points, the longer it takes. */
export function wayTo(from: Cam, to: Cam, w: number, h: number): CamWay {
  "worklet";
  const far = Math.hypot((to.x - from.x) / w, (to.y - from.y) / h) * Math.min(from.s, to.s);
  return { to, lasts: Math.min(LONG, SHORT + 90 * (far + Math.abs(Math.log(to.s / from.s)))) };
}
