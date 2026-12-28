import { describe, expect, test } from "bun:test";
import { LIVE_LIMITS, LOCAL } from "@agenteschat/live";
import {
  type Box,
  readShapeById,
  rectsIntersect,
  type ShapeView,
  shapesMapOf,
  turnPoint,
  updateShape,
} from "@agenteschat/live/canvas";
import { richText } from "@agenteschat/live/rich";
import * as Y from "yjs";
import {
  addArrow,
  addForm,
  addPhotos,
  addStroke,
  addWords,
  cropThing,
  dropThings,
  duplicateThings,
  fitWords,
  takeBackText,
  wordsNow,
  writeWords,
} from "../../src/features/live-files/canvas/edits";
import { DEFAULT_PEN } from "../../src/features/live-files/canvas/logic";
import { canvasOf, type Things } from "../canvas-made";

const ME = { kind: "person", id: "u-ana" } as const;

/** A canvas with a person's undo, where every edit is a step. */
function made(things: Things = {}) {
  const canvas = canvasOf(things);
  const { doc } = canvas;
  const undo = new Y.UndoManager([shapesMapOf(doc)], { trackedOrigins: new Set([LOCAL]), captureTimeout: 0 });
  const at = (id: string) => readShapeById(doc, id) as ShapeView;
  return { ...canvas, undo, at, says: (id: string) => richText(at(id).text ?? []) };
}
const middle = ({ x, y, w, h }: Box) => ({ x: x + w / 2, y: y + h / 2 });

const FAIR: Things = {
  fair: { type: "frame", name: "Fair", x: 0, y: 0, w: 1000, h: 800 },
  tents: { type: "note", x: 400, y: 300, w: 200, h: 200, text: "Tents" },
};

describe("something new on a canvas", () => {
  test("goes by what one looks at, over nothing, into the section that is there", () => {
    const { doc, at, idOf, thing, undo, now } = made(FAIR);
    const note = at(addWords(doc, "note", { near: { x: 500, y: 400 } }, ME));
    expect(rectsIntersect(note, thing("tents"))).toBe(false);
    expect(note).toMatchObject({ parent: idOf("fair"), by: ME });
    // One step takes it back, the section's hold on it too.
    undo.undo();
    expect(now().list.map(({ id }) => id)).toEqual([idOf("fair"), idOf("tents")]);
  });

  test("goes right where a finger rested", () => {
    const { doc, at, idOf } = made(FAIR);
    const words = at(addWords(doc, "text", { at: { x: 480, y: 390 } }, ME));
    expect(middle(words)).toEqual({ x: 480, y: 390 });
    expect(words.parent).toBe(idOf("fair"));
    expect(at(addWords(doc, "note", { at: { x: 3000, y: 390 } }, ME)).parent).toBeUndefined();
  });

  test("a line has no point at either end", () => {
    const { doc, at } = made();
    expect(at(addForm(doc, "line", { x: 0, y: 0 }, ME))).toMatchObject({
      from: { x: -120, y: 0 },
      to: { x: 120, y: 0 },
      heads: { start: "none", end: "none" },
    });
    expect(at(addForm(doc, "star", { x: 0, y: 0 }, ME))).toMatchObject({ type: "shape", kind: "star" });
  });

  test("photos come all together, as wide as they are, or none of them does", () => {
    const { doc, at } = made();
    const two = [
      { id: "a", width: 1280, height: 640 },
      { id: "b", width: 320, height: 320 },
    ];
    const [wide, small] = addPhotos(doc, two, { x: 0, y: 0 }, ME).map(at) as [ShapeView, ShapeView];
    expect([wide.w, wide.h, small.w, small.h]).toEqual([640, 320, 320, 320]);
    expect(rectsIntersect(wide, small)).toBe(false);

    const shapes = shapesMapOf(doc);
    doc.transact(() => {
      for (let i = shapes.size; i < LIVE_LIMITS.canvas.shapes - 1; i++) shapes.set(`n${i}`, new Y.Map());
    });
    expect(() => addPhotos(doc, two, { x: 0, y: 0 }, ME)).toThrow("at most");
    expect(shapes.size).toBe(LIVE_LIMITS.canvas.shapes - 1);
  });

  test("a stroke belongs to the section it is drawn in, a touch of the pen is a dot", () => {
    const { doc, at, idOf } = made(FAIR);
    const stroke = at(addStroke(doc, [100, 100, 100.2, 100.1, 140, 160], 1, DEFAULT_PEN, ME) ?? "");
    expect(stroke).toMatchObject({ parent: idOf("fair"), x: 100, y: 100, w: 40, h: 60, points: [0, 0, 40, 60] });
    expect(at(addStroke(doc, [700, 700], 1, DEFAULT_PEN, ME) ?? "").points).toEqual([0, 0]);
    expect(addStroke(doc, [], 1, DEFAULT_PEN, ME)).toBeNull();
  });

  test("an arrow in black is as an arrow comes, which a dark canvas draws light", () => {
    const { doc, at, idOf } = made(FAIR);
    const from = { shape: idOf("tents") };
    const to = { x: 900, y: 700 };
    const plain = at(addArrow(doc, from, to, { route: "straight", ink: DEFAULT_PEN.color }, ME));
    expect(plain).toMatchObject({ from, to });
    expect([plain.stroke, plain.route]).toEqual([undefined, undefined]);
    expect(at(addArrow(doc, from, to, { route: "curve", ink: "#e5484d" }, ME))).toMatchObject({
      stroke: "#e5484d",
      route: "curve",
    });
  });
});

