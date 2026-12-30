import { expect, test } from "bun:test";
import { wordsOf } from "../src/drawings";
import { type Cell, filledIn, gridOf, papersOf } from "../src/grid";

type Colour = [red: number, green: number, blue: number];
const WHITE: Colour = [255, 255, 255];
const INK: Colour = [40, 60, 200];

/** A picture as a canvas gives it. */
function sheet(width: number, height: number, paper = WHITE) {
  const data = new Uint8ClampedArray(width * height * 4);
  const dot = (x: number, y: number, [red, green, blue]: Colour) => {
    if (x >= 0 && y >= 0 && x < width && y < height) data.set([red, green, blue, 255], 4 * (y * width + x));
  };
  const box = (left: number, top: number, wide: number, high: number, colour: Colour) => {
    for (let y = Math.round(top); y < Math.round(top + high); y++)
      for (let x = Math.round(left); x < Math.round(left + wide); x++) dot(x, y, colour);
  };
  const disc = (x: number, y: number, radius: number, colour: Colour) => {
    for (let up = -radius; up <= radius; up++)
      for (let along = -radius; along <= radius; along++)
        if (Math.hypot(along, up) <= radius) dot(Math.round(x + along), Math.round(y + up), colour);
  };
  box(0, 0, width, height, paper);
  return { data: data as Uint8ClampedArray<ArrayBuffer>, width, height, box, disc };
}
type Sheet = ReturnType<typeof sheet>;
/** What it shows: how many columns and rows, and the cells that hold something. */
function shows(picture: Sheet) {
  const grid = gridOf(picture);
  return grid && [grid.across.length - 1, grid.down.length - 1, filledIn(picture, grid, papersOf(picture))];
}
/** Cells of one size from `left` and `top` on, each drawn by `cell`. */
function cells(at: { left?: number; top?: number; wide: number; high: number; columns: number; rows: number }) {
  const { left = 0, top = 0, wide, high } = at;
  const each = (cell: (x: number, y: number, column: number, row: number) => void) => {
    for (let row = 1; row <= at.rows; row++)
      for (let column = 1; column <= at.columns; column++)
        cell(left + (column - 1) * wide, top + (row - 1) * high, column, row);
  };
  return { ...at, each };
}

const NOTES: Cell[] = [
  [1, 3],
  [2, 3],
  [3, 3],
  [10, 1],
  [32, 21],
];
const isNote = (column: number, row: number) => NOTES.some(([c, r]) => c === column && r === row);

/** A piano roll as many a site draws it: faint lines, one bar in two a little darker, the bar of now tinted. */
function roll({ left = 0, notes = isNote } = {}) {
  const [wide, high, columns, rows] = [42, 26.3, 32, 21];
  const picture = sheet(left + wide * columns, Math.round(high * rows));
  const { each } = cells({ left, wide, high, columns, rows });
  each((x, y, column, row) => {
    const now = column === 7;
    picture.box(x, y, wide, high + 1, now ? [227, 238, 244] : Math.ceil(column / 4) % 2 ? WHITE : [244, 244, 244]);
    picture.box(x, y, wide, 1, [214, 234, 244]);
    picture.box(x, y, 1, high + 1, [214, 234, 244]);
    if (notes(column, row)) picture.box(x, y, wide, high, [(row * 40) % 200, 90, 200]);
  });
  // The keys of the piano, that aren't cells of it.
  for (let row = 0; left && row < rows; row++)
    picture.box(0, row * high, left, high - 2, row % 2 ? [30, 30, 30] : WHITE);
  return picture;
}

