/**
 * The grid that a picture shows, by its pixels alone: a piano roll, a drum pad or a board that a page draws on a canvas
 * has no element for each of its cells (`drawings.ts`).
 */

export type Pixels = Pick<ImageData, "data" | "width" | "height">;
/** Where each column begins and the last one ends, from the left, and each row, from the top. */
export type Grid = { across: number[]; down: number[] };
/** Counted from 1, as people do, from the top left. */
export type Cell = readonly [column: number, row: number];
type Colour = readonly [red: number, green: number, blue: number];

/** Two pixels side by side that differ by this much in all: the lines of many a grid are fainter than any text. */
const DIFFERS = 12;
/** A line goes through this much of the picture, whatever is drawn over the rest of it. */
const THROUGH = 0.5;
/** How far apart the two edges of what parts two cells may be: a thin line, or the room between two pads. */
const GAPS = [3, 8, 14, 20];
/** Cells are this wide at least, and of one size but for this part of it. */
const CELL = 8;
const LOOSE = 0.12;
/** This many of a grid's lines are seen, and no more than the rest are something else's. */
const MOST = 0.8;
/** With fewer cells than this both ways it is as well a frame, or a chart. */
const FEWEST = 6;
/** What is drawn in a cell stands out from the paper by this much, and fills this much of the middle of it. */
const INK = 56;
const FILLED = 0.12;
/** A second colour that holds this much of an empty grid is paper too: a board has two. */
const PAPER = 0.3;

const inner = (from: number, to: number, less = 0.2) =>
  [from + (to - from) * less, to - (to - from) * less].map(Math.round);
const sum = (all: number[]) => all.reduce((a, b) => a + b, 0);
const mean = (all: number[]) => sum(all) / all.length;
const median = (all: number[]) => all.toSorted((a, b) => a - b)[all.length >> 1] ?? 0;

const colourAt = ({ data, width }: Pixels, x: number, y: number): Colour => {
  const at = 4 * (y * width + x);
  return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
};
const apart = (a: Colour, b: Colour) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The same picture with its rows as columns, so that one way of looking does for both. */
function turned({ data, width, height }: Pixels): Pixels {
  const from = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const to = new Uint32Array(from.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) to[x * height + y] = from[y * width + x] ?? 0;
  return { data: new Uint8ClampedArray(to.buffer) as Pixels["data"], width: height, height: width };
}

/** Where the picture changes from one side to the other along most of its height. */
function edges(picture: Pixels): number[] {
  const { data, width, height } = picture;
  const every = Math.max(1, Math.floor(height / 160));
  const all: number[] = [];
  for (let x = 1; x < width; x++) {
    let [changes, looked] = [0, 0];
    for (let y = every >> 1; y < height; y += every, looked++) {
      const at = 4 * (y * width + x);
      let differs = 0;
      for (let i = at; i < at + 3; i++) differs += Math.abs((data[i] ?? 0) - (data[i - 4] ?? 0));
      if (differs >= DIFFERS) changes++;
    }
    if (changes >= looked * THROUGH) all.push(x);
  }
  return all;
}

/** Those no further than `gap` from the one before as one, in their middle. What is wider than that is no line. */
function together(marks: number[], gap: number): number[] {
  const all: number[][] = [];
  for (const at of marks) {
    const last = all.at(-1);
    if (last && at - (last.at(-1) ?? 0) <= gap) last.push(at);
    else all.push([at]);
  }
  return all.flatMap((run) =>
    (run.at(-1) ?? 0) - (run[0] ?? 0) <= gap * 1.5 ? mean([run[0] ?? 0, run.at(-1) ?? 0]) : [],
  );
}

/** The edges of cells of one size, side by side, that these marks are most of the lines of. */
function evenly(marks: number[], width: number): number[] | undefined {
  for (const gap of GAPS) {
    const lines = together(marks, gap);
    const steps = lines.slice(1).map((at, i) => at - (lines[i] ?? 0));
    const middle = median(steps);
    if (middle < Math.max(CELL, gap * 1.5)) continue;
    const rough = mean(steps.filter((step) => Math.abs(step - middle) <= middle * LOOSE));
    const nth = lines.map((at) => Math.round((at - (lines[0] ?? 0)) / rough));
    const [n, x] = [mean(nth), mean(lines)];
    const step = sum(nth.map((k, i) => (k - n) * ((lines[i] ?? 0) - x))) / sum(nth.map((k) => (k - n) ** 2));
    const start = x - step * n;
    const loose = Math.max(2, step * LOOSE);
    const seen = new Set(nth.filter((k, i) => Math.abs(start + k * step - (lines[i] ?? 0)) <= loose));
    const last = nth.at(-1) ?? 0;
    if (seen.size < Math.max(last + 1, lines.length) * MOST) continue;
    // The border of the picture is a line as well, that it needn't draw.
    const first = Math.abs(start - step) <= loose ? -1 : 0;
    const end = Math.abs(width - start - (last + 1) * step) <= loose ? last + 1 : last;
    return Array.from({ length: end - first + 1 }, (_, i) => Math.max(0, start + (first + i) * step));
  }
}

