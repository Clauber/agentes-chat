import { describe, expect, test } from "bun:test";
import { type ShapeView, shapeIndex } from "@agenteschat/live/canvas";
import {
  canvasFaces,
  cornersOf,
  type Laid,
  laidAt,
  laidFor,
  lineInk,
  textInk,
  thingsIn,
  wordBars,
} from "../../src/features/live-files/canvas/board";
import {
  betweenCams,
  boxOnScreen,
  type Cam,
  centerOn,
  clearBox,
  cornerOf,
  fitCam,
  followCam,
  inside,
  peerViewOf,
  revealCam,
  stretched,
  toScreen,
  viewBox,
  viewCenter,
  type WBox,
  writesCam,
} from "../../src/features/live-files/canvas/camera";
import { arrowDrawn, bendsOf, piecesOf, strokeLine } from "../../src/features/live-files/canvas/lines";
import { canvasOf } from "../canvas-made";

/** A phone with a page's bar over its top and the glass over its foot. */
const PHONE = { width: 400, height: 800, over: 100, under: 80 };

const shape = (id: string, over: Partial<ShapeView> = {}): ShapeView => ({
  id,
  type: "note",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  z: "a0",
  ...over,
});
const middle = ({ x, y, w, h }: WBox) => ({ x: x + w / 2, y: y + h / 2 });

describe("what a canvas's camera brings into view, between the bar and the glass", () => {
  test("a box shown whole stands in the middle of what nothing covers", () => {
    const box = { x: 0, y: 0, w: 1000, h: 200 };
    const at = boxOnScreen(box, fitCam(box, PHONE, 20));
    expect(at.x).toBeCloseTo(20);
    expect(at.w).toBeCloseTo(360);
    expect(middle(at).y).toBeCloseTo(100 + (800 - 100 - 80) / 2);
  });

  test("a keyboard that leaves next to nothing doesn't turn it into a speck", () => {
    const low = { width: 800, height: 400, over: 90, under: 300 };
    expect(boxOnScreen({ x: 0, y: 0, w: 400, h: 200 }, fitCam({ x: 0, y: 0, w: 400, h: 200 }, low, 0)).h).toBe(100);
  });

  test("what is in sight already moves nothing", () => {
    const cam: Cam = { x: 0, y: 0, s: 1 };
    expect(revealCam({ x: 100, y: 300, w: 100, h: 100 }, cam, PHONE)).toEqual(cam);
  });

  test("what stands under the bar or the glass comes out by as little as it takes", () => {
    const cam: Cam = { x: 0, y: 0, s: 2 };
    const under = { x: 50, y: 380, w: 50, h: 50 };
    const up = revealCam(under, cam, PHONE);
    const at = boxOnScreen(under, up);
    expect([up.x, up.s, at.y + at.h]).toEqual([0, 2, 800 - 80 - 24]);
    const over = { x: 50, y: 20, w: 50, h: 50 };
    expect(boxOnScreen(over, revealCam(over, cam, PHONE)).y).toBe(100 + 24);
  });

  test("only what doesn't fit is shown from farther off", () => {
    const wide = { x: 900, y: 0, w: 1000, h: 10 };
    const cam = revealCam(wide, { x: 0, y: 0, s: 1 }, PHONE);
    expect(cam.s).toBeCloseTo(0.352);
    expect(inside(wide, clearBox(cam, PHONE))).toBe(true);
  });

  test("one writes in it close enough to read, all of it in sight", () => {
    const far: Cam = { x: 0, y: 0, s: 0.25 };
    const note = { x: 100, y: 100, w: 200, h: 200 };
    const cam = writesCam(note, 16, far, PHONE);
    expect(cam.s).toBe(1);
    expect(inside(note, clearBox(cam, PHONE))).toBe(true);
    // From nearer than that it stays as near.
    expect(writesCam(note, 16, { x: 100, y: 0, s: 1.5 }, PHONE).s).toBe(1.5);
    // A wide one is whole rather than large.
    expect(writesCam({ x: 0, y: 0, w: 704, h: 40 }, 16, far, PHONE).s).toBeCloseTo(0.5);
  });

  test("on its way everything on it goes straight to its place", () => {
    const a: Cam = { x: 0, y: 0, s: 1 };
    const b: Cam = { x: 300, y: 50, s: 4 };
    const p = { x: 340, y: 90 };
    const [from, half, to] = [0, 0.4, 1].map((t) => toScreen(p, betweenCams(a, b, t)));
    if (!from || !half || !to) throw new Error("a way has a start, a middle and an end");
    expect([to.x, to.y]).toEqual([160, 160]);
    // The three stand on one line.
    expect((half.x - from.x) * (to.y - from.y)).toBeCloseTo((half.y - from.y) * (to.x - from.x));
    expect(betweenCams(a, b, 0.5).s).toBeCloseTo(2);
    // At one zoom it is a plain move.
    expect(betweenCams(a, { x: 100, y: 10, s: 1 }, 0.5)).toEqual({ x: 50, y: 5, s: 1 });
  });

  test("someone followed is seen as they see: what covers either screen isn't what is looked at", () => {
    const theirs = peerViewOf({ x: 0, y: 0, s: 1 }, PHONE);
    expect(theirs).toEqual({ x: 0, y: 100, w: 400, h: 620, zoom: 1 });
    const mine = { width: 800, height: 720, over: 0, under: 100 };
    const seen = clearBox(followCam(theirs, mine), mine);
    expect([seen.y, seen.h]).toEqual([100, 620]);
    expect(viewCenter(centerOn({ x: 7, y: 9 }, mine, 2), mine)).toEqual({ x: 7, y: 9 });
  });

  test("a turned thing stretches along its own sides, the corner across from the finger still", () => {
    const box = { x: 0, y: 0, w: 200, h: 100 };
    const turned = stretched(box, 90, { x: 0, y: 40 }, false, 1);
    expect([turned.w, turned.h].map(Math.round)).toEqual([240, 100]);
    const start = (b: WBox) => {
      const { x, y, w, h } = b;
      const end = cornerOf(b, 90);
      return [2 * (x + w / 2) - end.x, 2 * (y + h / 2) - end.y].map((v) => Math.round(v * 100) / 100);
    };
    expect(start(turned)).toEqual(start(box));
    expect(stretched(box, 0, { x: 10, y: 20 }, false, 1)).toEqual({ x: 0, y: 0, w: 210, h: 120 });
  });
});

