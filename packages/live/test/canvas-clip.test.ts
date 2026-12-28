import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import {
  addShape,
  copyShapes,
  groupShapes,
  initCanvas,
  pasteClip,
  putShapeGroups,
  readCanvasGroups,
  readShapes,
  type ShapeView,
  setScreen,
  shapeIndex,
  updateShape,
  wholeOf,
} from "../src/canvas";
import { LOCAL, SYSTEM } from "../src/origins";

/** Copies of shapes: what comes with them, and what they leave alone. */

function canvas(): Y.Doc {
  const doc = new Y.Doc();
  initCanvas(doc, SYSTEM);
  return doc;
}

function read(doc: Y.Doc) {
  const list = readShapes(doc);
  return { list, byId: shapeIndex(list), groups: readCanvasGroups(doc) };
}

function copied(doc: Y.Doc, ids: readonly string[]) {
  const clip = copyShapes(doc, "file-a", ids);
  if (!clip) throw new Error("nothing copied");
  return clip;
}

const SOURCE = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

/** An agent's screen: a page and a title in a row of it. */
function screen() {
  const doc = canvas();
  putShapeGroups(
    doc,
    [
      { id: "scr", name: "Home" },
      { id: "row", parent: "scr" },
    ],
    SYSTEM,
  );
  const page = addShape(doc, { type: "shape", x: 100, y: 50, w: 390, h: 800, group: "scr", src: { el: -1 } }, SYSTEM);
  const title = addShape(doc, { type: "text", x: 130, y: 90, w: 200, h: 24, group: "row", text: "Inbox" }, SYSTEM);
  setScreen(doc, "scr", { source: SOURCE, x: 100, y: 50, w: 390, engine: "browser" }, SYSTEM);
  return { doc, page, title };
}

describe("copies", () => {
  test("a frame comes with what is inside it; arrows come when both their ends do; placeholders never", () => {
    const doc = canvas();
    const frame = addShape(doc, { type: "frame", x: 0, y: 0, w: 600, h: 400, name: "Ideas" }, LOCAL);
    const note = addShape(doc, { type: "note", x: 40, y: 40, w: 200, h: 200, parent: frame, text: "Olá" }, LOCAL);
    const text = addShape(doc, { type: "text", x: 300, y: 40, w: 200, h: 40, parent: frame, text: "Ideia" }, LOCAL);
    const outside = addShape(doc, { type: "note", x: 900, y: 40, w: 200, h: 200 }, LOCAL);
    addShape(doc, { type: "arrow", from: { shape: note }, to: { shape: text } }, LOCAL);
    addShape(doc, { type: "arrow", from: { shape: note }, to: { shape: outside } }, LOCAL);
    addShape(doc, { type: "pending", x: 40, y: 260, w: 100, h: 100, parent: frame, prompt: "a fox" }, SYSTEM);

    const clip = copied(doc, [frame]);
    expect(clip.shapes.map((s) => s.type).sort()).toEqual(["arrow", "frame", "note", "text"]);

    const undo = new Y.UndoManager([doc.getMap("shapes")], { trackedOrigins: new Set([LOCAL]) });
    const before = readShapes(doc).length;
    const top = pasteClip(doc, clip, 1000, 0, LOCAL);
    const after = read(doc);
    expect(after.list.length).toBe(before + 4);
    expect(top).toHaveLength(1);
    const copy = after.byId.get(top[0] as string);
    expect(copy).toMatchObject({ type: "frame", x: 1000, name: "Ideas" });
    // The copies sit in the new frame and the arrow joins the new note and text.
    const inside = after.list.filter((s) => s.parent === copy?.id);
    expect(inside.map((s) => s.type).sort()).toEqual(["note", "text"]);
    const ids = new Set(inside.map((s) => s.id));
    const tied = (end: ShapeView["from"]) => !!end && "shape" in end && ids.has(end.shape);
    expect(after.list.some((s) => s.type === "arrow" && tied(s.from) && tied(s.to))).toBe(true);
    expect(inside.find((s) => s.type === "note")?.text?.[0]?.runs[0]?.text).toBe("Olá");
    // One step of undo takes the whole paste back.
    undo.stopCapturing();
    undo.undo();
    expect(readShapes(doc).length).toBe(before);
  });

  test("an arrow tied to what stayed behind ends where that was", () => {
    const doc = canvas();
    const note = addShape(doc, { type: "note", x: 0, y: 0, w: 200, h: 200 }, LOCAL);
    const other = addShape(doc, { type: "note", x: 500, y: 0, w: 200, h: 200 }, LOCAL);
    const arrow = addShape(doc, { type: "arrow", from: { shape: note }, to: { shape: other } }, LOCAL);
    const top = pasteClip(doc, copied(doc, [note, arrow]), 0, 300, LOCAL);
    const { byId } = read(doc);
    expect(top.map((id) => byId.get(id)?.type)).toEqual(["note", "arrow"]);
    expect(byId.get(top[1] as string)).toMatchObject({ from: { shape: top[0] }, to: { x: 494, y: 400 } });
  });

  test("what held together holds together in a group of its own, and the first group stays as it was", () => {
    const doc = canvas();
    const [a, b, c] = [0, 100, 200].map((x) => addShape(doc, { type: "note", x, y: 0, w: 80, h: 80 }, LOCAL)) as [
      string,
      string,
      string,
    ];
    groupShapes(doc, [a, b], { id: "card", name: "Card" }, LOCAL);
    groupShapes(doc, [b, c], { id: "all" }, LOCAL);
    const top = pasteClip(doc, copied(doc, [a, b, c]), 0, 200, LOCAL);
    const now = read(doc);
    expect([...wholeOf(top[0] as string, now)].sort()).toEqual([...top].sort());
    expect([...wholeOf(a, now)].sort()).toEqual([a, b, c].sort());
    // The card inside the larger group, too, by its name.
    const inner = now.groups.find((g) => g.id === now.byId.get(top[0] as string)?.group);
    expect(inner?.name).toBe("Card");
    expect(inner?.parent).not.toBe("all");
    expect(now.groups.some((g) => g.id === inner?.parent)).toBe(true);
  });

  test("an agent's screen copied whole is a screen of its own, where the copy is; the first one stays one", () => {
    const { doc, page, title } = screen();
    pasteClip(doc, copied(doc, [page, title]), 500, 20, LOCAL);
    const screens = readCanvasGroups(doc).filter((g) => g.screen);
    expect(screens.find((g) => g.id === "scr")?.screen).toMatchObject({ x: 100, y: 50 });
    expect(screens.find((g) => g.id !== "scr")).toMatchObject({
      name: "Home",
      screen: { source: SOURCE, x: 600, y: 70, w: 390 },
    });
    expect(screens).toHaveLength(2);
  });

  test("a piece of a screen copied alone is no screen, and doesn't end the one it came from", () => {
    const { doc, title } = screen();
    pasteClip(doc, copied(doc, [title]), 500, 20, LOCAL);
    expect(readCanvasGroups(doc).flatMap((g) => (g.screen ? [g.id] : []))).toEqual(["scr"]);
  });

  test("a clip from another version of the app, without its groups, comes as shapes on their own", () => {
    const doc = canvas();
    const a = addShape(doc, { type: "note", x: 0, y: 0 }, LOCAL);
    updateShape(doc, a, { group: "gone" }, LOCAL);
    const { groups: _none, ...clip } = copied(doc, [a]);
    const [copy = ""] = pasteClip(doc, clip, 300, 0, LOCAL);
    expect(read(doc).byId.get(copy)?.group).toBeUndefined();
  });
});
