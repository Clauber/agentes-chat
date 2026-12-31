import { expect, test } from "bun:test";
import { EYES, FACE, type HorizonLight, horizonPicture, horizonRoom, MARGIN } from "../src/home-team/horizon";

/**
 * The team over the horizon on a phone's Home Screen (ADR 0307, addendum of 2026-12-30), at the sizes phones and tablets
 * give a widget: from one row of an Android's grid to a tablet's, with bare heads and with the tallest hat there is.
 */

const SIZES = [
  [128, 200],
  [148, 148],
  [158, 158],
  [170, 170],
  [180, 96],
  [180, 200],
  [280, 180],
  [305, 141],
  [321, 148],
  [338, 158],
  [364, 170],
  [392, 96],
  [392, 200],
  [392, 300],
  [420, 140],
  [720, 340],
] as const;
const LIGHTS: HorizonLight[] = ["dawn", "day", "dusk", "night"];
/** A sleeping agent's closed eyes end here, in cells from the top of its head. */
const CLOSED = 10;

const team = (count: number, hat = 0, from = 0) =>
  Array.from({ length: count }, (_, i) => ({ id: `${from + i}`, hat }));

/** Every size with nobody up, one, three or as many as there may be, in as many lines as it has. */
function* skies(light: HorizonLight, counts = [0, 1, 3, 7], hats = [0, 8]) {
  for (const [width, height] of SIZES)
    for (const count of counts)
      for (const hat of hats) {
        const up = team(count, hat);
        const { words, lines: most } = horizonRoom(width, height, up);
        for (const lines of [1, 2] as const) {
          if (lines > most) continue;
          const low = team(6, hat, count);
          const sky = horizonPicture({ width, height, light, up, low, words: { width: words, lines } });
          // Where the phones write: 17 points at 15 from the top, then lines of 13.
          const said = { right: MARGIN + sky.room, bottom: lines === 2 ? 73 : 55 };
          yield {
            sky,
            width,
            height,
            hat,
            said,
            name: `${width}x${height}, ${count} up, hat ${hat}, ${lines} lines, ${light}`,
          };
        }
      }
}

test("an agent is whole down to the edge it looks over, hat included, and never behind the words", () => {
  const wrong: string[] = [];
  for (const { sky, width, height, hat, said, name } of skies("night")) {
    const cell = sky.side / FACE;
    for (const { x, y } of sky.faces) {
      if (x < 0 || x + sky.side > width || y - hat * cell < 0) wrong.push(`${name}: cut by the edge`);
      if (y >= height || y + sky.side < height) wrong.push(`${name}: not on the edge`);
      if (x < said.right && y - hat * cell < said.bottom) wrong.push(`${name}: behind the words`);
    }
  }
  expect(wrong).toEqual([]);
});

test("whoever works has their eyes in sight, three of them on the smallest widget", () => {
  for (const { sky, height, name } of skies("night", [1, 3, 7])) {
    const awake = sky.faces.filter((f) => !f.asleep);
    const seen = awake.filter((f) => f.y + (EYES * sky.side) / FACE <= height);
    expect([name, seen.length]).toEqual([name, awake.length]);
    if (awake.length > 1) expect([name, awake.length >= 3]).toEqual([name, true]);
  }
});

test("whoever rests has their closed eyes in sight when nobody is at work", () => {
  for (const { sky, height, name } of skies("night", [0], [0])) {
    const seen = sky.faces.filter((f) => f.asleep && f.y + (CLOSED * sky.side) / FACE <= height);
    expect([name, seen.length]).toEqual([name, sky.faces.length]);
  }
});

test("no cloud and no star is behind the words, nor a star behind somebody, whom a clear Home Screen sees through", () => {
  const wrong: string[] = [];
  for (const light of LIGHTS)
    for (const { sky, hat, said, name } of skies(light, [3], [8])) {
      const hats = (hat * sky.side) / FACE;
      for (const [i, color] of sky.cells.entries()) {
        // What shines is white, as no sky is.
        if (color !== 0xffffffff) continue;
        const x = (i % sky.cols) * sky.cell;
        const y = Math.floor(i / sky.cols) * sky.cell;
        if (x >= MARGIN && x < said.right && y >= MARGIN && y < said.bottom) wrong.push(`${name}: behind the words`);
        if (light !== "day" && sky.faces.some((f) => x >= f.x && x < f.x + sky.side && y >= f.y - hats))
          wrong.push(`${name}: behind somebody`);
      }
    }
  expect([...new Set(wrong)]).toEqual([]);
});

test("the words can be read in every light", () => {
  const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = ([r = 0, g = 0, b = 0]: number[]) =>
    0.2126 * channel(r / 255) + 0.7152 * channel(g / 255) + 0.0722 * channel(b / 255);
  const wrong: string[] = [];
  for (const light of LIGHTS)
    for (const { sky, said, name } of skies(light, [3], [0])) {
      const ink = [1, 3, 5].map((i) => Number.parseInt(sky.ink.slice(i, i + 2), 16));
      const bytes = new Uint8Array(sky.cells.buffer);
      let worst = 21;
      for (let y = Math.ceil(16 / sky.cell); (y + 1) * sky.cell <= said.bottom; y++)
        for (let x = Math.ceil(MARGIN / sky.cell); (x + 1) * sky.cell <= said.right; x++) {
          const behind = [...bytes.subarray((y * sky.cols + x) * 4, (y * sky.cols + x) * 4 + 3)];
          // The line under the title is written at 82%.
          const seen = y * sky.cell < 36 ? ink : ink.map((c, i) => c * 0.82 + (behind[i] ?? 0) * 0.18);
          const [a, b] = [luminance(seen), luminance(behind)];
          worst = Math.min(worst, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
        }
      if (worst < 4.5) wrong.push(`${name}: ${worst.toFixed(1)}`);
    }
  expect(wrong).toEqual([]);
});
