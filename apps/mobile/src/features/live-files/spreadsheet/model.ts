import {
  type BorderSide,
  type CellStyle,
  type CellValue,
  cellKey,
  cellsMap,
  colIds,
  colWidths,
  DEFAULT_COL_WIDTH,
  DEFAULT_FONT_PT,
  DEFAULT_FONT_PX,
  DEFAULT_ROW_HEIGHT,
  type ErrorCode,
  errorText,
  formatValue,
  frozenOf,
  isError,
  readCell,
  readMerges,
  rowHeights,
  rowIds,
  type SheetData,
  type SheetEngine,
  type SheetLocale,
  sheetIds,
  sheetName,
  toTsv,
  type WorkbookData,
} from "@agenteschat/live/spreadsheet";
import type * as Y from "yjs";
import { axisStarts, type GridBox, mergeAt } from "./grid-view";

/**
 * What the phone's grid draws (ADR 0196, 0198), the same for a live spreadsheet and for a workbook the server read
 * from an upload (or an old table): the sheet's shape (row and column edges, frozen panes, merges) and, for the cells
 * a view shows, their text as the reader sees it with its look. The grid never reads the document itself.
 */

/** A cell as drawn: its text in the reader's language, and its look. */
export interface GridCellView {
  r: number;
  c: number;
  /** A merged block covers this many rows and columns (1 and 1 when not merged). */
  rows: number;
  cols: number;
  text: string;
  align: "l" | "c" | "r";
  valign: "t" | "m" | "b";
  color?: string;
  bg?: string;
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  wrap?: true;
  /** The text's size in points at 100%. */
  size: number;
  /** Grid units the text may run over the empty cells on its right (text that doesn't fit, as spreadsheets do). */
  spill: number;
  /** It holds a number: cut, it would read as another one. */
  number?: true;
  error?: { code: ErrorCode; circular?: boolean };
  borders?: { t?: BorderSide; r?: BorderSide; b?: BorderSide; l?: BorderSide };
}

/** A sheet's shape: what the camera and the lines need. */
export interface GridLayout {
  /** Changes when the shape does (another sheet, rows or columns added, sizes changed). */
  key: string;
  rows: number;
  cols: number;
  rowStarts: number[];
  colStarts: number[];
  frozenRows: number;
  frozenCols: number;
  merges: GridBox[];
  /** What tells its rows and columns whatever is put in before them: a live sheet's. */
  rowIds?: string[];
  colIds?: string[];
}

export interface GridSource {
  layout: GridLayout;
  /** The cells of `box` holding a value or a look; a merged block with its top-left cell. */
  cells(box: GridBox): GridCellView[];
  /** What starts outside `box` and reaches into it: merged blocks, and words that run over the empty cells beside them. */
  reaching(box: GridBox): GridCellView[];
  /** What the cell bar shows: a formula or a value as the person would type it. */
  input(row: number, col: number): string;
  /** A cell's value (the selection's sum and count). */
  value(row: number, col: number): CellValue;
}

/** One sheet's tab. */
export interface GridSheetTab {
  id: string;
  name: string;
}

/**
 * A sheet is drawn for a finger (ADR 0339): its words at the size the app's lists are read in, all of it as much larger,
 * and more air in its rows and columns (a very low row or a very narrow column keeps its proportion).
 */
const LARGER = 15 / DEFAULT_FONT_PX;
export const rowTall = (height: number) => Math.round(height * LARGER + 14 * Math.min(1, height / DEFAULT_ROW_HEIGHT));
export const colWide = (width: number) => Math.round(width * LARGER + 8 * Math.min(1, width / 60));
const pxOf = (pt: number | undefined) => ((pt ?? DEFAULT_FONT_PT) / DEFAULT_FONT_PT) * DEFAULT_FONT_PX * LARGER;
/** Words keep this far from their cell's sides. */
export const CELL_SIDE = 10;
/** A figure's width against its size, at the most: a cell's all take the same. */
export const WIDEST_FIGURE = 0.62;

/** How far text may run over empty cells to its right, in columns. */
const SPILL_COLS = 8;