describe("what of it is laid out", () => {
  const at = (x: number, s = 1): Cam => ({ x, y: 0, s });
  const still = (cam: Cam) => laidFor(null, cam, cam, PHONE);

  test("a finger that moves it finds a screen around ready, and nothing is laid out anew within it", () => {
    const laid = still(at(0));
    expect([laid.k, laid.box.x, laid.box.w]).toEqual([1, -400, 1200]);
    expect(laidFor(laid, at(300), null, PHONE)).toBe(laid);
    const next = laidFor(laid, at(500), null, PHONE);
    expect([next.k, next.box.x, next.was]).toEqual([1, 100, null]);
  });

  test("a pinch scales what is there, and it is sharp again once the fingers leave", () => {
    const laid = still(at(0));
    expect(laidFor(laid, at(0, 2), null, PHONE)).toBe(laid);
    expect(laidFor(laid, at(0, 2), at(0, 2), PHONE).k).toBe(2);
    // Too far from what was laid out, it isn't waited for.
    expect(laidFor(laid, at(0, 2.6), null, PHONE).k).toBe(2.6);
    expect(laidFor(laid, at(0, 0.4), null, PHONE).k).toBe(0.4);
  });

  test("thrown, all it passes over is there from the start, and what it left behind goes once it stops", () => {
    const laid = still(at(0));
    const thrown = laidFor(laid, at(0), at(4000), PHONE);
    expect(inside(viewBox(at(2000), PHONE), thrown.box)).toBe(true);
    expect(laidFor(thrown, at(2000), at(4000), PHONE)).toBe(thrown);
    const there = laidFor(thrown, at(4000), at(4000), PHONE);
    expect(there.box).toEqual(still(at(4000)).box);
  });

  test("coming close to one thing, it is laid out as it will be seen and the rest stays as it was", () => {
    const all = still(at(0, 0.1));
    const close = laidFor(all, at(0, 0.1), at(1000), PHONE);
    expect([close.k, close.was?.k]).toEqual([1, 0.1]);
    const things = { list: [shape("near", { x: 1100 }), shape("far", { x: -900 })], groups: [] };
    const byId = shapeIndex(things.list);
    const shown = (laid: Laid) => thingsIn({ ...things, byId }, laid, new Set()).map(({ shape, k }) => [shape.id, k]);
    expect(shown(close)).toEqual([
      ["near", 1],
      ["far", 0.1],
    ]);
    expect(shown(laidFor(close, at(1000), at(1000), PHONE))).toEqual([["near", 1]]);
  });

  test("hidden things aren't there, what a finger has always is, and from far off the largest are", () => {
    const list = [
      shape("small", { w: 4, h: 4 }),
      shape("hidden", { hidden: true }),
      shape("large", { w: 300 }),
      shape("held", { x: 9000 }),
      shape("away", { x: 9000 }),
    ];
    const view = { list, byId: shapeIndex(list) };
    const ids = (most?: number) => thingsIn(view, still(at(0)), new Set(["held"]), most).map(({ shape: { id } }) => id);
    expect(ids()).toEqual(["small", "large", "held"]);
    expect(ids(2)).toEqual(["large", "held"]);
    // As many alike as there are, some of them are shown.
    const alike = Array.from({ length: 9 }, (_, i) => shape(`n${i}`));
    expect(thingsIn({ list: alike, byId: shapeIndex(alike) }, still(at(0)), new Set(), 5)).toHaveLength(5);
  });

  test("a drawing brought close keeps to the memory a phone has", () => {
    expect(laidAt(200, 200, 4, { drawn: true })).toBe(3.3333333333333335);
    const k = laidAt(3000, 2000, 4, { drawn: true });
    expect(3000 * k * 3 * (2000 * k * 3)).toBeLessThanOrEqual(4_000_001);
    expect(laidAt(200, 200, 4)).toBe(4);
    expect(laidAt(5000, 10, 4) * 5000).toBeLessThanOrEqual(4000);
  });
});

