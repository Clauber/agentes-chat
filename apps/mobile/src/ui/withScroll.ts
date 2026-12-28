import { type AnimationObject, defineAnimation } from "react-native-reanimated";
import { afterLetGo } from "./scroll-physics";
import { os } from "./Text";

/** The camera's coordinate, on its way since a finger let go of it. */
interface Scrolling extends AnimationObject<number> {
  from: number;
  since: number;
}

/**
 * A coordinate of a camera going on by itself once a finger lets go of it, as the system's own lists do
 * (`afterLetGo`): `low` and `high` are the ends it stays between, in its own units, of which each is `per` points on
 * screen; `velocity` is the finger's, in points a second. As those lists, it moves with Reduce Motion too.
 */
export function withScroll(
  { velocity, low, high, per }: { velocity: number; low: number; high: number; per: number },
  callback?: (finished?: boolean) => void,
): number {
  "worklet";
  return defineAnimation<Scrolling>(0, () => {
    "worklet";
    return {
      from: 0,
      since: 0,
      current: 0,
      onStart: (scrolling: Scrolling, value: number, now: number) => {
        scrolling.from = value * per;
        scrolling.since = now;
        scrolling.current = value;
      },
      onFrame: (scrolling: Scrolling, now: number) => {
        // The frame it starts in may be told as a little earlier than the finger that let go.
        if (now < scrolling.since) scrolling.since = now;
        const go = { from: scrolling.from, velocity, low: low * per, high: high * per };
        const { at, over } = afterLetGo(go, (now - scrolling.since) / 1000, os);
        scrolling.current = at / per;
        return over;
      },
      callback,
      reduceMotion: false,
    } as unknown as Scrolling;
  }) as unknown as number;
}
