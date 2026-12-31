import type { CanvasPreview, CanvasView, ShapeView } from "@agenteschat/live/canvas";

/**
 * What the server says of a canvas (its bounds and its largest things), as things that can be drawn while the file
 * itself is on its way (ADR 0339). No words: what is there comes cut, and these would change as the real ones come.
 */
export function bonesOf({ shapes }: CanvasPreview): CanvasView {
  const list = shapes.flatMap(({ text: _words, color, line, ...shape }, i): ShapeView[] => {
    const bone = { ...shape, z: String(i) };
    switch (shape.type) {
      case "text":
        return [];
      case "arrow":
        return line ? [{ ...bone, from: { x: line.x1, y: line.y1 }, to: { x: line.x2, y: line.y2 } }] : [];
      case "note":
        return [{ ...bone, ...(color ? { color: color as NonNullable<ShapeView["color"]> } : {}) }];
      case "frame":
      case "shape":
        return [{ ...bone, ...(color ? { fill: color } : {}) }];
      // A page, a file and a picture still being made: a quiet block, as a picture that didn't come yet.
      case "html":
      case "file":
      case "pending":
        return [{ ...bone, type: "image" }];
      default:
        return [bone];
    }
  });
  return { list, byId: new Map(list.map((one) => [one.id, one])), groups: [] };
}
