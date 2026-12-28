import { describe, expect, test } from "bun:test";
import { AGENT_GRADIENTS, gradientOf } from "@agenteschat/ui/agent/engine";
import { contrastRatio } from "../src/lib/nav";
import { LIGHT_ART } from "../src/sky/clear-sky";
import {
  agentDeepest,
  BAR_CLOUDS,
  barCloudAt,
  CLOUD_ART,
  depthShift,
  FOLDS,
  fieldLines,
  placesOn,
  SKY_CLOUDS,
  type SkyPlace,
  skyRows,
  skyTones,
  starCells,
} from "../src/sky/pixel-sky";
import { appColors } from "../src/ui/palette";

const CELL = 4;
const PAGES = [appColors("light"), appColors("dark")];
const DEPTHS = ["far", "mid", "near"] as const;

describe("the workspace's sky in cells", () => {
  test("the opening's sky, come down to the header, is the header's own, cell by cell", () => {
    for (const { dark } of [{ dark: true }, { dark: false }]) {
      const lines = (height: number) => fieldLines({ rows: skyRows(height, CELL), cell: CELL, dark, melt: 92 });
      const header = lines(511);
      const whole = lines(960);
      expect(whole.length).toBeGreaterThan(header.length);
      expect(Array.from(whole.slice(-header.length))).toEqual(Array.from(header));
      // The dither goes by a cell's own row in the picture: both begin on the same one of its four.
      expect(((whole.length - header.length) / 4) % 4).toBe(0);
    }
  });

  test("it melts into the page: its last row shows next to nothing, and what is over its foot is whole", () => {
    const rows = skyRows(300, CELL);
    const lines = fieldLines({ rows, cell: CELL, dark: true, melt: 92 });
    const shown = Array.from({ length: rows }, (_, row) => lines[row * 4 + 3] ?? 0);
    expect(shown.at(-1)).toBeLessThan(0.01);
    expect(shown.slice(0, rows - Math.ceil(92 / CELL)).every((part) => part === 1)).toBe(true);
    expect(shown.every((part, i) => i === 0 || part <= (shown[i - 1] ?? 0))).toBe(true);
  });

  test("the workspace's name reads over every tone of it, in both themes, on the Cloud and on a server of one's own", () => {
    for (const page of PAGES)
      for (const hour of ["day", "dusk"] as const)
        for (const tone of skyTones(hour, page.bg)) expect(contrastRatio(page.ink, tone)).toBeGreaterThan(4.5);
  });

  test("an agent's name reads over its own sky, in both themes, whatever its color", () => {
    // The palette's and the ends of what a person may pick by hand.
    for (const color of [...Object.keys(AGENT_GRADIENTS), "#000000", "#ffffff", "#ffe600", "#7a0019"])
      for (const [page, dark] of [
        [appColors("light"), false],
        [appColors("dark"), true],
      ] as const) {
        const tones = skyTones("day", page.bg, agentDeepest(gradientOf(color), dark));
        const least = Math.min(...tones.map((tone) => contrastRatio(page.ink, tone)));
        expect({ color, dark, reads: least > 4.5 }).toEqual({ color, dark, reads: true });
      }
  });

  test("a cloud's rows are all as wide", () => {
    for (const [shape, art] of Object.entries(CLOUD_ART))
      expect({ shape, wide: new Set(art.map((row) => row.length)).size }).toEqual({ shape, wide: 1 });
  });

  test("the sun and the moon take the same room, so a change of theme moves nothing under them", () => {
    const [sun, moon] = [LIGHT_ART.sun, LIGHT_ART.moon].map((art) => art.map((row) => row.length));
    expect(new Set(sun).size).toBe(1);
    expect(moon).toEqual(sun);
  });

  test("no star stands where the sky melts into the page", () => {
    const [columns, rows, clear] = [101, 128, 23];
    const { cells } = starCells(columns, rows, clear, appColors("dark").bg);
    const lit = Array.from({ length: columns * rows }, (_, i) => cells[i * 4 + 3] !== 0);
    expect(lit.slice(0, columns * (rows - clear)).some(Boolean)).toBe(true);
    expect(lit.slice(columns * (rows - clear)).some(Boolean)).toBe(false);
  });
});

describe("its depths", () => {
  test("a pull leaves the far clouds behind and takes the near ones ahead of the page", () => {
    // What each goes down on the screen: with the page, and by itself.
    const down = DEPTHS.map((depth) => 80 + depthShift(depth, -80));
    expect(down).toEqual([...down].sort((a, b) => a - b));
    expect(down[0]).toBeGreaterThan(0);
    expect(down[0]).toBeLessThan(80);
    expect(down[2]).toBeGreaterThan(80);
  });

  test("the scroll takes the near ones up first, and nothing jumps where one gives way to the other", () => {
    const up = DEPTHS.map((depth) => 40 - depthShift(depth, 40));
    expect(up).toEqual([...up].sort((a, b) => a - b));
    expect(up[0]).toBeGreaterThan(0);
    for (const depth of DEPTHS)
      for (const at of [0, FOLDS.to])
        expect(Math.abs(depthShift(depth, at + 0.5) - depthShift(depth, at - 0.5))).toBeLessThan(1);
  });

  test("folded, a cloud of the bar goes up far slower than the list and never leaves the bar for good", () => {
    const bar = 116;
    for (const place of BAR_CLOUDS) {
      const tall = CLOUD_ART[place.shape].length * CELL;
      const at = (y: number) => barCloudAt(place, tall, bar, y);
      expect(at(0)).toBe(place.y);
      for (let y = 0; y < 20_000; y += 250) {
        expect(at(y)).toBeGreaterThanOrEqual(-tall);
        expect(at(y)).toBeLessThan(bar);
        const gone = at(y) - at(y + 100);
        // Or it has just come in again under the bar.
        if (gone > 0) expect(gone).toBeLessThan(15);
      }
    }
  });
});

describe("a wider screen", () => {
  /** The widest stretch across with nothing in it, of what stands at a height. */
  const bare = (places: readonly SkyPlace[], width: number) => {
    const at = places.map((place) => place.x).sort((a, b) => a - b);
    return Math.max(...at.map((x, i) => (at[i + 1] ?? width + (at[0] ?? 0)) - x));
  };
  test("its clouds stand no farther apart than a phone's, and none is lost off its side", () => {
    const header = SKY_CLOUDS.slice(0, 2);
    const phone = bare(placesOn(header, 402), 402);
    for (const width of [430, 744, 1024, 1366]) {
      const places = placesOn(header, width);
      expect(places.every((place) => place.x < width)).toBe(true);
      expect(bare(places, width)).toBeLessThan(phone * 1.5);
    }
  });
});
