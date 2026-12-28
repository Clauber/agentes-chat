import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import {
  addShape,
  arrowLine,
  boundsOf,
  canvasReader,
  deleteShapes,
  groupShapes,
  hitShape,
  initCanvas,
  movable,
  moveShapes,
  putShapeGroups,
  readCanvasGroups,
  readShapeById,
  readShapes,
  routePoints,
  type ShapeView,
  setParent,
  settleShapes,
  shapeIndex,
  topLevelOf,
  updateShape,
  wholeOf,
} from "../src/canvas";
import { LOCAL, SYSTEM } from "../src/origins";

/** What a press takes on a canvas, by a pointer or by a finger, and where what it moves comes to belong. */

function canvas(): Y.Doc {
  const doc = new Y.Doc();
  initCanvas(doc, SYSTEM);
  return doc;
}

function read(doc: Y.Doc) {
  const list = readShapes(doc);
  return { list, byId: shapeIndex(list), groups: readCanvasGroups(doc) };
}

function scene() {
  const doc = canvas();
  const frame = addShape(doc, { type: "frame", x: 0, y: 0, w: 600, h: 400, name: "Ideas" }, LOCAL);
  const note = addShape(doc, { type: "note", x: 40, y: 40, w: 200, h: 200, parent: frame }, LOCAL);
  const other = addShape(doc, { type: "note", x: 900, y: 40, w: 200, h: 200 }, LOCAL);
  const arrow = addShape(doc, { type: "arrow", from: { shape: note }, to: { shape: other } }, LOCAL);
  return { doc, frame, note, other, arrow, ...read(doc) };
}

const parentOf = (doc: Y.Doc, id: string) => readShapeById(doc, id)?.parent;

describe("what a press takes", () => {
  test("the topmost shape there; a frame's inside is room unless nothing else is there", () => {
    const { list, byId, frame, note, other } = scene();
    const at = (x: number, y: number) => hitShape(list, byId, { x, y }, { slop: 6 });
    expect(at(100, 100)).toEqual({ id: note, part: "body" });
    expect(at(400, 300)).toEqual({ id: frame, part: "frameInside" });
    expect(at(1, 200)).toEqual({ id: frame, part: "frameEdge" });
    expect(at(1000, 100)).toEqual({ id: other, part: "body" });
    expect(at(2000, 2000)).toBeNull();
  });

  test("an arrow and a pen stroke are taken near their line, not in their box", () => {
    const { list, byId, arrow } = scene();
    const line = arrowLine(byId.get(arrow) as ShapeView, byId);
    if (!line) throw new Error("the arrow has no line");
    const mid = { x: (line.x1 + line.x2) / 2, y: (line.y1 + line.y2) / 2 };
    expect(hitShape(list, byId, { x: mid.x, y: mid.y + 4 }, { slop: 6 })?.id).toBe(arrow);
    expect(hitShape(list, byId, { x: mid.x, y: mid.y + 4 }, { slop: 1.5 })?.id).not.toBe(arrow);

    const doc = canvas();
    const ring = addShape(doc, { type: "draw", points: [0, 0, 100, 0, 100, 100, 0, 100, 0, 0], strokeWidth: 4 }, LOCAL);
    const turned = addShape(doc, { type: "draw", points: [500, 50, 600, 50], rot: 90, strokeWidth: 4 }, LOCAL);
    const drawn = read(doc);
    const on = (x: number, y: number) => hitShape(drawn.list, drawn.byId, { x, y }, { slop: 6 })?.id;
    expect(on(50, 1)).toBe(ring);
    expect(on(50, 50)).toBeUndefined();
    // Turned a quarter around its middle, the line stands upright.
    expect(on(550, 90)).toBe(turned);
    expect(on(590, 50)).toBeUndefined();
  });

  test("something small on the screen is as large as a finger needs; what is large keeps its edges", () => {
    const doc = canvas();
    const words = addShape(doc, { type: "text", x: 0, y: 100, w: 300, h: 20 }, LOCAL);
    const { list, byId } = read(doc);
    const on = (x: number, y: number, least?: number) =>
      hitShape(list, byId, { x, y }, { slop: 6, ...(least ? { least } : {}) })?.id;
    expect(on(150, 130)).toBeUndefined();
    expect(on(150, 130, 60)).toBe(words);
    expect(on(150, 141, 60)).toBeUndefined();
    expect(on(310, 110, 60)).toBeUndefined();
  });

  test("a curved arrow runs through its bow; an elbow through its corners", () => {
    const line = { x1: 0, y1: 0, x2: 100, y2: 0 };
    expect(routePoints(line, undefined)).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    const curve = routePoints(line, "curve");
    expect(curve.length).toBeGreaterThan(8);
    // It bows a quarter of its length off the line at its control point: half that at its middle.
    const mid = curve[Math.floor(curve.length / 2)] as { x: number; y: number };
    expect(Math.abs(mid.y)).toBeCloseTo(12.5, 3);
    expect(routePoints({ x1: 0, y1: 0, x2: 100, y2: 40 }, "elbow")).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 100, y: 40 },
    ]);
  });

  test("an arrow stops a little off what it is tied to, and is no line once one of its shapes is gone", () => {
    const { doc, byId, arrow, note, other } = scene();
    const line = arrowLine(byId.get(arrow) as ShapeView, byId);
    expect(line).toEqual({ x1: 246, y1: 140, x2: 894, y2: 140 });
    const left = new Map(byId);
    left.delete(other);
    expect(arrowLine(byId.get(arrow) as ShapeView, left)).toBeNull();
    expect(boundsOf([note, other], byId)).toEqual({ x: 40, y: 40, w: 1060, h: 200 });
    expect(boundsOf([], read(doc).byId)).toBeNull();
  });
});

