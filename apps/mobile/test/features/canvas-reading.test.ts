import { expect, test } from "bun:test";
import { nextInOrder, readingOrder } from "../../src/features/live-files/canvas/reading";
import { canvasOf } from "../canvas-made";

const at = (x: number, y: number, over = {}) => ({ type: "note", x, y, w: 100, h: 100, ...over }) as const;

const { view, idOf, names } = canvasOf(
  {
    // Drawn in another order than one reads it.
    foot: at(0, 900),
    right: at(300, 20),
    left: at(0, 40),
    fair: { type: "frame", name: "Fair", x: 0, y: 300, w: 600, h: 400 },
    lamp: at(300, 320, { parent: "fair" }),
    tent: at(20, 340, { parent: "fair" }),
    crate: at(20, 560, { parent: "fair" }),
    button: at(700, 460),
    title: at(700, 300),
    secret: at(0, 0, { hidden: true }),
  },
  { "Home screen": ["button", "title"] },
);
const order = readingOrder(view);
const said = (ids: readonly string[] | null) => (ids ? ids.map((id) => names([id])[0]).join("+") : null);

test("a canvas is read in rows from the left, a section before what is in it, what holds together as one", () => {
  expect(order.map(said)).toEqual(["left", "right", "fair", "tent", "lamp", "crate", "title+button", "foot"]);
});

test("a swipe goes to the next thing, through the pieces of what holds together once one is inside, and stops at the end", () => {
  const from = (...chosen: string[]) => ({
    on: said(nextInOrder(order, chosen.map(idOf), 1)),
    back: said(nextInOrder(order, chosen.map(idOf), -1)),
  });
  expect(from()).toEqual({ on: "left", back: "foot" });
  expect(from("crate")).toEqual({ on: "title+button", back: "lamp" });
  expect(from("title", "button")).toEqual({ on: "foot", back: "crate" });
  expect(from("title")).toEqual({ on: "button", back: "crate" });
  expect(from("button")).toEqual({ on: "foot", back: "title" });
  expect(from("foot")).toEqual({ on: null, back: "title+button" });
});
