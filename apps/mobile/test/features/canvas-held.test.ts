import { describe, expect, test } from "bun:test";
import { SYSTEM } from "@agenteschat/live";
import { deleteShapes, updateShape } from "@agenteschat/live/canvas";
import { wordsPlace } from "../../src/features/live-files/canvas/board";
import {
  backs,
  begins,
  chooses,
  type Doing,
  EMPTY_HANDS,
  ends,
  holdsAny,
  stillThere,
  takes,
} from "../../src/features/live-files/canvas/held";
import { boxOfAll } from "../../src/features/live-files/canvas/press";
import { canvasOf } from "../canvas-made";

const words = (id: string, made = false): Doing => ({ what: "words", id, as: "write", made });

describe("what a person has in their hands on a canvas", () => {
  test("a thing chosen with the pen on is there to be moved: the pen is put down, the tools stay", () => {
    expect(chooses(takes(EMPTY_HANDS, "pen"), ["a"])).toMatchObject({ tool: "pointer", chosen: ["a"] });
    expect(chooses(EMPTY_HANDS, ["a"])).toMatchObject({ tool: null, chosen: ["a"] });
  });

  test("a pen taken up lets go of what was chosen, and the pointer doesn't", () => {
    const held = { ...chooses(takes(EMPTY_HANDS, "pointer"), ["a", "b"], true), paints: true };
    expect(takes(held, "pen")).toEqual({ ...EMPTY_HANDS, tool: "pen" });
    expect(takes(held, "pointer")).toEqual(held);
  });

  test("letting go of everything ends choosing one after another, and closes the colours", () => {
    expect(chooses({ ...chooses(EMPTY_HANDS, ["a"], true), paints: true }, [])).toEqual(EMPTY_HANDS);
  });

  test("what one writes in is all that is chosen, and stays chosen when it is written", () => {
    const doing = words("b");
    const held = begins({ ...chooses(EMPTY_HANDS, ["a", "b"], true), paints: true }, doing);
    expect(held).toEqual({ ...EMPTY_HANDS, chosen: ["b"], doing });
    expect(ends(held, doing)).toEqual({ ...EMPTY_HANDS, chosen: ["b"] });
  });

  test("a writing that ends late leaves the one that took its place", () => {
    const [first, second] = [words("a"), words("b")];
    const held = begins(begins(EMPTY_HANDS, first), second);
    expect(ends(held, first)).toBe(held);
  });

  test("a step back gives up what is under way, then lets go of what is chosen, then puts the tools away", () => {
    const held = begins(takes(EMPTY_HANDS, "pointer"), words("a"));
    const steps = [held, backs(held), backs(backs(held)), backs(backs(backs(held)))];
    expect(steps.map(({ doing, chosen, tool }) => [doing !== null, chosen.length, tool])).toEqual([
      [true, 1, "pointer"],
      [false, 1, "pointer"],
      [false, 0, "pointer"],
      [false, 0, null],
    ]);
    // Only then is the next one the way out of the page.
    expect(steps.map(holdsAny)).toEqual([true, true, true, false]);
  });

  test("what somebody took away or hid is no longer chosen", () => {
    const { doc, now, idOf } = canvasOf({ a: { type: "note" }, b: { type: "note" }, c: { type: "note" } });
    const chosen = ["a", "b", "c"].map(idOf);
    // The same list while all of it is there: nothing is drawn again for it.
    expect(stillThere(chosen, now().byId)).toBe(chosen);
    deleteShapes(doc, [idOf("a")], SYSTEM);
    updateShape(doc, idOf("b"), { hidden: true }, SYSTEM);
    expect(stillThere(chosen, now().byId)).toEqual([idOf("c")]);
  });
});

test("everything there is to see on a canvas leaves out what is hidden", () => {
  const box = { x: 10, y: 20, w: 100, h: 50 };
  const { view } = canvasOf({
    seen: { type: "note", ...box },
    hidden: { type: "note", x: 5000, y: 0, w: 100, h: 100, hidden: true },
  });
  expect(boxOfAll(view)).toEqual(box);
  expect(boxOfAll(canvasOf({}).view)).toBeNull();
});

describe("what is brought in sight as one writes of a thing", () => {
  const { view, thing } = canvasOf({
    fair: { type: "frame", name: "Fair", x: 20, y: 200, w: 900, h: 700 },
    from: { type: "note", x: 0, y: 0, w: 100, h: 100 },
    to: { type: "note", x: 500, y: 0, w: 100, h: 100 },
    line: { type: "arrow", from: { shape: "from" }, to: { shape: "to" }, label: "then" },
  });

  test("a section's name is at its corner, however large the section, and as large at any zoom", () => {
    const place = wordsPlace(thing("fair"), "name", view.byId);
    expect(place).toEqual({ box: { x: 20, y: 200, w: 0, h: 0 }, size: Number.POSITIVE_INFINITY });
  });

  test("an arrow's words are at the middle of its way", () => {
    expect(wordsPlace(thing("line"), "label", view.byId)?.box).toEqual({ x: 300, y: 50, w: 0, h: 0 });
  });
});
