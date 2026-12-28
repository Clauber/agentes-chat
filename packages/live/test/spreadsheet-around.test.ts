import { describe, expect, test } from "bun:test";
import { hasHeader, numbersBy, type SheetAround, sortArea, tableAround } from "../src/spreadsheet/around";
import type { CellValue } from "../src/spreadsheet/values";

/**
 * A sheet from its rows: `_` is empty, a number is one, `!` an error, `=1..3` a formula of rows 1 to 3 of its column and
 * `=b1..3` of the second one, anything else is words.
 */
function sheet(lines: string, frozenRows = 0): SheetAround {
  const cells = lines
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  const read = (text: string | undefined): CellValue => {
    if (text === undefined || text === "_") return null;
    if (text === "!") return { error: "#REF!" };
    if (text.startsWith("=")) return 0;
    return Number.isNaN(Number(text)) ? text : Number(text);
  };
  return {
    rows: cells.length,
    cols: Math.max(...cells.map((row) => row.length)),
    frozenRows,
    value: (r, c) => read(cells[r]?.[c]),
    reads: (r, c) => {
      const [, of, r1, r2] = /^=(b?)(\d+)\.\.(\d+)$/.exec(cells[r]?.[c] ?? "") ?? [];
      const col = of ? 1 : c;
      return r1 && r2 ? [{ r1: Number(r1), c1: col, r2: Number(r2), c2: col }] : [];
    },
  };
}

const block = (r1: number, c1: number, r2: number, c2: number) => ({ r1, c1, r2, c2 });

describe("the table around a cell", () => {
  const two = sheet(`
    Name  Sold  _  Notes
    Ana   3     _  later
    Rui   _     _  _
    _     _     _  _
    Total 3     _  _
  `);
  test("goes on to an empty row and an empty column, over the gaps inside it", () => {
    expect(tableAround(two, 1, 1)).toEqual(block(0, 0, 2, 1));
    expect(tableAround(two, 2, 1)).toEqual(block(0, 0, 2, 1));
    expect(tableAround(two, 4, 0)).toEqual(block(4, 0, 4, 1));
    expect(tableAround(two, 1, 3)).toEqual(block(0, 3, 1, 3));
  });
  test("is all of a long one, whichever of its cells is chosen", () => {
    const long = { rows: 9000, cols: 30, value: (r: number, c: number) => (r < 8000 && c < 4 ? r : null) };
    expect(tableAround(long, 0, 0)).toEqual(block(0, 0, 7999, 3));
    expect(tableAround(long, 7999, 3)).toEqual(block(0, 0, 7999, 3));
  });
  test("an empty cell by itself is alone", () => {
    expect(tableAround(sheet("_ _ _\n_ _ _\n_ _ _\na _ _"), 0, 2)).toEqual(block(0, 2, 0, 2));
  });
});

describe("the names over the columns", () => {
  test("are words over values, by whatever column the block is sorted", () => {
    const named = sheet("City Orders\nLagoa 96\nCentro 128");
    expect(hasHeader(named, block(0, 0, 2, 1))).toBe(true);
    // The rest of the same table has none.
    expect(hasHeader(named, block(1, 0, 2, 1))).toBe(false);
  });
  test("aren't there in rows of words alone, nor over one row, nor where the first holds a number", () => {
    expect(hasHeader(sheet("Ana ana@example.com\nRui rui@example.com"), block(0, 0, 1, 1))).toBe(false);
    expect(hasHeader(sheet("City Orders\nLagoa 96"), block(0, 0, 0, 1))).toBe(false);
    expect(hasHeader(sheet("Lagoa 96\nCentro 128"), block(0, 0, 1, 1))).toBe(false);
  });
  test("may leave one of them unsaid", () => {
    expect(hasHeader(sheet("_ Orders\nLagoa 96\nCentro 128"), block(0, 0, 2, 1))).toBe(true);
  });
});

