/*
 * The spreadsheet's camera on the phone (ADR 0196, 0339): where rows and columns start, which of them the screen shows,
 * the cell under a finger, and how far the camera goes. Grid units are points at 100%; the column letters and row
 * numbers keep their size at any zoom, and frozen rows and columns stay put while the rest moves under them. What
 * stands over the letters on a page (a file's title) goes up with the rows first: until it is gone the camera's `y` is
 * less than where the scrolling rows start. Worklets (the gestures run them on the UI thread) and plain functions in
 * the tests.
 */

/** The farthest out and the closest in a pinch goes. */
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;
/** The column letters' strip, in points (it keeps its height at any zoom). */
export const HEADER_H = 26;
/** The row numbers' strip is at least this wide (wider for rows past 999). */
export const ROW_HEADER_MIN = 36;
/** Rows and columns are drawn in whole blocks, so the cells are drawn anew only where the view crosses into one. */
export const ROW_BLOCK = 8;
export const COL_BLOCK = 2;
/** What stands out of a cell's end (the round handle of what is chosen, a face) is whole on screen with this much room. */
export const AIR = 10;

export interface Point {
  x: number;
  y: number;
}

/** The grid's box on screen with its letters as high as they go, its headers included. */
export interface Frame {
  width: number;
  height: number;
  /** Points of the page over the letters that go up with the rows before those do. */
  lead: number;
  /** How much of its foot something that floats covers, with its own air over it: a page's glass, the keyboard. */
  foot: number;
}