/** A cell's look from its style, its value's own alignment and its format's color. */
function lookOf(
  style: CellStyle | undefined,
  fallbackAlign: "l" | "c" | "r",
  color: string | undefined,
): Omit<GridCellView, "r" | "c" | "rows" | "cols" | "text" | "spill"> {
  const view: Omit<GridCellView, "r" | "c" | "rows" | "cols" | "text" | "spill"> = {
    align: style?.ha ?? fallbackAlign,
    valign: style?.va ?? "b",
    size: pxOf(style?.fs),
  };
  const ink = color ?? style?.fc;
  if (ink) view.color = ink;
  if (style?.bg) view.bg = style.bg;
  if (style?.b) view.bold = true;
  if (style?.i) view.italic = true;
  if (style?.u) view.underline = true;
  if (style?.x) view.strike = true;
  if (style?.w) view.wrap = true;
  if (style?.bd && (style.bd.t || style.bd.r || style.bd.b || style.bd.l)) view.borders = style.bd;
  return view;
}

/** Text that doesn't fit runs over the empty cells on its right, as in other spreadsheets, if it doesn't wrap. */
const runs = (v: GridCellView) =>
  !v.wrap && v.align === "l" && v.text !== "" && v.cols === 1 && v.rows === 1 && v.error === undefined;

/**
 * A sheet's cells, from how one is read (`read`, null for one with nothing to draw) and whether one holds anything
 * (`holds`): text runs until the next cell that does, or a merged block.
 */
function gridCells(
  { rows, cols, colStarts, frozenCols, merges }: GridLayout,
  read: (r: number, c: number, merge: GridBox | null) => GridCellView | null,
  holds: (r: number, c: number) => boolean,
): Pick<GridSource, "cells" | "reaching"> {
  const drawn = (r: number, c: number, merge: GridBox | null) => {
    const view = read(r, c, merge);
    if (!view || !runs(view)) return view;
    let end = c + 1;
    const last = Math.min(c + SPILL_COLS, cols - 1);
    while (end <= last && !holds(r, end) && !mergeAt(r, end, merges)) end++;
    view.spill = (colStarts[end] ?? 0) - (colStarts[c + 1] ?? 0);
    return view;
  };
  return {
    cells(box) {
      const views: GridCellView[] = [];
      for (let r = box.r1; r <= Math.min(box.r2, rows - 1); r++)
        for (let c = box.c1; c <= Math.min(box.c2, cols - 1); c++) {
          const merge = mergeAt(r, c, merges);
          if (merge && (merge.r1 !== r || merge.c1 !== c)) continue;
          const view = drawn(r, c, merge);
          if (view) views.push(view);
        }
      return views;
    },
    reaching(box) {
      const views: GridCellView[] = [];
      for (const m of merges) {
        if (m.r1 > box.r2 || m.r2 < box.r1 || m.c1 > box.c2 || m.c2 < box.c1) continue;
        if (m.r1 >= box.r1 && m.c1 >= box.c1) continue;
        const view = read(m.r1, m.c1, m);
        if (view) views.push(view);
      }
      const left = colStarts[box.c1] ?? 0;
      // Words in a frozen column end with it: what is beside them scrolls away.
      const from = Math.max(box.c1 >= frozenCols ? frozenCols : 0, box.c1 - SPILL_COLS);
      for (let r = box.r1; r <= Math.min(box.r2, rows - 1); r++)
        // The nearest cell on its left that holds anything stops whatever comes from farther.
        for (let c = box.c1 - 1; c >= from && !mergeAt(r, c, merges); c--) {
          if (!holds(r, c)) continue;
          const view = drawn(r, c, null);
          // No letter is wider than it is tall: what can't be as long as that isn't drawn for nothing.
          const longest = (colStarts[c] ?? 0) + (view ? view.text.length * view.size : 0);
          if (view && (colStarts[c + 1] ?? 0) + view.spill > left && longest > left) views.push(view);
          break;
        }
      return views;
    },
  };
}

/** Where a cell stands and how many rows and columns it covers. */
const sized = (r: number, c: number, merge: GridBox | null) => ({
  r,
  c,
  rows: merge ? merge.r2 - merge.r1 + 1 : 1,
  cols: merge ? merge.c2 - merge.c1 + 1 : 1,
  spill: 0,
});

/**
 * About how wide a cell's words are: only the system knows, and only once it draws them. Chinese, Japanese and Korean
 * letters fill a square, signs and spaces take the least, capitals and figures more than small letters.
 */
