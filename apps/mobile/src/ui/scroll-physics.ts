import type { OS } from "./type-scale";

/*
 * How what scrolls on a camera of its own (a sheet's cells, a drawing) goes on once a finger lets go of it, and gives
 * way past its ends: as each system's own lists do (ADR 0339). In points and seconds. Where it is depends only on how
 * long ago it was let go of, so it goes as far on a 120 Hz screen as on a 60 Hz one. Worklets.
 */

/** What was let go of: where, how fast (points a second), and the ends it stays between. */
export interface LetGo {
  from: number;
  velocity: number;
  low: number;
  high: number;
}

/** iOS: what is left of the speed after a second, as its lists' normal deceleration keeps .998 of it a millisecond. */
const SLOWS = -1000 * Math.log(0.998);
/** iOS: the pace at which it comes back from past an end, a spring that never swings over it. */
const COMES_BACK = 10;
/** Nearer than this (points) to where it is going, it is there. */
const THERE = 0.15;

function onAnIphone({ from, velocity, low, high }: LetGo, t: number): { at: number; over: boolean } {
  "worklet";
  const goes = velocity / SLOWS;
  const rest = from + goes;
  const past = from < low || from > high;
  if (!past && rest >= low && rest <= high) {
    const left = goes * Math.exp(-SLOWS * t);
    return Math.abs(left) < THERE ? { at: rest, over: true } : { at: rest - left, over: false };
  }
  const end = past ? (from < low ? low : high) : velocity < 0 ? low : high;
  // When it reaches that end, and how fast it still goes there.
  const reached = past ? 0 : -Math.log(1 - (end - from) / goes) / SLOWS;
  if (t < reached) return { at: from + goes * (1 - Math.exp(-SLOWS * t)), over: false };
  const off = past ? from - end : 0;
  const speed = velocity * Math.exp(-SLOWS * reached);
  const s = t - reached;
  const pushed = speed + COMES_BACK * off;
  const fades = Math.exp(-COMES_BACK * s);
  const still = (off + pushed * s) * fades;
  const goingOn = (pushed - COMES_BACK * (off + pushed * s)) * fades;
  if (Math.abs(still) < THERE && Math.abs(goingOn) < THERE * COMES_BACK) return { at: end, over: true };
  return { at: end + still, over: false };
}

/** Android's `OverScroller`: its friction in points a second, and how a fling slows down. */
const FRICTION = 0.015 * 9.80665 * 39.37 * 160 * 0.84;
const RATE = Math.log(0.78) / Math.log(0.9);
/** Slower than this (points a second) Android calls it no fling. */
const LEAST_FLING = 50;

/** How far along its way a fling is, a share `p` of its time gone: the curve `OverScroller` follows. */
function flung(p: number): number {
  "worklet";
  let from = 0;
  let to = 1;
  let x = p;
  for (let i = 0; i < 24; i++) {
    x = (from + to) / 2;
    if (3 * x * (1 - x) * ((1 - x) * 0.175 + x * 0.35) + x * x * x < p) from = x;
    else to = x;
  }
  return 3 * x * (1 - x) * ((1 - x) * 0.5 + x) + x * x * x;
}

function onAndroid({ from, velocity, low, high }: LetGo, t: number): { at: number; over: boolean } {
  "worklet";
  const speed = Math.abs(velocity);
  const kept = Math.max(low, Math.min(high, from));
  if (speed < LEAST_FLING) return { at: kept, over: true };
  const pull = Math.log((0.35 * speed) / FRICTION);
  const lasts = Math.exp(pull / (RATE - 1));
  const goes = FRICTION * Math.exp((RATE / (RATE - 1)) * pull);
  const at = from + Math.sign(velocity) * goes * flung(Math.min(1, t / lasts));
  if (at <= low) return { at: low, over: true };
  if (at >= high) return { at: high, over: true };
  return { at, over: t >= lasts };
}

/** Where it is `t` seconds after it was let go of, and whether it came to rest there. */
export function afterLetGo(go: LetGo, t: number, os: OS): { at: number; over: boolean } {
  "worklet";
  return os === "ios" ? onAnIphone(go, t) : onAndroid(go, t);
}

/** A finger that stood still this long (ms) before it lifted leaves what it moved where it is. */
const RESTED = 100;

/**
 * The speed at which a finger lets go, `since` it last moved: none after a rest. An iPhone tells that of its last move,
 * however long ago that was.
 */
export function thrown(velocity: number, since: number): number {
  "worklet";
  return since > RESTED ? 0 : velocity;
}

/** iOS: how much of the finger's way it goes as it passes an end, less and less from there. */
const GIVES = 0.55;

/**
 * Where a finger that moves by `by` takes it: with the finger between its ends, and past them giving way less and less
 * on an iPhone (it never goes past by as much as `screen`, the size of what shows it), not at all on Android.
 */
export function draggedBy(
  at: number,
  by: number,
  { low, high, screen }: { low: number; high: number; screen: number },
  os: OS,
): number {
  "worklet";
  const to = at + by;
  if (os !== "ios" || screen <= 0) return Math.max(low, Math.min(high, to));
  const past = at < low ? low - at : at > high ? at - high : 0;
  if (past > 0) return at + by * GIVES * (1 - Math.min(1, past / screen)) ** 2;
  if (to < low) return low + (to - low) * GIVES;
  if (to > high) return high + (to - high) * GIVES;
  return to;
}