/** A block of cells, in index space, inclusive. */
export interface GridBox {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** What the camera needs of a sheet: where its rows and columns start (n + 1 numbers) and what is frozen. */
export interface GridAxes {
  /** Which sheet's they are. */
  key?: string;
  rowStarts: readonly number[];
  colStarts: readonly number[];
  frozenRows: number;
  frozenCols: number;
  /** The row numbers' strip, in points. */
  headerW: number;
}

/** The camera: the grid point at the scrolling part's top left, and the zoom. */
export interface Camera {
  x: number;
  y: number;
  s: number;
}

export const clamp = (v: number, min: number, max: number) => {
  "worklet";
  return Math.max(min, Math.min(max, v));
};

/** Where each row (or column) starts, its end last: n + 1 numbers from 0. */
export function axisStarts(sizes: readonly number[]): number[] {
  const out = new Array<number>(sizes.length + 1);
  let at = 0;
  out[0] = 0;
  for (let i = 0; i < sizes.length; i++) {
    at += Math.max(0, sizes[i] ?? 0);
    out[i + 1] = at;
  }
  return out;
}

/** The row (or column) at `pos` along its axis, clamped to the sheet; -1 for an empty axis. */
export function indexAt(starts: readonly number[], pos: number): number {
  "worklet";
  const n = starts.length - 1;
  if (n <= 0) return -1;
  if (pos <= 0) return 0;
  if (pos >= (starts[n] ?? 0)) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Rows or columns told by what stays theirs as others are put in before them. */
export interface AxisIds {
  starts: readonly number[];
  ids?: readonly string[] | undefined;
}

/**
 * How much farther along its axis the row (or column) at `pos` starts now that rows were put in or taken out before it.
 * 0 for one that is gone, and where nothing says which one it is.
 */
export function shiftAt(was: AxisIds, now: AxisIds, pos: number): number {
  const i = indexAt(was.starts, pos);
  const id = was.ids?.[i];
  if (id === undefined || !now.ids) return 0;
  const j = now.ids[i] === id ? i : now.ids.indexOf(id);
  return j < 0 ? 0 : (now.starts[j] ?? 0) - (was.starts[i] ?? 0);
}

/** The row numbers' strip: as wide as the last row's number needs, never under `ROW_HEADER_MIN`. */
export function rowHeaderWidth(rows: number): number {
  return Math.max(ROW_HEADER_MIN, 14 + String(Math.max(1, Math.floor(rows))).length * 8);
}

/** The frozen part's size in grid units: where the scrolling rows and columns start. */
export function frozenSize(axes: GridAxes): { w: number; h: number } {
  "worklet";
  return { w: axes.colStarts[axes.frozenCols] ?? 0, h: axes.rowStarts[axes.frozenRows] ?? 0 };
}

/** Where the scrolling part starts in the grid's box, past the headers and the frozen rows and columns. */
export function paneOrigin(axes: GridAxes, s: number): Point {
  "worklet";
  const f = frozenSize(axes);
  return { x: axes.headerW + f.w * s, y: HEADER_H + f.h * s };
}

/** How far under its place the grid stands, in points: what still shows of the page over it, and an iPhone's bounce. */
export function dropOf(camera: Pick<Camera, "y" | "s">, axes: GridAxes): number {
  "worklet";
  return Math.max(0, (frozenSize(axes).h - camera.y) * camera.s);
}

/** The first of the scrolling rows on screen: none goes past while what stands over the letters is still to go. */
const firstSeen = (camera: Camera, axes: GridAxes): number => {
  "worklet";
  return Math.max(camera.y, frozenSize(axes).h);
};

/** Grid units of the scrolling part on screen. */
function seen(s: number, frame: Frame, axes: GridAxes): { w: number; h: number } {
  "worklet";
  const f = frozenSize(axes);
  return {
    w: Math.max(0, (frame.width - axes.headerW) / s - f.w),
    h: Math.max(0, (frame.height - HEADER_H) / s - f.h),
  };
}

/** Those where a cell is whole: clear of what floats at the foot, with room for what stands out of its end. */
function whole(s: number, frame: Frame, axes: GridAxes): { w: number; h: number } {
  "worklet";
  return seen(s, { ...frame, width: frame.width - AIR, height: frame.height - (frame.foot || AIR) }, axes);
}

/**
 * How far the camera goes: from the page's own start to the last row and column whole on screen, clear of what floats
 * at the foot. What fits whole stays at its start.
 */
export function cameraEnds(s: number, frame: Frame, axes: GridAxes): { low: Point; high: Point } {
  "worklet";
  const f = frozenSize(axes);
  const view = whole(s, frame, axes);
  const low = { x: f.w, y: f.h - frame.lead / s };
  return {
    low,
    high: {
      x: Math.max(low.x, (axes.colStarts[axes.colStarts.length - 1] ?? 0) - view.w),
      y: Math.max(low.y, (axes.rowStarts[axes.rowStarts.length - 1] ?? 0) - view.h),
    },
  };
}

/** The camera kept between its ends. */
export function clampCamera(x: number, y: number, s: number, frame: Frame, axes: GridAxes): Point {
  "worklet";
  const { low, high } = cameraEnds(s, frame, axes);
  return { x: clamp(x, low.x, high.x), y: clamp(y, low.y, high.y) };
}

/**
 * The zoom changed to `next` with the grid point under `focal` staying under it (a point from where the grid's box
 * starts once its letters are as high as they go).
 */
export function zoomCamera(camera: Camera, next: number, focal: Point, frame: Frame, axes: GridAxes): Camera {
  "worklet";
  const s = clamp(next, MIN_ZOOM, MAX_ZOOM);
  const from = paneOrigin(axes, camera.s);
  const to = paneOrigin(axes, s);
  const gx = camera.x + (focal.x - from.x) / camera.s;
  const gy = camera.y + (focal.y - from.y) / camera.s;
  const at = clampCamera(gx - (focal.x - to.x) / s, gy - (focal.y - to.y) / s, s, frame, axes);
  return { x: at.x, y: at.y, s };
}

/** A block's four sides in grid units, and which of its first and last column and row are frozen. */
export interface BlockSides {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  still: { c1: boolean; c2: boolean; r1: boolean; r2: boolean };
}

/** Null for a block outside the sheet. */
export function sidesOf(
  { r1, c1, r2, c2 }: GridBox,
  { rowStarts, colStarts, frozenRows, frozenCols }: Omit<GridAxes, "key" | "headerW">,
): BlockSides | null {
  "worklet";
  if (r1 < 0 || c1 < 0 || r2 >= rowStarts.length - 1 || c2 >= colStarts.length - 1 || r1 > r2 || c1 > c2) return null;
  return {
    x1: colStarts[c1] ?? 0,
    x2: colStarts[c2 + 1] ?? 0,
    y1: rowStarts[r1] ?? 0,
    y2: rowStarts[r2 + 1] ?? 0,
    still: { c1: c1 < frozenCols, c2: c2 < frozenCols, r1: r1 < frozenRows, r2: r2 < frozenRows },
  };
}

/** A column edge's x in the grid's box: frozen columns stay where they are, the rest move with the camera. */
export function edgeX(gx: number, frozen: boolean, camera: Camera, axes: GridAxes): number {
  "worklet";
  if (frozen) return axes.headerW + gx * camera.s;
  return paneOrigin(axes, camera.s).x + (gx - camera.x) * camera.s;
}

/** A row edge's y in the grid's box. */
export function edgeY(gy: number, frozen: boolean, camera: Camera, axes: GridAxes): number {
  "worklet";
  if (frozen) return HEADER_H + gy * camera.s;
  return paneOrigin(axes, camera.s).y + (gy - firstSeen(camera, axes)) * camera.s;
}

/**
 * The cell under a point of the grid's box: `row` -1 on the column letters, `col` -1 on the row numbers (both on the
 * corner). Past the sheet's end it is the last row or column.
 */
export function hitCell(p: Point, camera: Camera, axes: GridAxes): { row: number; col: number } {
  "worklet";
  const f = frozenSize(axes);
  const origin = paneOrigin(axes, camera.s);
  let col = -1;
  if (p.x >= axes.headerW) {
    // On the frozen columns the point never reaches past them; on the rest it reads through the camera.
    const gx =
      p.x < origin.x ? Math.min((p.x - axes.headerW) / camera.s, f.w - 0.001) : camera.x + (p.x - origin.x) / camera.s;
    col = indexAt(axes.colStarts, gx);
  }
  let row = -1;
  if (p.y >= HEADER_H) {
    const gy =
      p.y < origin.y
        ? Math.min((p.y - HEADER_H) / camera.s, f.h - 0.001)
        : firstSeen(camera, axes) + (p.y - origin.y) / camera.s;
    row = indexAt(axes.rowStarts, gy);
  }
  return { row, col };
}

/**
 * A block of cells in the grid's box, by its sides, cut where the frozen part or the headers cover it (a block wholly
 * under them has no width or height).
 */
export function sidesOnScreen(
  { x1, x2, y1, y2, still }: BlockSides,
  camera: Camera,
  axes: GridAxes,
): { x: number; y: number; w: number; h: number } {
  "worklet";
  const origin = paneOrigin(axes, camera.s);
  // What scrolls hides under the frozen part; nothing goes over the headers.
  const x = Math.max(edgeX(x1, still.c1, camera, axes), still.c1 ? axes.headerW : origin.x);
  const y = Math.max(edgeY(y1, still.r1, camera, axes), still.r1 ? HEADER_H : origin.y);
  return {
    x,
    y,
    w: Math.max(0, edgeX(x2, still.c2, camera, axes) - x),
    h: Math.max(0, edgeY(y2, still.r2, camera, axes) - y),
  };
}

/** The same by its rows and columns. Null for a block outside the sheet. */
export function boxOnScreen(box: GridBox, camera: Camera, axes: GridAxes): ReturnType<typeof sidesOnScreen> | null {
  "worklet";
  const sides = sidesOf(box, axes);
  return sides && sidesOnScreen(sides, camera, axes);
}

/** The rows and columns of the scrolling part on screen now, under what floats too (inclusive; empty as r2 < r1). */
export function visibleBox(camera: Camera, frame: Frame, axes: GridAxes): GridBox {
  "worklet";
  const view = seen(camera.s, frame, axes);
  const rows = axes.rowStarts.length - 1;
  const cols = axes.colStarts.length - 1;
  if (rows <= 0 || cols <= 0) return { r1: 0, c1: 0, r2: -1, c2: -1 };
  // As if the page over it were gone already: the same rows while only that moves.
  const top = firstSeen(camera, axes);
  return {
    r1: Math.max(axes.frozenRows, indexAt(axes.rowStarts, top)),
    r2: indexAt(axes.rowStarts, top + view.h),
    c1: Math.max(axes.frozenCols, indexAt(axes.colStarts, camera.x)),
    c2: indexAt(axes.colStarts, camera.x + view.w),
  };
}

/**
 * The cells to draw: what is on screen rounded out to whole blocks, one block more on every side, within the sheet.
 * It changes only when the view crosses a block.
 */
export function drawnBox(visible: GridBox, rows: number, cols: number, frozenRows = 0, frozenCols = 0): GridBox {
  "worklet";
  if (visible.r2 < visible.r1 || visible.c2 < visible.c1) return { r1: 0, c1: 0, r2: -1, c2: -1 };
  const r1 = Math.max(frozenRows, (Math.floor(visible.r1 / ROW_BLOCK) - 1) * ROW_BLOCK);
  const r2 = Math.min(rows - 1, (Math.floor(visible.r2 / ROW_BLOCK) + 2) * ROW_BLOCK - 1);
  const c1 = Math.max(frozenCols, (Math.floor(visible.c1 / COL_BLOCK) - 1) * COL_BLOCK);
  const c2 = Math.min(cols - 1, (Math.floor(visible.c2 / COL_BLOCK) + 2) * COL_BLOCK - 1);
  return { r1, c1, r2, c2 };
}

/** From one row (or column) to another, cut where the blocks of `size` meet: what is drawn at once. */
export function blocksOf(from: number, to: number, size: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let at = from; at <= to; ) {
    const end = Math.min(to, (Math.floor(at / size) + 1) * size - 1);
    out.push({ from: at, to: end });
    at = end + 1;
  }
  return out;
}

export const sameBox = (a: GridBox | null | undefined, b: GridBox | null | undefined) => {
  "worklet";
  return !!a && !!b && a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2;
};

/**
 * The camera moved as little as it takes for a block to be in view, clear of what floats at the foot (the cell being
 * written, someone followed): a block larger than the view shows its top left. Frozen rows and columns always are.
 */
export function revealCamera(camera: Camera, box: GridBox, frame: Frame, axes: GridAxes): Point {
  "worklet";
  const view = whole(camera.s, frame, axes);
  let x = camera.x;
  let y = camera.y;
  if (box.c1 >= axes.frozenCols) {
    const left = axes.colStarts[box.c1] ?? 0;
    const right = axes.colStarts[Math.min(box.c2, axes.colStarts.length - 2) + 1] ?? left;
    if (right - left >= view.w || left < x) x = left;
    else if (right > x + view.w) x = right - view.w;
  }
  const top = axes.rowStarts[box.r1] ?? 0;
  const bottom = axes.rowStarts[Math.min(box.r2, axes.rowStarts.length - 2) + 1] ?? top;
  if (box.r1 < axes.frozenRows) {
    // It never scrolls, but what floats may cover it while the page over the letters still shows: that goes up.
    y = Math.max(y, Math.min(frozenSize(axes).h, bottom - view.h));
  } else if (bottom - top >= view.h || top < firstSeen(camera, axes)) y = top;
  else if (bottom > y + view.h) y = bottom - view.h;
  return clampCamera(x, y, camera.s, frame, axes);
}

/** A range from where a drag started to the cell it is over now, in order. */
export function spanBox(a: { row: number; col: number }, b: { row: number; col: number }): GridBox {
  "worklet";
  return {
    r1: Math.min(a.row, b.row),
    c1: Math.min(a.col, b.col),
    r2: Math.max(a.row, b.row),
    c2: Math.max(a.col, b.col),
  };
}

/** A block grown to cover every merge it touches (a merged block is selected whole). */
export function withMerges(box: GridBox, merges: readonly GridBox[]): GridBox {
  let out = box;
  for (let pass = 0; pass < 4; pass++) {
    let grew = false;
    for (const m of merges) {
      if (m.r1 > out.r2 || m.r2 < out.r1 || m.c1 > out.c2 || m.c2 < out.c1) continue;
      const next = {
        r1: Math.min(out.r1, m.r1),
        c1: Math.min(out.c1, m.c1),
        r2: Math.max(out.r2, m.r2),
        c2: Math.max(out.c2, m.c2),
      };
      if (!sameBox(next, out)) {
        out = next;
        grew = true;
      }
    }
    if (!grew) break;
  }
  return out;
}

/** The merge whose top-left cell this is, or that covers it. */
export function mergeAt(row: number, col: number, merges: readonly GridBox[]): GridBox | null {
  return merges.find((m) => row >= m.r1 && row <= m.r2 && col >= m.c1 && col <= m.c2) ?? null;
}
