import { describe, expect, test } from "bun:test";
import { contrastRatio } from "../src/accent";
import { dark, darkTones, light } from "../src/generated";
import { type MarkSurface, markOnDark, markQuery, markSurface, turnedMark } from "../src/mark-surface";

/** A mark has one picture for every tone of the dark theme. */
const SURFACES: Record<MarkSurface, string[]> = {
  dark: [dark, ...Object.values(darkTones).map((tone) => ({ ...dark, ...tone }))].flatMap((t) => [
    t.bg,
    t.raised,
    t.raised2,
    t.sunken,
  ]),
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
  const at = (on: MarkSurface) => inkAt(turnedMark(rgb, alpha, SIDE, on) ?? rgb, middle);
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

  test("a slate, dark as ink, is drawn near white on dark whatever its tint", () => {
    for (const ink of ["#0f172a", "#111827", "#1e293b"])
      expect(contrastRatio(drawn(ink).dark, dark.raised2)).toBeGreaterThan(12);
  });

  test("where it reads already it is the maker's file: a dark one on light, a white one on dark, colors on both", () => {
    const { rgb, alpha } = mark("#24292f");
    expect(turnedMark(rgb, alpha, SIDE, "light")).toBeNull();
    const white = mark("#ffffff");
    expect(turnedMark(white.rgb, white.alpha, SIDE, "dark")).toBeNull();
    // A yellow is as light as white: its color is what stands.
    for (const color of ["#ff0033", "#ffcc00", "#1db954", "#0866ff", "#ff6600"]) {
      const one = mark(color);
      expect([color, turnedMark(one.rgb, one.alpha, SIDE, "dark")]).toEqual([color, null]);
      expect([color, turnedMark(one.rgb, one.alpha, SIDE, "light")]).toEqual([color, null]);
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
    expect(turnedMark(rgb, alpha, SIDE, "dark")).toBeNull();
    expect(turnedMark(rgb, alpha, SIDE, "light")).toBeNull();
  }
});

describe("a mark of several parts", () => {
  const BIG = 64;
  const RED = "#e62828";
  type Shape = (x: number, y: number) => boolean;
  const disc =
    (cx: number, cy: number, r: number): Shape =>
    (x, y) =>
      Math.hypot(x - cx, y - cy) < r;
  const box =
    (left: number, top: number, right: number, bottom: number): Shape =>
    (x, y) =>
      x > left && x < right && y > top && y < bottom;
  /** Shapes painted one over the other, their edges smoothed as a real icon's are; `#rrggbbaa` is a see-through one. */
  function picture(...layers: [Shape, string | ((x: number) => number[])][]) {
    const rgb = new Uint8Array(BIG * BIG * 3);
    const alpha = new Uint8Array(BIG * BIG);
    const fine = [0.125, 0.375, 0.625, 0.875];
    for (let i = 0; i < alpha.length; i++) {
      const hits = fine.flatMap((dy) =>
        fine.flatMap((dx) => {
          const [x, y] = [(i % BIG) + dx, Math.floor(i / BIG) + dy];
          const top = layers.filter(([shape]) => shape(x, y)).at(-1)?.[1];
          if (!top) return [];
          const solid = typeof top === "string" && top.length > 7 ? Number.parseInt(top.slice(7), 16) / 255 : 1;
          return [{ ink: typeof top === "string" ? bytes(top) : top(x), solid }];
        }),
      );
      if (hits.length === 0) continue;
      const paint = hits.reduce((sum, { solid }) => sum + solid, 0);
      rgb.set(
        [0, 1, 2].map((c) => hits.reduce((sum, { ink, solid }) => sum + (ink[c] as number) * solid, 0) / paint),
        i * 3,
      );
      alpha[i] = (paint / 16) * 255;
    }
    return { rgb, alpha };
  }
  type Picture = ReturnType<typeof picture>;
  const inkOn = ({ rgb, alpha }: Picture, on: MarkSurface, x: number, y: number) =>
    inkAt(turnedMark(rgb, alpha, BIG, on) ?? rgb, y * BIG + x);
  const reads = (ink: string, on: MarkSurface) => SURFACES[on].every((s) => contrastRatio(ink, s) >= 3);

  // The ink that sinks into each surface, and the one that stands there.
  for (const [on, sunk, plain] of [
    ["dark", "#000000", "#ffffff"],
    ["light", "#ffffff", "#000000"],
  ] as const) {
    test(`on ${on}, a shape beside or against a dot or a gray one is turned; what stood is as drawn`, () => {
      for (const [other, ink] of [
        [disc(52, 12, 9), RED],
        [box(20, 4, 40, 18), RED],
        [box(48, 18, 62, 58), "#808080"],
      ] as const) {
        const made = picture([box(6, 18, 44, 58), sunk], [other, ink]);
        expect(reads(inkOn(made, on, 24, 40), on)).toBe(true);
        const [x, y] = other(52, 12) ? [52, 12] : other(30, 10) ? [30, 10] : [55, 40];
        expect(inkOn(made, on, x, y)).toBe(ink);
      }
    });

    test(`on ${on}, a soft fringe too faint to be seen there never passes for the shape it runs around`, () => {
      const gray = on === "dark" ? "#64646496" : "#aaaaaa96";
      for (const [shape, around] of [
        [box(6, 18, 44, 58), box(4, 16, 46, 60)],
        [disc(24, 40, 16), disc(24, 40, 18)],
        [disc(24, 40, 16), disc(24, 40, 22)],
      ] as const)
        for (const dot of [[], [[disc(55, 12, 7), RED] as [Shape, string]]]) {
          const made = picture([around, gray], [shape, sunk], ...dot);
          expect(reads(inkOn(made, on, 24, 40), on)).toBe(true);
          if (dot.length) expect(inkOn(made, on, 55, 12)).toBe(RED);
        }
    });

    test(`on ${on}, a part drawn on another, or carrying one, is as its maker drew it`, () => {
      for (const made of [
        picture([disc(32, 32, 30), plain], [box(26, 14, 38, 50), sunk]),
        picture([disc(32, 32, 30), sunk], [box(26, 14, 38, 50), plain]),
        // A letter the tile's own edge cuts.
        picture([box(-1, -1, 65, 65), sunk], [box(26, 20, 65, 44), RED]),
        picture([disc(32, 32, 30), sunk], [disc(32, 32, 26), RED]),
      ]) {
        // The picture's corner is see-through, as a tile's is.
        made.alpha.fill(0, 0, 3);
        expect(turnedMark(made.rgb, made.alpha, BIG, on)).toBeNull();
      }
    });

    test(`on ${on}, an accent keeps its color in a turned mark however small, and a thin colored edge is none`, () => {
      for (const dot of [disc(54, 10, 4), disc(54, 10, 1.6), disc(30, 30, 4)]) {
        const made = picture([box(6, 18, 44, 58), sunk], [dot, RED]);
        const [x, y] = dot(30, 30) ? [30, 30] : [54, 10];
        expect(inkOn(made, on, x, y)).toBe(RED);
        expect(reads(inkOn(made, on, 12, 50), on)).toBe(true);
      }
      const edged = picture([box(6, 18, 44, 58), sunk], [box(44, 18, 45, 58), RED]);
      const [r, g, b] = bytes(inkOn(edged, on, 44, 40)) as [number, number, number];
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(3);
    });
  }

  test("a tile whose letter or band runs to its edge, or whose other half is light, is as its maker drew it", () => {
    const [round, square] = [disc(32, 32, 30), box(4, 4, 60, 60)];
    for (const tile of [round, square])
      for (const across of [box(24, 18, 40, 64), box(0, 26, 64, 38), box(27, 0, 37, 64), box(32, 0, 64, 64)])
        for (const [ink, over] of [
          ["#000000", "#ffffff"],
          ["#111827", "#e8e8e8"],
          ["#14264d", "#8fb0e8"],
        ] as const)
          for (const [ground, light] of [
            [ink, over],
            [over, ink],
          ] as const) {
            const made = picture([tile, ground], [(x, y) => tile(x, y) && across(x, y), light]);
            for (const on of ["dark", "light"] as const)
              expect([ground, light, on, turnedMark(made.rgb, made.alpha, BIG, on)]).toEqual([ground, light, on, null]);
          }
    const navy = picture([square, "#14264d"], [box(26, 20, 38, 60), "#ffffff"]);
    expect(turnedMark(navy.rgb, navy.alpha, BIG, "dark")).toBeNull();
  });

  test("a word in one ink is turned whole, also its letter between two colored bars", () => {
    const made = picture(
      [box(4, 20, 18, 44), RED],
      [box(8, 20, 14, 44), "#111111"],
      [box(24, 20, 28, 44), "#111111"],
      [box(34, 20, 46, 44), "#111111"],
    );
    const word = [inkOn(made, "dark", 11, 32), inkOn(made, "dark", 26, 32), inkOn(made, "dark", 40, 32)];
    expect(word).toEqual(Array(3).fill(word[0]));
    expect(reads(word[0] as string, "dark")).toBe(true);
    expect(inkOn(made, "dark", 5, 32)).toBe(RED);
  });

  test("near-blacks are one ink: no letter is left with dark spots", () => {
    const made = picture([box(6, 18, 44, 58), "#000000"], [box(24, 40, 26, 42), "#0b0b0b"], [disc(54, 10, 8), RED]);
    expect(reads(inkOn(made, "dark", 24, 40), "dark")).toBe(true);
  });

  test("a band on a hat whose paint is all but solid is as its maker drew it", () => {
    const hat = disc(32, 32, 30);
    const made = picture([hat, `${RED}f5`], [(x, y) => hat(x, y) && box(0, 26.5, 64, 38.5)(x, y), "#000000f5"]);
    expect(turnedMark(made.rgb, made.alpha, BIG, "dark")).toBeNull();
  });

  test("a faint halo around a thin deep blue ring is as drawn, and doesn't keep the ring dark", () => {
    const ring =
      (from: number, to: number): Shape =>
      (x, y) =>
        !disc(32, 32, from)(x, y) && disc(32, 32, to)(x, y);
    const made = picture([ring(15, 27), "#3c82ff4d"], [ring(20, 22), "#14264d"]);
    expect(reads(inkOn(made, "dark", 52, 32), "dark")).toBe(true);
    expect(inkOn(made, "dark", 56, 32)).toBe("#3c82ff");
  });

  test("a letter's smoothed edge moves with it, also where its color only just stands", () => {
    const frame: Shape = (x, y) => !disc(32, 32, 27)(x, y) && disc(32, 32, 30)(x, y);
    const made = picture(
      [frame, "#015664"],
      [box(24, 16, 40, 48), "#01525fcc"],
      [box(24, 30, 26, 34), "#015664cc"],
      [box(26, 18, 38, 46), "#01525f"],
    );
    expect(reads(inkOn(made, "dark", 32, 32), "dark")).toBe(true);
    expect(reads(inkOn(made, "dark", 24, 32), "dark")).toBe(true);
  });

  test("two dark parts beside a dot each read, the black one in white, the blue one in its own hue", () => {
    const made = picture([box(4, 20, 24, 60), "#000000"], [box(28, 20, 48, 60), "#0c1a4b"], [disc(54, 10, 8), RED]);
    const [black, blue] = [inkOn(made, "dark", 14, 40), inkOn(made, "dark", 38, 40)];
    expect([reads(black, "dark"), reads(blue, "dark")]).toEqual([true, true]);
    const [r, g, b] = bytes(blue) as [number, number, number];
    expect([new Set(bytes(black)).size, b > g && g > r]).toEqual([1, true]);
  });

  test("a gradient that starts dark is never cut, and a shadow under a tile stays a shadow", () => {
    const fading = picture([disc(32, 32, 30), (x) => [x * 2, 0, x * 4]]);
    const shaded = picture([box(8, 8, 62, 62), "#141414"], [box(2, 2, 56, 56), "#ffffff"], [disc(28, 28, 12), RED]);
    for (const { rgb, alpha } of [fading, shaded]) expect(turnedMark(rgb, alpha, BIG, "dark")).toBeNull();
  });
});

test("a one-color mark: lifted on dark only when it sinks there, and only until it reads", () => {
  for (const color of ["#ff4f00", "#4285f4", "#34a853"]) expect(markOnDark(color)).toBe(color);
  for (const color of ["#1f40ed", "#632ca6", "#0052cc", "#000000"]) {
    const ratio = Math.min(...SURFACES.dark.map((s) => contrastRatio(markOnDark(color), s)));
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
  expect(new URLSearchParams(markQuery("dark")).get("on")).toBe("dark");
});
