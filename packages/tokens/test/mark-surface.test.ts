import { describe, expect, test } from "bun:test";
import { contrastRatio } from "../src/accent";
import { dark, light } from "../src/generated";
import { type MarkSurface, markOnDark, markSurface, turnedMark } from "../src/mark-surface";

const SURFACES: Record<MarkSurface, string[]> = {
  dark: [dark.bg, dark.raised, dark.raised2, dark.sunken],
  light: [light.bg, light.raised, light.sunken],
};
const SIDE = 32;
const bytes = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** A mark in `ink`: a disc on see-through ground, or a glyph on a `tile` of its own. */
function mark(ink: string, tile?: string) {
  const rgb = new Uint8Array(SIDE * SIDE * 3);
  const alpha = new Uint8Array(SIDE * SIDE);
  for (let i = 0; i < alpha.length; i++) {
    const far = Math.hypot((i % SIDE) - SIDE / 2, Math.floor(i / SIDE) - SIDE / 2);
    const drawn = far < SIDE / 4;
    rgb.set(bytes(drawn || !tile ? ink : tile), i * 3);
    alpha[i] = drawn || (tile && far < SIDE / 2) ? 255 : 0;
  }
  return { rgb, alpha, middle: (SIDE / 2) * SIDE + SIDE / 2 };
}
const inkAt = (rgb: Uint8Array, i: number) =>
  `#${[...rgb.subarray(i * 3, i * 3 + 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
/** The mark's ink as it is drawn on each theme. */
function drawn(ink: string) {
  const { rgb, alpha, middle } = mark(ink);
  const at = (on: MarkSurface) => inkAt(turnedMark(rgb, alpha, on) ?? rgb, middle);
  return { dark: at("dark"), light: at("light") };
}

describe("a mark with no ground of its own", () => {
  test("in black, near black, white or a deep blue, it reads on every surface of both themes", () => {
    for (const ink of ["#000000", "#24292f", "#1a1a1a", "#ffffff", "#f4f4f5", "#0c1a4b"]) {
      const shown = drawn(ink);
      for (const on of ["dark", "light"] as const)
        for (const surface of SURFACES[on])
          expect([ink, on, surface, contrastRatio(shown[on], surface) >= 3]).toEqual([ink, on, surface, true]);
    }
  });

  test("where it reads already it is the maker's file: a dark one on light, a white one on dark, colors on both", () => {
    const { rgb, alpha } = mark("#24292f");
    expect(turnedMark(rgb, alpha, "light")).toBeNull();
    const white = mark("#ffffff");
    expect(turnedMark(white.rgb, white.alpha, "dark")).toBeNull();
    // A yellow is as light as white: its color is what stands.
    for (const color of ["#ff0033", "#ffcc00", "#1db954", "#0866ff", "#ff6600"]) {
      const one = mark(color);
      expect([color, turnedMark(one.rgb, one.alpha, "dark")]).toEqual([color, null]);
      expect([color, turnedMark(one.rgb, one.alpha, "light")]).toEqual([color, null]);
    }
  });

  test("a color too deep for dark keeps its hue: a blue stays a blue", () => {
    const [r, g, b] = bytes(drawn("#0c1a4b").dark) as [number, number, number];
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });
});

test("a mark on its own tile is never touched, whatever the theme", () => {
  for (const [ink, tile] of [
    ["#ffffff", "#000000"],
    ["#000000", "#ffffff"],
    ["#ffffff", "#0866ff"],
  ] as const) {
    const { rgb, alpha } = mark(ink, tile);
    expect(turnedMark(rgb, alpha, "dark")).toBeNull();
    expect(turnedMark(rgb, alpha, "light")).toBeNull();
  }
});

test("a one-color mark: lifted on dark only when it sinks there, and only until it reads", () => {
  for (const color of ["#ff4f00", "#4285f4", "#34a853"]) expect(markOnDark(color)).toBe(color);
  for (const color of ["#1f40ed", "#632ca6", "#0052cc", "#000000"]) {
    const ratio = contrastRatio(markOnDark(color), dark.raised2);
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(ratio).toBeLessThan(3.3);
  }
});

test("an address names dark or light, or no surface", () => {
  expect([markSurface("dark"), markSurface("light"), markSurface("blue"), markSurface(undefined)]).toEqual([
    "dark",
    "light",
    undefined,
    undefined,
  ]);
});