describe("what is on a canvas already", () => {
  test("a thing dropped in a section is that section's, and one step takes it back where it was", () => {
    const { doc, at, idOf, undo } = made({ ...FAIR, rules: { type: "note", x: 2000, y: 0, w: 200, h: 200 } });
    const rules = idOf("rules");
    dropThings(doc, [rules], { x: -1900, y: 100 });
    expect(at(rules)).toMatchObject({ x: 100, y: 100, parent: idOf("fair") });
    undo.undo();
    expect(at(rules)).toMatchObject({ x: 2000, y: 0 });
    expect(at(rules).parent).toBeUndefined();
    dropThings(doc, [idOf("tents")], { x: 3000, y: 0 });
    expect(at(idOf("tents")).parent).toBeUndefined();
  });

  test("a copy stands beside what it is a copy of, by whom made it", () => {
    const { doc, at, idOf } = made(FAIR);
    const [copy] = duplicateThings(doc, "f1", [idOf("tents")], ME).map(at);
    expect(copy).toMatchObject({ x: 424, y: 324, by: ME, parent: idOf("fair") });
    expect(duplicateThings(doc, "f1", [], ME)).toEqual([]);
  });

  test("what is left of a picture stays where it was, and what was cut comes back", () => {
    const { doc, at, idOf } = made({ photo: { type: "image", asset: "a", x: 100, y: 100, w: 400, h: 200 } });
    const photo = idOf("photo");
    cropThing(doc, photo, { x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(at(photo)).toMatchObject({ x: 300, y: 100, w: 200, h: 100, crop: { x: 0.5, y: 0, w: 0.5, h: 0.5 } });
    // The parts are the whole picture's, not those of what the last crop left.
    cropThing(doc, photo, { x: 0, y: 0, w: 1, h: 1 });
    expect(at(photo)).toMatchObject({ x: 100, y: 100, w: 400, h: 200 });
    expect(at(photo).crop).toBeUndefined();
  });

  test("a crop left as it was is nothing to undo", () => {
    const { doc, idOf, undo } = made({ photo: { type: "image", asset: "a", x: 100, y: 100, w: 400, h: 200 } });
    const half = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    for (const part of [{ x: 0, y: 0, w: 1, h: 1 }, half, { ...half }]) cropThing(doc, idOf("photo"), part);
    expect(undo.undoStack).toHaveLength(1);
  });
});

describe("words written on a canvas", () => {
  const THINGS: Things = {
    note: { type: "note", text: "Tents\nBy Friday" },
    title: { type: "text", x: 0, y: 500, w: 320, h: 33, text: "Kits" },
    fair: { type: "frame", name: "Fair", x: 0, y: 600, w: 400, h: 400 },
    way: { type: "arrow", from: { x: 0, y: 0 }, to: { x: 90, y: 0 }, label: "then" },
  };

  test("a field has what a thing says, a section by its name and an arrow by its label", () => {
    const { doc, idOf, at } = made(THINGS);
    const words = (name: string, as: "write" | "name" | "label") => wordsNow(doc, { id: idOf(name), as });
    expect(words("note", "write")).toBe("Tents\nBy Friday");
    expect([words("fair", "name"), words("way", "label")]).toEqual(["Fair", "then"]);
    writeWords(doc, { id: idOf("way"), as: "label" }, "");
    expect(at(idOf("way")).label).toBeUndefined();
    expect(wordsNow(doc, { id: "gone", as: "write" })).toBeNull();
  });

  test("more than a thing holds is refused, with what it said still there", () => {
    const { doc, idOf, says } = made(THINGS);
    const all = "a".repeat(LIVE_LIMITS.canvas.textChars + 1);
    expect(() => writeWords(doc, { id: idOf("note"), as: "write" }, all)).toThrow();
    expect(says(idOf("note"))).toBe("Tents\nBy Friday");
  });

  test("a text grows with its words, which one step takes back", () => {
    const { doc, idOf, at, says, undo } = made(THINGS);
    const title = idOf("title");
    writeWords(doc, { id: title, as: "write" }, "Kits for the fair in January");
    fitWords(doc, title, 64.8);
    expect(at(title).h).toBe(65);
    undo.undo();
    expect(says(title)).toBe("Kits");
  });

  test("a note grows for words it has no room for, a turned one from its first corner, and never gets smaller", () => {
    const { doc, idOf, at } = made({ note: { type: "note", x: 100, y: 100, w: 200, h: 200, text: "Buy flour" } });
    const note = idOf("note");
    fitWords(doc, note, 73);
    expect(at(note)).toMatchObject({ x: 100, y: 100, w: 200, h: 200 });
    fitWords(doc, note, 260);
    expect(at(note)).toMatchObject({ x: 100, y: 100, w: 200, h: 260 });
    // On its side its first corner is the upper right one: it goes on to the left of it.
    updateShape(doc, note, { h: 200, rot: 90 }, LOCAL);
    const corner = turnPoint({ x: 100, y: 100 }, middle(at(note)), 90);
    fitWords(doc, note, 260);
    const { x, y, h } = at(note);
    const now = turnPoint({ x, y }, middle(at(note)), 90);
    expect([h, now.x, now.y]).toEqual([260, expect.closeTo(corner.x, 6), expect.closeTo(corner.y, 6)]);
  });

  test("a piece of an agent's screen keeps the place it was given", () => {
    const { doc, idOf, at } = made({ button: { type: "text", w: 100, h: 20, text: "Buy", src: { el: 3 } } });
    fitWords(doc, idOf("button"), 90);
    expect(at(idOf("button")).h).toBe(20);
  });

  test("a text left empty goes: for good when it was made just now, else its words can come back", () => {
    const { doc, idOf, says, undo, now } = made({ ...THINGS, blank: { type: "note" } });
    const there = () => now().byId.size;
    const count = there();
    takeBackText(doc, addWords(doc, "text", { at: { x: 0, y: 3000 } }, ME), true);
    expect(there()).toBe(count);

    const title = idOf("title");
    writeWords(doc, { id: title, as: "write" }, "  ");
    takeBackText(doc, title, false);
    // A note is a note with nothing on it too.
    takeBackText(doc, idOf("blank"), false);
    expect(there()).toBe(count - 1);
    undo.undo();
    undo.undo();
    expect(says(title)).toBe("Kits");
  });
});
