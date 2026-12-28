import { describe, expect, test } from "bun:test";
import { afterLetGo, draggedBy, type LetGo } from "../src/ui/scroll-physics";

/** Every hundredth of a second from the moment it is let go of until it rests. */
function way(go: LetGo, os: "ios" | "android") {
  const places: number[] = [];
  for (let i = 0; i < 1000; i++) {
    const { at, over } = afterLetGo(go, i / 100, os);
    places.push(at);
    if (over) return places;
  }
  throw new Error("it never rests");
}
const LONG = { low: 0, high: 100_000 };
const rises = (places: number[]) => places.every((p, i) => i === 0 || p >= (places[i - 1] as number));

describe("what scrolls on a camera of its own goes on as the system's lists do (ADR 0339)", () => {
  test("on an iPhone as far as a list let go of at that speed, slowing down all the way", () => {
    const places = way({ from: 500, velocity: 1000, ...LONG }, "ios");
    // A list's normal deceleration takes 1000 points a second 499.5 points on.
    expect(places.at(-1)).toBeCloseTo(999.5, 0);
    expect(rises(places)).toBe(true);
    const back = way({ from: 5000, velocity: -1000, ...LONG }, "ios");
    expect(back.at(-1)).toBeCloseTo(4500.5, 0);
  });

  test("on an iPhone past its end a little, and back to it without swinging over", () => {
    const places = way({ from: 100, velocity: -2000, ...LONG }, "ios");
    expect(places.at(-1)).toBe(0);
    const farthest = Math.min(...places);
    expect(farthest).toBeLessThan(-20);
    expect(farthest).toBeGreaterThan(-120);
    expect(rises(places.slice(places.indexOf(farthest)))).toBe(true);
    // Let go of past its end, it comes back at once.
    const held = way({ from: -80, velocity: 0, ...LONG }, "ios");
    expect([held[0], held.at(-1), rises(held)]).toEqual([-80, 0, true]);
    expect(held.length).toBeLessThan(120);
  });

  test("on Android as a fling does, and it stops at its end", () => {
    const places = way({ from: 500, velocity: 3000, ...LONG }, "android");
    // What OverScroller answers for 3000 dp a second: 1309 dp in 1.25 s.
    expect(places.at(-1)).toBeCloseTo(1809, -1);
    expect(places.length).toBe(126);
    expect(rises(places)).toBe(true);
    const ends = way({ from: 100, velocity: -3000, ...LONG }, "android");
    expect([ends.at(-1), Math.min(...ends)]).toEqual([0, 0]);
    // Too slow to be a fling: it stays where it was let go of.
    expect(way({ from: 500, velocity: 30, ...LONG }, "android")).toEqual([500]);
  });

  test("under a finger it goes with it, and past an end an iPhone's gives way less and less", () => {
    const ends = { low: 0, high: 1000, screen: 600 };
    expect(draggedBy(400, -30, ends, "ios")).toBe(370);
    let at = 0;
    const steps: number[] = [];
    for (let i = 0; i < 100; i++) {
      const to = draggedBy(at, -20, ends, "ios");
      steps.push(at - to);
      at = to;
    }
    expect(steps[0]).toBeCloseTo(11);
    expect(steps.every((s, i) => i === 0 || s <= (steps[i - 1] as number))).toBe(true);
    expect(at).toBeGreaterThan(-600);
    expect(draggedBy(0, -20, ends, "android")).toBe(0);
    expect(draggedBy(990, 20, ends, "android")).toBe(1000);
  });
});
