import { expect, test } from "bun:test";
import {
  beside,
  cellAt,
  choiceNow,
  chosenAt,
  chosenIn,
  type GridSelection,
  heardBox,
  isChosen,
  isOneCell,
  pinChoice,
  stretchedTo,
  toldBox,
} from "../../src/features/live-files/spreadsheet/selection";

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const sheet = (rows = 10, cols = 5) => ({
  rows,
  cols,
  frozenRows: 1,
  frozenCols: 0,
  merges: [{ r1: 3, c1: 1, r2: 4, c2: 2 }],
  rowIds: ids("r", rows),
  colIds: ids("c", cols),
});
const box = (r1: number, c1: number, r2 = r1, c2 = c1) => ({ r1, c1, r2, c2 });
const cell = (row: number, col: number): GridSelection => ({ row, col, box: box(row, col) });

test("a touch chooses the cell under it, a merged block whole, a column by its letter, a row by its number", () => {
  const s = sheet();
  expect(chosenAt(s, { row: 2, col: 2 })).toEqual(cell(2, 2));
  expect(chosenAt(s, { row: 4, col: 2 })).toEqual({ row: 3, col: 1, box: box(3, 1, 4, 2) });
  // The active cell of a column is the first under what is frozen, where its values start.
  expect(chosenAt(s, { row: -1, col: 2 })).toEqual({ row: 1, col: 2, box: box(0, 2, 9, 2) });
  expect(chosenAt(s, { row: 5, col: -1 })).toEqual({ row: 5, col: 0, box: box(5, 0, 5, 4) });
  expect(chosenAt(s, { row: -1, col: -1 })?.box).toEqual(box(0, 0, 9, 4));
  expect(chosenAt({ ...s, rows: 0 }, { row: 0, col: 0 })).toBeNull();
});

test("the handle stretches from the active cell to the finger, over whole merged blocks", () => {
  const s = sheet();
  expect(stretchedTo(s, cell(5, 3), { row: 2, col: 4 }).box).toEqual(box(2, 3, 5, 4));
  expect(stretchedTo(s, cell(2, 1), { row: 3, col: 1 })).toEqual({ row: 2, col: 1, box: box(2, 1, 4, 2) });
  // Back over where it started it is one cell again.
  expect(isOneCell(s, stretchedTo(s, cell(2, 1), { row: 2, col: 1 }))).toBe(true);
  expect(isOneCell(s, cellAt(s, 4, 2))).toBe(true);
});

test("from cell to cell a merged block is one step, and there is nothing past the sheet's edges", () => {
  const s = sheet();
  const block = { row: 3, col: 1, box: box(3, 1, 4, 2) };
  expect(beside(s, cell(2, 1), { down: 1 })).toEqual(block);
  expect(beside(s, block, { down: 1 })).toEqual(cell(5, 1));
  expect(beside(s, block, { across: 1 })).toEqual(cell(3, 3));
  expect(beside(s, cell(4, 3), { across: -1 })).toEqual(block);
  expect(beside(s, block, { down: -1 })).toEqual(cell(2, 1));
  expect(beside(s, cell(9, 0), { down: 1 })).toBeNull();
  expect(beside(s, cell(0, 0), { across: -1 })).toBeNull();
});

test("an address in a message chooses as much of it as the sheet has, over whole merged blocks", () => {
  const s = sheet();
  // "D9:D", to the last row there may be.
  expect(chosenIn(s, box(8, 3, 19_999, 3))).toEqual({ row: 8, col: 3, box: box(8, 3, 9, 3) });
  expect(chosenIn(s, box(50, 50))).toEqual(cell(9, 4));
  expect(chosenIn(s, box(4, 2, 5, 2))).toEqual({ row: 3, col: 1, box: box(3, 1, 5, 2) });
  expect(chosenIn({ ...s, cols: 0 }, box(0, 0))).toBeNull();
});

test("a block told to the others is found where its cells are by then, and nowhere once one is gone", () => {
  const s = sheet();
  const told = toldBox(s, box(5, 3, 7, 4));
  if (!told) throw new Error("nothing told");
  expect(heardBox({ ...s, rowIds: ["new", ...s.rowIds], colIds: s.colIds.slice(2) }, told)).toEqual(box(6, 1, 8, 2));
  // Moved past each other, they are still the two ends of one block.
  expect(heardBox({ ...s, rowIds: [...s.rowIds].reverse() }, told)).toEqual(box(2, 3, 4, 4));
  expect(heardBox({ ...s, rowIds: s.rowIds.filter((id) => id !== "r7") }, told)).toBeNull();
  expect(toldBox(s, box(5, 3, 10, 4))).toBeNull();
});

test("a hold inside what is chosen is about all of it, on a letter only when its whole column is", () => {
  const s = sheet();
  const some = { row: 1, col: 1, box: box(1, 1, 6, 3) };
  expect(isChosen(s, some, { row: 4, col: 2 })).toBe(true);
  expect(isChosen(s, some, { row: 7, col: 2 })).toBe(false);
  expect(isChosen(s, some, { row: -1, col: 2 })).toBe(false);
  expect(isChosen(s, { row: 1, col: 1, box: box(0, 1, 9, 2) }, { row: -1, col: 2 })).toBe(true);
});

test("rows and columns others put in or take out leave the choice on the same cells", () => {
  const s = sheet();
  const pinned = pinChoice(s, { row: 5, col: 3, box: box(5, 3, 7, 4) });
  const grown = {
    ...s,
    rows: 12,
    merges: [],
    rowIds: [...s.rowIds.slice(0, 2), "new1", "new2", ...s.rowIds.slice(2)],
    cols: 4,
    colIds: s.colIds.slice(1),
  };
  expect(choiceNow(grown, pinned)).toEqual({ row: 7, col: 2, box: box(7, 2, 9, 3) });
  // Nothing moved: the very same one, so nothing is drawn again for it.
  expect(choiceNow(s, pinned)).toBe(pinned.chosen);
});

test("a chosen row that is gone gives way to the one that took its place, and all of a sheet stays all of it", () => {
  const s = { ...sheet(), merges: [] };
  const gone = { ...s, rows: 9, rowIds: s.rowIds.filter((id) => id !== "r9") };
  expect(choiceNow(gone, pinChoice(s, cell(9, 0)))).toEqual(cell(8, 0));
  const column = pinChoice(s, { row: 1, col: 2, box: box(0, 2, 9, 2) });
  const more = { ...s, rows: 12, rowIds: ["top", ...s.rowIds, "end"] };
  expect(choiceNow(more, column)?.box).toEqual(box(0, 2, 11, 2));
  expect(choiceNow({ ...s, rows: 0, rowIds: [] }, column)).toBeNull();
});