function breadthOf({ text, size, bold, number }: GridCellView): number {
  let ems = 0;
  for (let i = 0; i < text.length; i++) {
    const letter = text.charCodeAt(i);
    ems += letter >= 0x2e80 ? 1 : letter < 0x30 ? 0.34 : letter <= 0x5a ? 0.66 : 0.55;
  }
  return Math.max(ems, number ? text.length * WIDEST_FIGURE : 0) * size * (bold ? 1.06 : 1);
}

/** As wide as its words, a column still takes a finger and leaves others in sight beside it. */
const NARROWEST = 80;
const WIDEST = 260;
/** Kept over what its words may take, for letters wider than most. */
const SPARE = 6;
/** The first cells of a sheet say how wide its columns are: a long one opens as fast as a short one. */
const FITTED_CELLS = 2_000;

/**
 * How wide the columns are of a sheet whose file doesn't say (a CSV, what a program wrote): as wide as what is written
 * in them, or a name ends in "…" beside a column of single figures. A title that runs over the empty cells beside it,
 * or a merged block, takes no width of its own.
 */
function fitted(
  cols: number,
  cells: SheetData["cells"],
  merges: readonly GridBox[],
  read: (r: number, c: number, merge: GridBox | null) => GridCellView | null,
  holds: (r: number, c: number) => boolean,
): number[] {
  const words = new Array<number>(cols).fill(0);
  for (const { r, c } of cells.slice(0, FITTED_CELLS)) {
    const merge = mergeAt(r, c, merges);
    if (c >= cols || (merge && merge.c2 > merge.c1)) continue;
    const view = read(r, c, merge);
    if (!view || (runs(view) && c + 1 < cols && !holds(r, c + 1))) continue;
    words[c] = Math.max(words[c] ?? 0, breadthOf(view));
  }
  return words.map((w) =>
    w === 0 ? colWide(DEFAULT_COL_WIDTH) : Math.min(WIDEST, Math.max(NARROWEST, Math.ceil(w) + 2 * CELL_SIDE + SPARE)),
  );
}

/** An empty merged block still covers the lines inside it. */
const emptyMerge = (r: number, c: number, merge: GridBox): GridCellView => ({
  ...sized(r, c, merge),
  text: "",
  ...lookOf(undefined, "l", undefined),
});

// ── A live spreadsheet ──────────────────────────────────────────────────────────────────────────────────────────

/** The sheets of a live spreadsheet, in order. */
export function liveSheetTabs(doc: Y.Doc): GridSheetTab[] {
  return sheetIds(doc).map((id) => ({ id, name: sheetName(doc, id) }));
}

/** A live sheet's shape and its row and column ids (read once per change to its shape). */
export interface LiveLayout extends GridLayout {
  rowIds: string[];
  colIds: string[];
}

export function liveGridLayout(doc: Y.Doc, sheetId: string): LiveLayout {
  const rows = rowIds(doc, sheetId);
  const cols = colIds(doc, sheetId);
  const frozen = frozenOf(doc, sheetId);
  const rowStarts = axisStarts(rowHeights(doc, sheetId).map(rowTall));
  const colStarts = axisStarts(colWidths(doc, sheetId).map(colWide));
  const merges = readMerges(doc, sheetId).map(({ r1, c1, r2, c2 }) => ({ r1, c1, r2, c2 }));
  return {
    key: sheetId,
    rows: rows.length,
    cols: cols.length,
    rowStarts,
    colStarts,
    frozenRows: frozen.rows,
    frozenCols: frozen.cols,
    merges,
    rowIds: rows,
    colIds: cols,
  };
}

