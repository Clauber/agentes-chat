import { describe, expect, test } from "bun:test";
import { heldWithin, type Laid, laidOut, movedTo, offsetsOf } from "../src/ui/reorder";

/** Rows of their own heights, and where each is seen once it is moved from where it is laid out. */
const HEIGHTS = { ana: 40, bia: 60, caio: 80, duda: 50 };
const LAID = ["ana", "bia", "caio", "duda"];
const seen = (order: readonly string[], laid: readonly string[] = LAID) => {
  const off = offsetsOf(order, laid, HEIGHTS);
  let top = 0;
  const places = laid.map((row) => {
    const at = { row, from: top + (off[row] ?? 0) };
    top += HEIGHTS[row as keyof typeof HEIGHTS];
    return at;
  });
  return places.sort((a, b) => a.from - b.from);
};

describe("a list one reorders", () => {
  test("each row is seen where it reads, one after the other, wherever it is laid out", () => {
    expect(seen(LAID).map((one) => one.from)).toEqual([0, 40, 100, 180]);
    expect(seen(movedTo(LAID, 0, 2))).toEqual([
      { row: "bia", from: 0 },
      { row: "caio", from: 60 },
      { row: "ana", from: 140 },
      { row: "duda", from: 180 },
    ]);
    expect(seen(movedTo(LAID, 3, 1)).map((one) => one.row)).toEqual(["ana", "duda", "bia", "caio"]);
  });

  test("a row held goes no further than the places it may take", () => {
    const three = [40, 60, 80];
    expect(heldWithin(three, 1, 30)).toBe(30);
    expect(heldWithin(three, 1, 400)).toBe(80);
    expect(heldWithin(three, 1, -400)).toBe(-40);
    expect(heldWithin(three, 2, 12)).toBe(0);
  });

  test("a new order moves the rows and lays none of them out again", () => {
    const first: Laid = { laid: LAID, read: LAID, era: 0 };
    const order = movedTo(LAID, 0, 3);
    expect(laidOut(first, order, false)).toEqual({ laid: LAID, read: order, era: 0 });
    // A screen reader reads the rows as they are laid out.
    expect(laidOut(first, order, true)).toEqual({ laid: order, read: order, era: 0 });
  });

  test("rows that came or went are laid out as they read, and start again only if some stood elsewhere", () => {
    const first: Laid = { laid: LAID, read: LAID, era: 0 };
    const fewer = ["ana", "caio", "duda"];
    expect(laidOut(first, fewer, false)).toEqual({ laid: fewer, read: fewer, era: 0 });
    const moved = laidOut(first, movedTo(LAID, 0, 3), false);
    const without = ["bia", "duda", "ana"];
    expect(laidOut(moved, without, false)).toEqual({ laid: without, read: without, era: 1 });
  });
});