describe("how it looks", () => {
  const light = { bg: "#ffffff", ink: "#0d0d0f" };
  const dark = { bg: "#000000", ink: "#f1f1f3" };

  test("ink drawn on a white plane is light on a black one, any other colour is as it was chosen", () => {
    expect(lineInk("#151514", light)).toBe("#151514");
    expect(lineInk("#151514", dark)).toBe(dark.ink);
    expect(lineInk("#0063d1", dark)).toBe("#0063d1");
    expect(lineInk("#ffffff", light)).toBe("#ffffff");
    expect(lineInk(undefined, dark)).toBe(dark.ink);
  });

  test("words in black are read on the black plane, and stay black on what is light under them", () => {
    const words = shape("w", { type: "text", style: { color: "#151514" } });
    const on = (...under: ShapeView[]) => {
      const list = [...under, words];
      return textInk(words, { list, byId: shapeIndex(list), groups: [] }, dark);
    };
    expect(on()).toBe(dark.ink);
    expect(on(shape("page", { type: "shape", fill: "#ffffff" }))).toBe("#151514");
    expect(on(shape("line", { type: "shape", fill: "none" }))).toBe(dark.ink);
    const placed = { ...words, src: { el: 3 } };
    expect(textInk(placed, { list: [placed], byId: shapeIndex([placed]), groups: [] }, dark)).toBe("#151514");
  });

  test("what an agent designed keeps its own corners, a person's picture has the app's", () => {
    expect(cornersOf(shape("n"))).toEqual([18, 18, 18, 5]);
    expect(cornersOf(shape("n", { w: 20 }))).toEqual([10, 10, 10, 5]);
    expect(cornersOf(shape("p", { type: "image" }))).toEqual([18, 18, 18, 5]);
    expect(cornersOf(shape("p", { type: "image", src: { el: 1 } }))).toEqual([0, 0, 0, 0]);
    expect(cornersOf(shape("p", { type: "image", radius: 12 }))).toEqual([12, 12, 12, 12]);
  });

  test("its words are in the web's own font, or in the one they name: each is asked for once", () => {
    const flour = { type: "note", text: "Buy flour" } as const;
    const { doc } = canvasOf({
      flour,
      sugar: { ...flour, text: "Buy sugar" },
      kits: { type: "text", text: "Kits", style: { font: "inter", weight: 700 } },
      shop: { type: "image", asset: "shop" },
    });
    expect(canvasFaces(doc)).toEqual([
      { ref: "source-sans-3", weight: 400, italic: false },
      { ref: "inter", weight: 700, italic: false },
    ]);
  });

  test("words too small to read are a bar for each paragraph, as wide as they are", () => {
    const say = (text: string) => ({ runs: text ? [{ text }] : [] });
    const bars = wordBars([say("ab"), say(""), say("x".repeat(100))], { size: 10, lineHeight: 1 }, 100);
    expect(bars.map(({ w }) => w)).toEqual([10, 100]);
    expect(bars.map(({ h }) => Math.round(h))).toEqual([6, 46]);
  });
});

