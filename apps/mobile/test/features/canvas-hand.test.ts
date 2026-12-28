import { describe, expect, test } from "bun:test";
import type { Cam } from "../../src/features/live-files/canvas/camera";
import {
  carriedBy,
  EMPTY_HANDED,
  type Hand,
  NOTHING,
  ringsOf,
  underFinger,
  withBox,
} from "../../src/features/live-files/canvas/hand";
import { canvasOf } from "../canvas-made";

const PHONE = { width: 400, height: 800, over: 100, under: 80 };
const HERE: Cam = { x: 0, y: 0, s: 1 };
const STILL = { of: 0, x: 0, y: 0 };

const note = (x: number, y: number, over = {}) => ({ type: "note", x, y, w: 100, h: 100, ...over }) as const;

describe("what a finger takes along on a canvas", () => {
  const { view, idOf, names } = canvasOf({
    fair: { type: "frame", name: "Fair", x: 0, y: 0, w: 400, h: 400 },
    tent: note(20, 20, { parent: "fair" }),
    lamp: note(220, 220, { parent: "fair" }),
    van: note(600, 0),
    fixed: note(600, 400, { locked: true }),
    within: { type: "arrow", from: { shape: "tent" }, to: { shape: "lamp" } },
    outside: { type: "arrow", from: { shape: "lamp" }, to: { shape: "van" } },
    loose: { type: "arrow", from: { shape: "van" }, to: { x: 900, y: 900 } },
  });
  const takes = (...chosen: string[]) => {
    const { ids, along, bent } = carriedBy(chosen.map(idOf), view);
    return {
      ids: names(ids),
      along: names(along),
      bent: bent.map(({ arrow, goes }) => `${names([arrow.id])} by its ${goes}`),
    };
  };

  test("a section goes with all that is in it and the arrows between it, one that leaves it bends", () => {
    expect(takes("fair", "tent")).toEqual({
      ids: ["fair"],
      along: ["fair", "lamp", "tent", "within"],
      bent: ["outside by its from"],
    });
  });

  test("an arrow alone goes by its loose end only", () => {
    expect(takes("loose")).toEqual({ ids: ["loose"], along: [], bent: ["loose by its to"] });
    expect(takes("loose", "van")).toMatchObject({ along: ["loose", "van"], bent: ["outside by its to"] });
  });

  test("what is locked stays", () => {
    expect(takes("fixed")).toEqual({ ids: [], along: [], bent: [] });
    expect(takes("fixed", "van").along).toEqual(["van"]);
  });
});

describe("the rings around what is chosen", () => {
  const many = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`n${i}`, note(i * 120, 900)]));
  const { view, idOf, names } = canvasOf(
    {
      title: note(0, 0),
      button: note(0, 200, { w: 300 }),
      alone: note(500, 0, { rot: 90 }),
      line: { type: "arrow", from: { x: 0, y: 600 }, to: { x: 300, y: 1000 } },
      ...many,
    },
    { Screen: ["title", "button"] },
  );
  const rings = (...chosen: string[]) => ringsOf(chosen.map(idOf), view, NOTHING);

  test("one goes around all that holds together, a piece of it has its own", () => {
    expect(rings("title", "button").map(({ at }) => at)).toEqual([{ x: 0, y: 0, w: 300, h: 300 }]);
    expect(rings("title", "alone").map(({ key }) => names([key])[0])).toEqual(["title", "alone"]);
    expect(rings("alone")[0]?.at.rot).toBe(90);
  });

  test("an arrow's lies along it, however it runs", () => {
    const at = rings("line")[0]?.at;
    expect([at?.w, at?.h, Math.round(at?.rot ?? 0)]).toEqual([502, 2, 53]);
    expect([(at?.x ?? 0) + (at?.w ?? 0) / 2, (at?.y ?? 0) + (at?.h ?? 0) / 2]).toEqual([150, 800]);
  });

  test("a whole crowd has one", () => {
    expect(rings(...Object.keys(many))).toHaveLength(1);
  });
});

describe("where a finger takes hold of it", () => {
  const box = { x: 100, y: 300, w: 200, h: 200 };
  const hand: Hand = { ...EMPTY_HANDED, places: [box], corner: { x: 300, y: 500 }, side: 200, goes: true };
  const on = (x: number, y: number, over: Partial<Hand> = {}, travel = STILL, cam = HERE) =>
    underFinger({ x, y }, { ...hand, ...over }, travel, cam, PHONE).on;

  test("by its corner, on it, or not at all", () => {
    expect([on(310, 510), on(200, 400), on(306, 400), on(320, 400)]).toEqual(["handle", "thing", "thing", "plane"]);
    expect(on(200, 400, { goes: false })).toBe("plane");
  });

  test("where it is by now, not where the file still has it", () => {
    const gone = { of: 0, x: 100, y: 0 };
    expect([on(120, 400, {}, gone), on(380, 400, {}, gone)]).toEqual(["plane", "thing"]);
    // The file has heard of half of that way.
    expect(on(340, 400, { dropped: { x: 50, y: 0 } }, gone)).toBe("thing");
    expect(on(340, 400, { dropped: { x: 100, y: 0 } }, gone)).toBe("plane");
  });

  test("a small thing leaves room to be moved by, beside its corner", () => {
    const small = { places: [{ x: 100, y: 300, w: 40, h: 40 }], corner: { x: 140, y: 340 }, side: 40 };
    expect([on(120, 320, small), on(145, 345, small)]).toEqual(["thing", "handle"]);
  });

  test("a section larger than the screen is the ground there", () => {
    const wide = { places: [{ x: -500, y: -500, w: 2000, h: 2000 }], corner: null };
    expect(on(200, 400, wide)).toBe("plane");
    expect(on(200, 400, wide, STILL, { x: -1000, y: -1000, s: 0.2 })).toBe("thing");
  });
});

test("a stroke is stretched with its box, and the arrows on it follow", () => {
  const { view, idOf, thing } = canvasOf({
    stroke: { type: "draw", points: [0, 0, 100, 50] },
    note: note(400, 0),
    arrow: { type: "arrow", from: { shape: "note" }, to: { shape: "stroke" } },
  });
  const { x, y } = thing("stroke");
  const now = withBox(view, idOf("stroke"), { x, y, w: 200, h: 150 });
  expect(now.byId.get(idOf("stroke"))?.points).toEqual([0, 0, 200, 150]);
  expect(now.list.map(({ id }) => id)).toEqual(view.list.map(({ id }) => id));
  expect(view.byId.get(idOf("stroke"))?.points).toEqual([0, 0, 100, 50]);
});