describe("what holds together", () => {
  /** A card of two pieces inside a larger group with a third, and a note of nobody's. */
  function held() {
    const doc = canvas();
    const [title, body, foot, alone] = [0, 100, 200, 900].map((x) =>
      addShape(doc, { type: "note", x, y: 0, w: 80, h: 80 }, LOCAL),
    ) as [string, string, string, string];
    groupShapes(doc, [title, body], { id: "card" }, LOCAL);
    groupShapes(doc, [body, foot], { id: "all" }, LOCAL);
    return { doc, title, body, foot, alone };
  }

  test("a press on one takes its outermost group whole, itself first", () => {
    const { doc, title, body, foot, alone } = held();
    const taken = wholeOf(body, read(doc));
    expect(taken[0]).toBe(body);
    expect([...taken].sort()).toEqual([title, body, foot].sort());
    expect(wholeOf(alone, read(doc))).toEqual([alone]);
  });

  test("shapes that name a group nobody knows are each on their own", () => {
    const { doc, alone } = held();
    updateShape(doc, alone, { group: "gone" }, LOCAL);
    addShape(doc, { type: "note", x: 0, y: 500, group: "gone" }, LOCAL);
    expect(wholeOf(alone, read(doc))).toEqual([alone]);
  });

  test("a frame carries what is in it, and what is locked stays", () => {
    const { doc, frame, note, other } = scene();
    expect(topLevelOf([frame, note, other], read(doc).list)).toEqual([frame, other]);
    updateShape(doc, other, { locked: true }, LOCAL);
    expect(movable([frame, note, other, "gone"], read(doc))).toEqual([frame]);
  });
});

describe("where what was moved comes to belong", () => {
  test("in the frame its middle lies on, or in none", () => {
    const { doc, frame, note, other } = scene();
    moveShapes(doc, [note], 700, 0, LOCAL);
    moveShapes(doc, [other], -800, 0, LOCAL);
    settleShapes(doc, [note, other], LOCAL);
    expect(parentOf(doc, note)).toBeUndefined();
    expect(parentOf(doc, other)).toBe(frame);
  });

  test("a frame goes into another one, never into itself nor what is in it", () => {
    const { doc, frame } = scene();
    const inner = addShape(doc, { type: "frame", x: 1000, y: 1000, w: 300, h: 300 }, LOCAL);
    const deep = addShape(doc, { type: "frame", x: 1050, y: 1050, w: 200, h: 200, parent: inner }, LOCAL);
    moveShapes(doc, [inner], -900, -900, LOCAL);
    settleShapes(doc, [inner], LOCAL);
    expect(parentOf(doc, inner)).toBe(frame);
    expect(parentOf(doc, deep)).toBe(inner);
  });

  test("a group left half over a frame isn't torn apart when that frame moves", () => {
    const doc = canvas();
    const frame = addShape(doc, { type: "frame", x: 0, y: 0, w: 400, h: 400 }, LOCAL);
    const pieces = [300, 420, 540].map((x) => addShape(doc, { type: "note", x, y: 40, w: 100, h: 100 }, LOCAL));
    groupShapes(doc, pieces, { id: "card" }, LOCAL);
    settleShapes(doc, pieces, LOCAL);
    // Its middle is out of the frame, though one piece lies on it.
    expect(pieces.map((id) => parentOf(doc, id))).toEqual([undefined, undefined, undefined]);
    moveShapes(doc, pieces, -200, 0, LOCAL);
    settleShapes(doc, pieces, LOCAL);
    expect(pieces.map((id) => parentOf(doc, id))).toEqual([frame, frame, frame]);
  });

  test("an arrow belongs to no frame, and what already is where it lies changes nothing", () => {
    const { doc, note, arrow } = scene();
    const before = Y.encodeStateVector(doc);
    settleShapes(doc, [note, arrow, "gone"], LOCAL);
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });
});

describe("a canvas read as it changes", () => {
  test("a shape nobody touched stays the same one", () => {
    const { doc, frame, note, other, arrow } = scene();
    const reader = canvasReader(doc);
    const first = reader.read();
    expect(first).toEqual(read(doc));
    expect(reader.read()).toBe(first);

    moveShapes(doc, [other], 10, 0, LOCAL);
    const second = reader.read();
    expect(second).toEqual(read(doc));
    expect(second.byId.get(other)?.x).toBe(910);
    for (const id of [frame, note, arrow]) expect(second.byId.get(id)).toBe(first.byId.get(id) as ShapeView);

    updateShape(doc, note, { text: "Buy flour" }, LOCAL);
    addShape(doc, { type: "note", x: 0, y: 900 }, LOCAL);
    deleteShapes(doc, [other], LOCAL);
    putShapeGroups(doc, [{ id: "card" }], LOCAL);
    expect(reader.read()).toEqual(read(doc));
    setParent(doc, [note], null, LOCAL);
    groupShapes(doc, [note, frame], { id: "both" }, LOCAL);
    expect(reader.read()).toEqual(read(doc));

    // Stopped, it hears of nothing more, and what it is asked for next is read whole.
    reader.stop();
    deleteShapes(doc, [frame], LOCAL);
    expect(reader.read()).toEqual(read(doc));
    moveShapes(doc, [note], 5, 5, LOCAL);
    expect(reader.read()).toEqual(read(doc));
  });
});