/**
 * The rows of a grid with no line between them: something stands in most of its columns at the same heights. What goes
 * from one side of a column to the other is a border.
 */
function rowsIn(picture: Pixels, across: number[]): number[] | undefined {
  const { height } = picture;
  const drawn = new Array<number>(height).fill(0);
  for (const [i, from] of across.slice(0, -1).entries()) {
    const [left = 0, right = 0] = inner(from, across[i + 1] ?? from);
    const ends = inner(from, across[i + 1] ?? from, 0.08);
    const [paper] = papersOf(picture, [left, right], [0, height], 1);
    for (let y = 0; paper && y < height; y++) {
      const ink = (x: number) => apart(colourAt(picture, x, y), paper) >= INK / 2;
      let some = false;
      for (let x = left; x < right && !some; x++) some = ink(x);
      if (some && !ends.every(ink)) drawn[y] = (drawn[y] ?? 0) + 1;
    }
  }
  const heights = drawn.flatMap((n, y) => (n >= (across.length - 1) / 2 ? y : []));
  const rows: number[][] = [];
  for (const y of heights) {
    const last = rows.at(-1);
    if (last && y - (last.at(-1) ?? 0) <= 3) last.push(y);
    else rows.push([y]);
  }
  const high = height / rows.length;
  const stands = (row: number[], i: number) => Math.abs(mean(row) - (i + 0.5) * high) <= high * 0.2;
  return rows.length && rows.every(stands) ? Array.from({ length: rows.length + 1 }, (_, i) => i * high) : undefined;
}

/** These lines, unless they are few and what stands in the grid says that it has more: feet in a row look like one. */
function orMore(lines: number[] | undefined, standing: () => number[] | undefined): number[] | undefined {
  const more = !lines || lines.length <= FEWEST ? standing() : undefined;
  return more && more.length > (lines?.length ?? 0) ? more : lines;
}

/** None: it shows no grid. */
export function gridOf(picture: Pixels): Grid | undefined {
  const side = turned(picture);
  const columns = evenly(edges(picture), picture.width);
  const rows = evenly(edges(side), side.width);
  const across = rows ? orMore(columns, () => rowsIn(side, rows)) : columns;
  const down = columns ? orMore(rows, () => rowsIn(picture, columns)) : rows;
  if (!across || !down || Math.max(across.length, down.length) <= FEWEST) return;
  return { across, down };
}

/** The colours of the paper of a part of a picture: the one that most of it is, and any other that holds much of it. */
export function papersOf(
  picture: Pixels,
  [left, right] = [0, picture.width],
  [top, bottom] = [0, picture.height],
  most = 2,
): Colour[] {
  const every = Math.max(1, Math.floor(Math.sqrt(((right - left) * (bottom - top)) / 20_000)));
  const found = new Map<number, { n: number; of: Colour }>();
  let looked = 0;
  for (let y = top; y < bottom; y += every)
    for (let x = left; x < right; x += every, looked++) {
      const of = colourAt(picture, x, y);
      const key = ((of[0] >> 4) << 8) | ((of[1] >> 4) << 4) | (of[2] >> 4);
      const one = found.get(key);
      if (one) one.n++;
      else found.set(key, { n: 1, of });
    }
  const all = [...found.values()].sort((a, b) => b.n - a.n);
  return all.slice(0, most).flatMap(({ n, of }, i) => (!i || n >= looked * PAPER ? [of] : []));
}

/** The cells that hold something, by row. */
export function filledIn(picture: Pixels, { across, down }: Grid, papers: Colour[]): Cell[] {
  const all: Cell[] = [];
  for (let row = 1; row < down.length; row++)
    for (let column = 1; column < across.length; column++) {
      const [left = 0, right = 0] = inner(across[column - 1] ?? 0, across[column] ?? 0);
      const [top = 0, bottom = 0] = inner(down[row - 1] ?? 0, down[row] ?? 0);
      const every = Math.max(1, Math.floor(Math.min(right - left, bottom - top) / 10));
      let [ink, looked] = [0, 0];
      for (let y = top; y < bottom; y += every)
        for (let x = left; x < right; x += every, looked++) {
          const colour = colourAt(picture, x, y);
          if (papers.every((paper) => apart(colour, paper) >= INK)) ink++;
        }
      if (ink >= looked * FILLED) all.push([column, row]);
    }
  return all;
}