describe("its lines, cut so that a long one costs no more than a short one", () => {
  const ends = (d: string) => {
    const numbers = (d.match(/-?[\d.]+/g) ?? []).map(Number);
    return [numbers.slice(0, 2), numbers.slice(-2)];
  };
  const near = (a: readonly number[] = [], b: readonly number[] = []) =>
    a.every((v, i) => Math.abs(v - (b[i] ?? Number.NaN)) < 0.02);

  test("a stroke across the whole canvas is small drawings that touch", () => {
    const wave = Array.from({ length: 200 }, (_, i) => [i * 20, Math.sin(i / 5) * 300]).flat();
    const pieces = piecesOf(bendsOf(wave), 200, 3);
    expect(pieces.length).toBeGreaterThan(19);
    let end: number[] = [];
    let gone = 0;
    for (const [i, { box, d, from }] of pieces.entries()) {
      expect(Math.max(box.w, box.h)).toBeLessThanOrEqual(206);
      const [first = [], last = []] = ends(d).map(([x = 0, y = 0]) => [x + box.x, y + box.y]);
      if (i > 0) expect(near(first, end)).toBe(true);
      expect(from).toBeGreaterThanOrEqual(gone);
      end = last;
      gone = from;
    }
    expect(near(end, wave.slice(-2))).toBe(true);
  });

  test("one bend larger than that is cut too, a dot and a short line are no drawing", () => {
    const pieces = piecesOf([{ a: { x: 0, y: 0 }, c: { x: 500, y: 0 }, b: { x: 500, y: 500 } }], 200, 0);
    expect(pieces.length).toBeGreaterThan(2);
    for (const { box } of pieces) expect(Math.max(box.w, box.h)).toBeLessThanOrEqual(200);
    const drawn = (points: number[], k: number) => strokeLine(shape("s", { type: "draw", points }), k);
    expect(drawn([3, 4], 2).bars).toEqual([{ a: { x: 6, y: 8 }, b: { x: 6, y: 8 }, from: 0 }]);
    expect(drawn([3, 4, 9, 4], 2)).toMatchObject({ width: 8, bars: [{ b: { x: 18, y: 8 } }], pieces: [] });
  });

  test("from far off a line is still seen, and drawn through no more points than show", () => {
    const wave = Array.from({ length: 400 }, (_, i) => [i, Math.sin(i / 9) * 20]).flat();
    const far = strokeLine(shape("s", { type: "draw", points: wave }), 0.1);
    expect(far.width).toBe(1.25);
    const through = far.pieces.flatMap(({ d }) => d.match(/Q/g) ?? []).length;
    expect(through).toBeLessThan(100);
    expect(far.pieces.at(-1)?.box.x).toBeLessThan(40);
  });

  test("an arrow ends under its head, by its own route, and a line has none", () => {
    const line = { x1: 0, y1: 0, x2: 200, y2: 100 };
    const arrow = shape("a", { type: "arrow" });
    const straight = arrowDrawn(line, arrow, 1);
    expect([straight.bars.length, straight.heads.length, straight.width]).toEqual([1, 1, 2]);
    expect(straight.heads[0]?.[0]).toEqual({ x: 200, y: 100 });
    const tip = straight.bars[0]?.b ?? { x: 0, y: 0 };
    expect(Math.hypot(200 - tip.x, 100 - tip.y)).toBeCloseTo(14 * 0.8, 1);
    const elbow = arrowDrawn(line, { ...arrow, route: "elbow", heads: { start: "arrow", end: "none" } }, 1);
    expect(elbow.bars.map(({ a, b }) => (a.x === b.x ? "down" : a.y === b.y ? "across" : "askew"))).toEqual([
      "across",
      "down",
      "across",
    ]);
    expect(elbow.bars.map(({ from }) => Math.round(from))).toEqual([0, 89, 189]);
    expect(elbow.heads[0]?.[0]).toEqual({ x: 0, y: 0 });
    const curve = arrowDrawn(line, { ...arrow, route: "curve", heads: { end: "none" } }, 4);
    expect([curve.bars.length, curve.heads.length, curve.width]).toEqual([0, 0, 8]);
    expect(curve.pieces.length).toBeGreaterThan(2);
    // The dashes of a straight one are drawn, and go on from one drawing to the next.
    const dashed = arrowDrawn({ ...line, y2: 0 }, { ...arrow, dashed: true, heads: { end: "none" } }, 4);
    expect([dashed.bars.length, dashed.pieces.map(({ from }) => Math.round(from))]).toEqual([
      0,
      [0, 100, 200, 300, 400, 500, 600, 700],
    ]);
  });
});
