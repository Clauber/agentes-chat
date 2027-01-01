import { describe, expect, test } from "bun:test";
import {
  asksMore,
  type ColumnsNow,
  canPart,
  columnsOf,
  landsAt,
  listInSight,
  type Parted,
  pageAddress,
  readLists,
  routeAddress,
  standsOf,
} from "../src/features/columns/logic";
import { readableSide } from "../src/ui/readable";
import { foldInside } from "../src/ui/window-shape";

/** A window with nothing at its sides and no fold dividing it. */
const window = { wide: true, height: 669, left: 0, right: 0, fold: null };
/** The iPhone Duo open: upright, and on its side with the clock at its right. */
const UPRIGHT = { ...window, width: 669, height: 951 };
const SIDE = { ...window, width: 951, right: 84 };
const parted = (of: Parameters<typeof columnsOf>[0]) => {
  const shape = columnsOf(of);
  expect(shape.kind).not.toBe("one");
  return shape as Parted;
};
const AS_IT_COMES = { size: null, away: false };

describe("a large window in columns (ADR 0212)", () => {
  test("a phone's window shows one thing at a time, the iPhone Duo's outer screen too", () => {
    expect(columnsOf({ ...window, wide: false, width: 466, height: 678 })).toEqual({ kind: "one" });
  });

  test("the iPhone Duo open is the place's alone until something is opened, and then each has its part", () => {
    for (const of of [UPRIGHT, SIDE]) {
      const shape = parted(of);
      const stands = (open: boolean) => standsOf(shape, of.width, { kept: AS_IT_COMES, open, whole: false });
      expect(stands(false).list).toBe(of.width);
      const { start, list } = stands(true);
      expect(start).toBe(list);
      expect(list).toBeGreaterThanOrEqual(284);
      // No less than a phone's own width for the page.
      expect(of.width - of.right - start).toBeGreaterThanOrEqual(368);
      // What opens next slides in where it will stand.
      expect(stands(false).start).toBe(start);
    }
  });

  test("on a tablet there is room for both always: the list a phone's width at most", () => {
    for (const of of [
      { ...window, width: 1366, height: 1024 },
      { ...window, width: 1024, height: 1366 },
      { ...window, width: 1133, height: 744 },
    ]) {
      const shape = parted(of);
      const { start, list } = standsOf(shape, of.width, { kept: AS_IT_COMES, open: false, whole: false });
      expect(start).toBe(list);
      expect(list).toBeLessThanOrEqual(380);
      expect(of.width - start).toBeGreaterThanOrEqual(560);
    }
  });

  test("what the system keeps at the window's sides is no room for either: the list's column goes under it", () => {
    expect(parted({ ...SIDE, right: 0, left: 84 }).list).toBe(84 + parted(SIDE).list);
  });

  test("the list keeps the width it was given, as far as both have room, and put away the page has it all", () => {
    const shape = parted(SIDE);
    const stands = (size: number, away = false, whole = false) =>
      standsOf(shape, 951, { kept: { size, away }, open: true, whole });
    expect(stands(420)).toEqual({ start: 420, list: 420 });
    expect(stands(90).list).toBe(shape.least);
    expect(stands(900).list).toBe(shape.most);
    expect(stands(420, true).start).toBe(0);
    // Under a picture shown whole it waits as it was.
    expect(stands(420, false, true)).toEqual({ start: 0, list: 420 });
  });

  test("folded like a book, each side has its own half, nothing sits in the fold and nobody drags it", () => {
    const fold = { x: 452, width: 48 };
    const book = parted({ ...window, width: 951, fold });
    expect(standsOf(book, 951, { kept: { size: 300, away: true }, open: true, whole: false })).toEqual({
      start: 500,
      list: 452,
    });
    // A fold with no room for both beside it divides nothing: the columns stand as they do flat.
    expect(columnsOf({ ...UPRIGHT, fold: { x: 310, width: 48 } })).toEqual(columnsOf(UPRIGHT));
    expect(foldInside(951, { x: 0, width: 48 })).toBe(false);
    expect(foldInside(951, { x: 903, width: 48 })).toBe(false);
  });

  test("let go of near one side the divider puts the list away, near the other it closes the page", () => {
    for (const [of, width] of [
      [UPRIGHT, 669],
      [SIDE, 951],
    ] as const) {
      const shape = parted(of);
      const middle = (shape.least + shape.most) / 2;
      expect(landsAt(shape, width, middle)).toBe(Math.round(middle));
      expect(landsAt(shape, width, shape.least - 40)).toBe(shape.least);
      expect(landsAt(shape, width, shape.most + 40)).toBe(shape.most);
      expect(landsAt(shape, width, 20)).toBe(0);
      expect(landsAt(shape, width, width - 60)).toBeNull();
    }
  });

  const now = (over: Partial<ColumnsNow>): ColumnsNow => ({
    kind: "beside",
    way: "side",
    page: { address: "/chat/c1", key: "k1" },
    pushed: ["k1"],
    whole: false,
    leaving: null,
    taken: false,
    lists: {},
    ...over,
  });

  test("the list is in sight as it was left, always with nothing open, and never beside a picture shown whole", () => {
    const lists = { side: { size: 300, away: true } };
    expect(listInSight(now({}))).toBe(true);
    expect(listInSight(now({ lists }))).toBe(false);
    // Each way the window stands has a list of its own.
    expect(listInSight(now({ lists, way: "upright" }))).toBe(true);
    expect(listInSight(now({ lists, page: null }))).toBe(true);
    // The page on its way out uncovers it.
    expect(listInSight(now({ lists, leaving: "k1" }))).toBe(true);
    expect(listInSight(now({ whole: true }))).toBe(false);
    expect(listInSight(now({ lists, kind: "one" }))).toBe(true);
  });

  test("the lists come back as this phone kept them, and nothing else it finds there counts", () => {
    const kept = { upright: { size: 290, away: false }, side: { size: null, away: true } };
    expect(readLists(JSON.stringify(kept))).toEqual(kept);
    for (const old of [null, "1", "shown", "{", '{"upright":{"size":"wide"},"side":4}'])
      expect(readLists(old)).toEqual({});
  });

  test("an ordinary iPhone never has two columns, an iPhone Duo, a tablet and an Android phone may", () => {
    for (const [width, height] of [
      [402, 874],
      [375, 667],
      [440, 956],
    ] as const)
      expect(canPart(true, { width, height })).toBe(false);
    for (const [width, height] of [
      [466, 678],
      [951, 669],
    ] as const)
      expect(canPart(true, { width, height })).toBe(true);
    // The iPad's app on a Mac with a very wide display, and an Android phone that opens.
    expect(canPart(false, { width: 2560, height: 1080 })).toBe(true);
    expect(canPart(false, { width: 412, height: 915 })).toBe(true);
  });
});

