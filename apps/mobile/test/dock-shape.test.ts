import { expect, test } from "bun:test";
import { DOCK, dockCorner, dockLift, footOver } from "../src/ui/dock-shape";

// The one glass at the foot of a page (ADR 0339).

const PHONES = [
  ["ios", 34],
  ["ios", 0],
  ["android", 24],
  ["android", 48],
  ["android", 0],
] as const;

test("a keyboard moves it only once the keys come near, then it keeps the same gap from them all the way", () => {
  for (const [os, inset] of PHONES) {
    const rest = footOver(os, inset);
    for (const keys of [0, rest - DOCK.keys.gap]) expect(dockLift(keys, rest)).toBe(0);
    for (const keys of [rest, 120, 336]) expect(rest + dockLift(keys, rest) - keys).toBe(DOCK.keys.gap);
  }
});

test("its ends are round while it holds a line, and only its corners once it holds more", () => {
  expect([48, 52, 104, 180].map(dockCorner)).toEqual([24, 26, 27, 27]);
});
