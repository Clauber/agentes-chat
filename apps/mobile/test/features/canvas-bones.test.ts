import { expect, test } from "bun:test";
import { arrowLine, canvasPreview, shapeBounds } from "@agenteschat/live/canvas";
import { fillOf, paperOf } from "../../src/features/live-files/canvas/board";
import { bonesOf } from "../../src/features/live-files/canvas/bones";
import { canvasOf } from "../canvas-made";

test("a canvas on its way stands where it will, in its own colours, and says none of its words", () => {
  const { doc, view, idOf, thing } = canvasOf({
    fair: { type: "frame", name: "Fair", x: 0, y: 0, w: 800, h: 600, fill: "#cfe3ff" },
    tent: { type: "note", text: "Tents", color: "pink", x: 40, y: 40, w: 200, h: 200, parent: "fair" },
    lamp: { type: "note", text: "Lamps", x: 500, y: 40, w: 200, h: 200, parent: "fair" },
    way: { type: "arrow", from: { shape: "tent" }, to: { shape: "lamp" } },
    title: { type: "text", text: "Kits", x: 900, y: 0, w: 320, h: 40 },
    page: { type: "html", artifact: "f1", x: 900, y: 200, w: 300, h: 200 },
  });
  const bones = bonesOf(canvasPreview(doc));
  const [fair, tent, way, page] = ["fair", "tent", "way", "page"].map((name) => bones.byId.get(idOf(name)));
  expect(fair && fillOf(fair)).toBe(fillOf(thing("fair")));
  expect(tent && paperOf(tent.color)).toBe(paperOf("pink"));
  // An arrow goes the way it will, with nothing said of what it is tied to.
  expect(way && arrowLine(way, bones.byId)).toEqual(arrowLine(thing("way"), view.byId));
  expect(page && shapeBounds(page, bones.byId)).toEqual({ x: 900, y: 200, w: 300, h: 200 });
  expect(bones.byId.has(idOf("title"))).toBe(false);
  expect(bones.list.some((one) => "text" in one || "name" in one)).toBe(false);
});