test("a grid is found by its lines, by the room between its pads or by its two colours", () => {
  expect(shows(roll())).toEqual([32, 21, NOTES.toSorted(([a, b], [c, d]) => b - d || a - c)]);

  const pads = sheet(16 * 50 + 30, 4 * 60 + 40, [24, 25, 30]);
  cells({ left: 20, top: 20, wide: 50, high: 60, columns: 16, rows: 4 }).each((x, y, column, row) =>
    pads.box(x, y, 40, 50, column === 5 && row === 2 ? [255, 120, 40] : [52, 54, 62]),
  );
  expect(shows(pads)).toEqual([16, 4, [[5, 2]]]);

  const board = sheet(480, 480);
  cells({ wide: 60, high: 60, columns: 8, rows: 8 }).each((x, y, column, row) => {
    board.box(x, y, 60, 60, (column + row) % 2 ? [181, 136, 99] : [240, 217, 181]);
    if (row <= 2) board.disc(x + 30, y + 30, 20, [20, 20, 20]);
  });
  expect(shows(board)).toEqual([8, 8, [1, 2].flatMap((row) => Array.from({ length: 8 }, (_, i) => [i + 1, row]))]);
});

test("the cells are where they are drawn: past what stands beside them", () => {
  const { across, down } = gridOf(roll({ left: 60 })) ?? { across: [], down: [] };
  expect([across.length, down.length]).toEqual([33, 22]);
  expect(across.every((x, i) => Math.abs(x - (60 + i * 42)) <= 2)).toBe(true);
  expect(down.every((y, i) => Math.abs(y - i * 26.3) <= 2)).toBe(true);
});

/** Two drums with no line between them: a triangle for the high one, a disc for the low one, larger while it sounds. */
function drums(hit: (column: number, row: number) => boolean) {
  const picture = sheet(32 * 42, 120);
  cells({ wide: 42, high: 60, columns: 32, rows: 2 }).each((x, y, column, row) => {
    picture.box(x, y, 1, 61, [214, 234, 244]);
    if (!hit(column, row)) picture.disc(x + 21, y + 30, column % 2 ? 4 : 2, [217, 217, 217]);
    else if (row === 2) picture.disc(x + 21, y + 28, column === 7 ? 16 : 13, INK);
    else for (let down = 0; down < 26; down++) picture.box(x + 21 - down / 2, y + 14 + down, down + 1, 1, INK);
  });
  picture.box(0, 0, 32 * 42, 3, [230, 230, 230]);
  return picture;
}

test("rows with no line between them are told by what stands in them, and what sounds in none", () => {
  expect(shows(drums((column, row) => column % 8 === 1 && row === 2))).toEqual([
    32,
    2,
    [1, 9, 17, 25].map((column) => [column, 2]),
  ]);
  // The feet of so many in a row look like a line too.
  const [, rows, filled] = shows(drums((column, row) => row === 1 || column % 2 === 1)) ?? [];
  expect(rows).toBe(2);
  expect(filled).toHaveLength(48);
});

test("what only looks a little like one is none", () => {
  const chart = sheet(800, 400);
  for (let y = 40; y < 400; y += 60) chart.box(50, y, 750, 1, [220, 220, 220]);
  for (let x = 50; x < 800; x++) chart.box(x, 200 + 90 * Math.sin(x / 60), 1, 3, INK);
  expect(shows(chart)).toBeUndefined();

  const bars = sheet(800, 400);
  for (let i = 0; i < 12; i++) bars.box(40 + i * 62, 380 - 25 * ((i * 7) % 13), 40, 25 * ((i * 7) % 13), INK);
  expect(shows(bars)).toBeUndefined();

  let seed = 7;
  const next = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % 256;
  };
  const photo = sheet(400, 300);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) photo.box(x, y, 1, 1, [next(), next(), next()]);
  expect(shows(photo)).toBeUndefined();
  expect(shows(sheet(400, 300))).toBeUndefined();
});

test("a drawing is called by its id where that is words, and a long one never holds the page", () => {
  expect(["instrument-canvas", "pianoRoll", "step_grid", "layer2", "r-", ""].map(wordsOf)).toEqual([
    "instrument canvas",
    "piano roll",
    "step grid",
    "",
    "",
    "",
  ]);
  const from = performance.now();
  expect(wordsOf(`${"sequencer".repeat(3)}1`)).toBe("");
  expect(performance.now() - from).toBeLessThan(100);
});