/** A live sheet's cells, computed by the room's engine and shown in the reader's language. */
export function liveGridSource(
  doc: Y.Doc,
  engine: SheetEngine,
  sheetId: string,
  layout: LiveLayout,
  locale: SheetLocale,
): GridSource {
  const map = cellsMap(doc, sheetId);
  const idsAt = (row: number, col: number) => {
    const rowId = layout.rowIds[row];
    const colId = layout.colIds[col];
    return rowId !== undefined && colId !== undefined ? { rowId, colId } : null;
  };
  const rawAt = (row: number, col: number) => {
    const ids = idsAt(row, col);
    return ids && map ? readCell(map.get(cellKey(ids.rowId, ids.colId))) : null;
  };
  const read = (r: number, c: number, merge: GridBox | null): GridCellView | null => {
    const ids = idsAt(r, c);
    if (!ids) return null;
    const raw = rawAt(r, c);
    if (!raw) return merge ? emptyMerge(r, c, merge) : null;
    let text = "";
    let align: "l" | "c" | "r" = "l";
    let color: string | undefined;
    let error: GridCellView["error"];
    let number = false;
    if (raw.v !== undefined || raw.f !== undefined) {
      const value = engine.value(sheetId, ids.rowId, ids.colId);
      text = engine.display(sheetId, ids.rowId, ids.colId, locale);
      const shown = formatValue(value, raw.s?.nf, locale);
      align = shown.align ?? "l";
      color = shown.color;
      number = typeof value === "number";
      if (isError(value)) {
        const info = engine.errorInfo(sheetId, ids.rowId, ids.colId);
        error = info ? { code: info.code, ...(info.circular ? { circular: true } : {}) } : { code: value.error };
      }
    }
    if (!text && !raw.s?.bg && !raw.s?.bd && !merge) return null;
    return {
      ...sized(r, c, merge),
      text,
      ...lookOf(raw.s, align, color),
      ...(number ? { number } : {}),
      ...(error ? { error } : {}),
    };
  };
  return {
    layout,
    ...gridCells(layout, read, (r, c) => {
      const raw = rawAt(r, c);
      return !!raw && (raw.v !== undefined || raw.f !== undefined || !!raw.s?.bg || !!raw.s?.bd);
    }),
    input(row, col) {
      const ids = idsAt(row, col);
      return ids ? engine.input(sheetId, ids.rowId, ids.colId, locale) : "";
    },
    value(row, col) {
      const ids = idsAt(row, col);
      return ids ? engine.value(sheetId, ids.rowId, ids.colId) : null;
    },
  };
}

// ── A workbook read from a file ─────────────────────────────────────────────────────────────────────────────────

/** A workbook's sheets as tabs (their index is their id). */
export function workbookTabs(data: WorkbookData): GridSheetTab[] {
  return data.sheets.map((s, i) => ({ id: String(i), name: s.name }));
}

/**
 * A sheet of a workbook the server read (an uploaded `xlsx`, `csv`…), read-only: values shown with the file's number
 * formats in the reader's language, formulas as the file wrote them.
 */
export function dataGridSource(sheet: SheetData, locale: SheetLocale, key: string): GridSource {
  const rows = Math.max(1, Math.floor(sheet.rows));
  const cols = Math.max(1, Math.floor(sheet.cols));
  const sizes = (n: number, record: Record<number, number> | undefined, fallback: number) =>
    Array.from({ length: n }, (_, i) => {
      const v = record?.[i];
      return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
    });
  const byKey = new Map<string, SheetData["cells"][number]>();
  for (const cell of sheet.cells) byKey.set(`${cell.r}:${cell.c}`, cell);
  const merges = (sheet.merges ?? []).map(({ r1, c1, r2, c2 }) => ({ r1, c1, r2, c2 }));
  const cellValue = (cell: SheetData["cells"][number] | undefined): CellValue => {
    if (!cell) return null;
    if (cell.e) return { error: cell.e };
    return cell.v ?? null;
  };
  const read = (r: number, c: number, merge: GridBox | null): GridCellView | null => {
    const cell = byKey.get(`${r}:${c}`);
    if (!cell) return merge ? emptyMerge(r, c, merge) : null;
    const value = cellValue(cell);
    // The value in the reader's language; what the file showed only when it kept no value (a formula's text).
    const shown = value !== null ? formatValue(value, cell.s?.nf, locale) : null;
    const text = cell.e ? errorText(cell.e, locale) : (shown?.text ?? cell.t ?? "");
    if (!text && !cell.s?.bg && !cell.s?.bd && !merge) return null;
    return {
      ...sized(r, c, merge),
      text,
      ...lookOf(cell.s, shown?.align ?? "l", shown?.color),
      ...(typeof value === "number" ? { number: true } : {}),
      ...(cell.e ? { error: { code: cell.e } } : {}),
    };
  };
  const holds = (r: number, c: number) => {
    const cell = byKey.get(`${r}:${c}`);
    return !!cell && (cellValue(cell) !== null || !!cell.t || !!cell.f || !!cell.s?.bg || !!cell.s?.bd);
  };
  const widths = sheet.colWidths
    ? sizes(cols, sheet.colWidths, DEFAULT_COL_WIDTH).map(colWide)
    : fitted(cols, sheet.cells, merges, read, holds);
  const layout: GridLayout = {
    key,
    rows,
    cols,
    rowStarts: axisStarts(sizes(rows, sheet.rowHeights, DEFAULT_ROW_HEIGHT).map(rowTall)),
    colStarts: axisStarts(widths),
    frozenRows: Math.min(rows, Math.max(0, sheet.frozen?.rows ?? 0)),
    frozenCols: Math.min(cols, Math.max(0, sheet.frozen?.cols ?? 0)),
    merges,
  };
  return {
    layout,
    ...gridCells(layout, read, holds),
    input(row, col) {
      const cell = byKey.get(`${row}:${col}`);
      if (!cell) return "";
      if (cell.f) return `=${cell.f}`;
      const value = cellValue(cell);
      return value === null ? (cell.t ?? "") : formatValue(value, cell.s?.nf, locale).text;
    },
    value: (row, col) => cellValue(byKey.get(`${row}:${col}`)),
  };
}

