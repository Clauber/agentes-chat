import { expect, test } from "bun:test";
import { CAMERA, islandSides, islandSize, islandTop } from "../src/features/island/logic";
import { TOAST_SIDE } from "../src/ui/fold-room";

const phone = { width: 390, camera: false, openHeight: 260, openMax: 640, touch: 48 };

test("opening a notice preserves both edges on a phone, a folded pane or a tablet", () => {
  for (const width of [280, 320, 390, 430, 768, 1024]) {
    const room = { ...phone, width };
    const closed = islandSize("pill", room);
    expect(closed.h).toBe(phone.touch);
    expect(islandSize("open", room).w).toBe(closed.w);
    expect(closed.w).toBeLessThanOrEqual(width - 2 * TOAST_SIDE);
    expect((width - islandSize("small", room).w) / 2).toBeGreaterThanOrEqual(phone.touch);
  }
  expect(islandSize("pill", { ...phone, width: 1024 }).w).toBe(islandSize("pill", { ...phone, width: 768 }).w);
});

test("a persistent request clears the bar, a new one starts at the same height it opens at", () => {
  for (const os of ["ios", "android"] as const) {
    const inset = os === "ios" ? 44 : 24;
    const at = { inset, camera: false, os };
    expect(islandTop("small", at)).toBeGreaterThan(inset + 44);
    expect(islandTop("pill", at)).toBe(islandTop("open", at));
    expect(islandTop("open", at)).toBeGreaterThanOrEqual(inset);
    // A call's bar stands over all of it.
    expect(islandTop("small", { ...at, bars: 48 })).toBe(islandTop("small", at) + 48);
  }
  const camera = { inset: 59, camera: true, os: "ios" } as const;
  expect(islandTop("small", camera) + CAMERA.height).toBeLessThanOrEqual(59);
  expect(islandTop("pill", camera)).toBeGreaterThanOrEqual(59);
});

test("on an iPhone Duo a persistent request stands right under the bar's title, however it is held", () => {
  // Its title is from 26 to 70. Closed or on its side it has no top inset; upright the inset takes the bar's line.
  for (const inset of [0, 82]) {
    const top = islandTop("small", { inset, camera: false, os: "ios" });
    expect(top).toBeGreaterThanOrEqual(70);
    expect(top).toBeLessThan(100);
  }
});

test("an iPhone Duo's camera and clock at a side of the window: a notice's words end before them, never its glass", () => {
  const system = { left: 0, right: 84 };
  const { words, glass } = islandSides("pill", { system, room: null, page: 344 });
  expect(words).toEqual({ left: 0, right: 84 });
  expect(glass).toEqual({ left: 0, right: 0 });
  // Folded like a book, all of it past the fold, and still clear of the clock.
  const past = islandSides("open", { system, room: { left: 480, right: 0 }, page: 480 });
  expect(past.words).toEqual({ left: 480, right: 84 });
  expect(past.glass.left).toBe(480);
});

test("beside the list, what a request leaves as it waits stands over the page alone", () => {
  const at = { system: { left: 0, right: 84 }, room: null, page: 344 };
  expect(islandSides("small", at).words).toEqual({ left: 344, right: 84 });
  expect(islandSides("small", at).glass.left).toBe(344);
  expect(islandSides("small", { ...at, page: 0 }).words.left).toBe(0);
});

test("the camera has room above the text and the waiting reminder leaves it clear", () => {
  const camera = { ...phone, camera: true, touch: 44 };
  const closed = islandSize("pill", camera);
  expect(closed.h).toBe(islandSize("pill", phone).h);
  expect(islandSize("open", camera).w).toBe(closed.w);
  expect(islandSize("small", camera).w).toBeGreaterThan(CAMERA.width);
  expect(islandSize("small", phone).h).toBeGreaterThanOrEqual(phone.touch);
});
