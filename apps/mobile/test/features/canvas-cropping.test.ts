import { describe, expect, test } from "bun:test";
import type { SharedValue } from "react-native-reanimated";
import type { Cam, Pt } from "../../src/features/live-files/canvas/camera";
import {
  type CutHold,
  lineAt,
  outAt,
  pulls,
  type Side,
  takenBy,
  takes,
  WHOLE,
} from "../../src/features/live-files/canvas/cropping";

/** A value of the UI thread, as a finger's worklets read and set it. */
function shared<T>(value: T) {
  let now = value;
  const set = (next: T) => {
    now = next;
  };
  return { get: () => now, set } as unknown as SharedValue<T>;
}

test("a finger takes the window by a corner, by a side, or whole, and beside it nothing", () => {
  const window = { x: 100, y: 200, w: 200, h: 100 };
  const taken = (x: number, y: number) => takenBy({ x, y }, window);
  expect([taken(95, 195), taken(310, 310)]).toEqual([{ sides: [-1, -1] }, { sides: [1, 1] }]);
  expect([taken(90, 250), taken(200, 195)]).toEqual([{ sides: [-1, 0] }, { sides: [0, -1] }]);
  expect(taken(200, 250)).toEqual({ sides: null });
  expect([taken(60, 250), taken(200, 340)]).toEqual([null, null]);
  // The smallest one can still be moved by its middle.
  expect(takenBy({ x: 116, y: 216 }, { x: 100, y: 200, w: 32, h: 32 })).toEqual({ sides: null });
});

describe("cutting a picture", () => {
  const full = { x: 0, y: 0, w: 400, h: 200 };
  const cam = (s: number): Cam => ({ x: -10, y: -20, s });

  /** What the window is over after a finger that landed at `from` went to `to` (points). */
  const cuts = (from: Pt, to: Pt, s = 1, part = WHOLE) => {
    const cut = { full, kept: shared(part), camera: { cam: shared(cam(s)) } as never };
    const hold = shared<CutHold | null>(null);
    takes(cut, hold, from);
    pulls(cut, hold, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    pulls(cut, hold, to);
    return cut.kept.get();
  };

  test("its side goes with the finger, as far on the picture as on the screen, whatever the zoom", () => {
    expect(cuts({ x: 10, y: 120 }, { x: 110, y: 160 })).toEqual({ x: 0.25, y: 0, w: 0.75, h: 1 });
    expect(cuts({ x: 20, y: 240 }, { x: 120, y: 240 }, 2)).toEqual({ x: 0.125, y: 0, w: 0.875, h: 1 });
  });

  test("two sides never come nearer than two fingertips on the screen", () => {
    const { w, h } = cuts({ x: 10, y: 20 }, { x: 900, y: 900 }, 0.5);
    expect([w * full.w * 0.5, h * full.h * 0.5]).toEqual([32, 32]);
  });

  test("a finger beside the picture changes nothing", () => {
    expect(cuts({ x: 210, y: 400 }, { x: 300, y: 100 })).toBe(WHOLE);
  });

  test("what goes and the window's lines meet with no gap between them", () => {
    const window = { left: 40, top: 52, right: 210, bottom: 180 };
    const out = (side: Side) => outAt(side, { left: 10, top: 20, right: 300, bottom: 220 }, window);
    const [left, top, right, bottom] = [out("left"), out("top"), out("right"), out("bottom")];
    // The two at its sides go from the one over it to the one under it.
    expect([left.y, right.y]).toEqual([top.y + top.h, top.y + top.h]);
    expect([left.y + left.h, right.y + right.h]).toEqual([bottom.y, bottom.y]);
    const line = lineAt("left", window, 2);
    expect(line.x + line.w).toBe(left.x + left.w);
  });
});