/** Past this many cells a sheet isn't copied whole: it would hold the phone for a second and more. */
const COPY_MAX_CELLS = 50_000;

/**
 * Cells of such a sheet as text another spreadsheet takes, as they read here and as far as anything is written in them
 * (a whole column of a long sheet is mostly empty). Null for more than a phone copies at once.
 */
export function sheetText({ cells }: SheetData, source: Pick<GridSource, "cells">, box: GridBox): string | null {
  const { r1, c1 } = box;
  let [r2, c2] = [r1, c1];
  for (const { r, c, v, f, e, t } of cells) {
    if ((v === undefined && !f && !e && !t) || r < r1 || r > box.r2 || c < c1 || c > box.c2) continue;
    r2 = Math.max(r2, r);
    c2 = Math.max(c2, c);
  }
  if ((r2 - r1 + 1) * (c2 - c1 + 1) > COPY_MAX_CELLS) return null;
  const rows = Array.from({ length: r2 - r1 + 1 }, () => Array.from({ length: c2 - c1 + 1 }, () => ""));
  for (const { r, c, text } of source.cells({ r1, c1, r2, c2 })) {
    const row = rows[r - r1];
    if (row) row[c - c1] = text;
  }
  return toTsv(rows);
}

/** A column of numbers, amounts or percentages lines up on the right. */
const NUMERIC = /^[+\-−]?\s?(?:[A-Z]{0,3}\$|€|£)?\s?\d[\d.,\s]*%?$/;

/** An old table (columns and rows of text) as a one-sheet workbook: its header bold, numbers on the right. */
export function tableWorkbook(
  title: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
): WorkbookData {
  const width = Math.max(1, columns.length, ...rows.map((r) => r.length));
  const cells: SheetData["cells"] = [];
  columns.forEach((text, c) => {
    if (text) cells.push({ r: 0, c, v: text, s: { b: 1 } });
  });
  rows.forEach((row, i) => {
    row.forEach((text, c) => {
      const value = text.trim();
      if (value) cells.push({ r: i + 1, c, v: text, ...(NUMERIC.test(value) ? { s: { ha: "r" as const } } : {}) });
    });
  });
  return {
    sheets: [
      {
        name: title,
        rows: rows.length + 1,
        cols: width,
        cells,
        frozen: { rows: columns.length > 0 ? 1 : 0, cols: 0 },
      },
    ],
  };
}

// ── The selection's numbers ─────────────────────────────────────────────────────────────────────────────────────

/** Past this many cells a selection's sum isn't worked out (a whole large sheet). */
export const STATS_MAX_CELLS = 50_000;

/** The selection's sum and average of its numbers, and how many cells hold anything; null for one cell or too many. */
export function selectionStats(
  source: Pick<GridSource, "value">,
  box: GridBox,
): { sum: number; average: number | null; count: number; numbers: number } | null {
  const area = (box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1);
  if (area <= 1 || area > STATS_MAX_CELLS) return null;
  let sum = 0;
  let numbers = 0;
  let count = 0;
  for (let r = box.r1; r <= box.r2; r++)
    for (let c = box.c1; c <= box.c2; c++) {
      const v = source.value(r, c);
      if (v === null || v === "") continue;
      count++;
      if (typeof v === "number" && Number.isFinite(v)) {
        sum += v;
        numbers++;
      }
    }
  return { sum, average: numbers > 0 ? sum / numbers : null, count, numbers };
}