describe("what sorting moves", () => {
  const sales = sheet("City Orders\nLagoa 96\nCentro 128\nSerra 41");
  test("one cell: its table, the names over it left on top", () => {
    expect(sortArea(sales, block(2, 0, 2, 0), 2, 0)).toEqual({ area: block(0, 0, 3, 1), header: true });
  });
  test("a column by its letter: every row whole, so no value ends up beside another row's", () => {
    expect(sortArea(sales, block(0, 1, 3, 1), 0, 1)).toEqual({ area: block(0, 0, 3, 1), header: true });
  });
  test("a block: that block alone", () => {
    expect(sortArea(sales, block(1, 0, 2, 1), 1, 0)).toEqual({ area: block(1, 0, 2, 1), header: false });
  });
  test("frozen rows never move, and the names may stand under them", () => {
    const titled = sheet("Sales _\nCity Orders\nLagoa 96\nCentro 128", 1);
    expect(sortArea(titled, block(2, 1, 2, 1), 2, 1)).toEqual({ area: block(1, 0, 3, 1), header: true });
    const frozen = sheet("City Orders\nLagoa 96\nCentro 128", 1);
    expect(sortArea(frozen, block(0, 1, 0, 1), 0, 1)).toEqual({ area: block(1, 0, 2, 1), header: false });
    expect(sortArea(frozen, block(0, 0, 2, 0), 1, 0)).toEqual({ area: block(1, 0, 2, 1), header: false });
  });

  /** The last row sorting moves, by the letter of the second column. */
  const upTo = (lines: string) => {
    const { rows, cols, ...at } = sheet(lines);
    return sortArea({ rows, cols, ...at }, block(0, 1, rows - 1, 1), 0, 1).area.r2;
  };
  test("what sums up the rows stays at their foot, with all that is under it", () => {
    const table = "City Orders\nLagoa 96\nCentro 128\nSerra 41";
    expect(upTo(`${table}\nTotal =1..3`)).toBe(3);
    expect(upTo(`${table}\n_ _\nTotal =1..3${"\n_ _".repeat(9)}`)).toBe(4);
    expect(upTo(`${table}\nTotal =1..3\nAverage =1..3\nAim 300\nMissing =4..6`)).toBe(3);
    // By one of its cells, and by a block with the total in it, the same.
    const total = sheet(`${table}\nTotal =1..3`);
    expect(sortArea(total, block(1, 0, 1, 0), 1, 0)).toEqual({ area: block(0, 0, 3, 1), header: true });
    expect(sortArea(total, block(2, 0, 4, 1), 2, 0)).toEqual({ area: block(2, 0, 3, 1), header: false });
  });
  test("a formula of the row over it alone, or of what isn't over it, is of a row like any other", () => {
    expect(upTo("Day Balance\nMon 10\nTue =1..1\nWed =2..2")).toBe(3);
    expect(upTo("Day Sold Before\nMon 10 _\nTue 12 =b1..1\nWed 9 =b1..2\nThu 8 =b1..3")).toBe(4);
    expect(upTo("Day Balance\nMon 10\nTue 12\nWed =5..6\n_ _\nRent 4\nLight 2")).toBe(6);
    // Each of these is worked out from the two over it.
    expect(upTo("Step Value\na 1\nb 1\nc =1..2\nd =2..3\ne =3..4\nf =4..5\ng =5..6")).toBe(7);
  });
});

describe("the numbers by a cell", () => {
  const sold = sheet(`
    City   Mon  Tue  _
    Lagoa  4    5    _
    Centro 6    !    _
    _      _    _    _
  `);
  test("end right over it, or else right before it", () => {
    expect(numbersBy(sold, 3, 1)).toEqual(block(1, 1, 2, 1));
    expect(numbersBy(sold, 1, 3)).toEqual(block(1, 1, 1, 2));
  });
  test("aren't there past a gap, words or an error", () => {
    expect(numbersBy(sold, 3, 2)).toBeNull();
    expect(numbersBy(sold, 3, 3)).toBeNull();
    expect(numbersBy(sold, 1, 1)).toBeNull();
    expect(numbersBy(sold, 0, 0)).toBeNull();
  });
});