describe("the page beside the list, by its address", () => {
  test("a route of the stack and the address that opened it are the same page, whatever says how it opened", () => {
    const chat = routeAddress({ name: "chat/[channelId]", params: { channelId: "c1", still: "1" } });
    expect(chat).toBe(pageAddress("/chat/c1"));
    expect(chat).toBe(pageAddress("/chat/c1?m=msg-9"));
    const thread = routeAddress({ name: "chat/[channelId]", params: { thread: "t1", channelId: "c1", end: "1" } });
    expect(thread).toBe(pageAddress("/chat/c1?thread=t1"));
    expect(thread).not.toBe(chat);
    expect(routeAddress({ name: "settings/index" })).toBe(pageAddress("/settings"));
  });

  test("an address that asks for a message goes there, though its page is the one open", () => {
    expect(asksMore("/chat/c1")).toBe(false);
    expect(asksMore("/chat/c1?thread=t1")).toBe(false);
    expect(asksMore("/chat/c1?thread=t1&m=msg-9")).toBe(true);
    expect(asksMore("/chat/c1?end=1")).toBe(true);
  });
});

test("a page's content keeps to a readable width, centred, on a large screen; a phone's has none to spare", () => {
  expect(readableSide(430)).toBe(0);
  expect(readableSide(1024)).toBe(152);
  expect(readableSide(1366)).toBe(323);
});
