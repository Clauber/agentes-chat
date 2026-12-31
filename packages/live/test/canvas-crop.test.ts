import { describe, expect, test } from "bun:test";
import { cropFrom, cropShare, cropWindow, dragCrop, fullImageBox } from "../src/canvas";

describe("the window that crops a picture", () => {
  // The right half of a picture 400 wide.
  const half = { x: 0.5, y: 0, w: 0.5, h: 1 };
  const window = { x: 100, y: 100, w: 200, h: 100 };
  const full = fullImageBox({ ...window, crop: half });

  test("a cropped picture's whole extent goes past its box", () => {
    expect(full).toEqual({ x: -100, y: 100, w: 400, h: 100 });
    expect(cropWindow(full, half)).toEqual(window);
    expect(cropShare(full, window)).toEqual(half);
  });

  test("moved whole it keeps its size and never leaves the picture", () => {
    expect(dragCrop(window, full, null, { x: 500, y: 0 }, 16)).toEqual(window);
    expect(dragCrop(window, full, null, { x: -50, y: 30 }, 16)).toEqual({ ...window, x: 50 });
  });

  test("by a side the other one stays, no farther than the picture and no nearer than the least", () => {
    expect(dragCrop(window, full, [-1, 0], { x: -400, y: 0 }, 16)).toEqual({ x: -100, y: 100, w: 400, h: 100 });
    expect(dragCrop(window, full, [1, 0], { x: -500, y: 0 }, 16)).toEqual({ x: 100, y: 100, w: 16, h: 100 });
    // By a corner, both of its sides. A picture smaller than the least is kept whole.
    expect(dragCrop(window, full, [1, 1], { x: -100, y: -20 }, 16)).toEqual({ x: 100, y: 100, w: 100, h: 80 });
    expect(dragCrop(window, full, [0, -1], { x: 0, y: 90 }, 400)).toEqual(window);
  });

  test("what it keeps is the picture's new box and the part shown; over all of it there is no crop", () => {
    const kept = { x: 0, y: 100, w: 100, h: 50 };
    expect(cropFrom(kept, full)).toEqual({ box: kept, crop: { x: 0.25, y: 0, w: 0.25, h: 0.5 } });
    expect(cropFrom(full, full).crop).toBeNull();
  });
});
