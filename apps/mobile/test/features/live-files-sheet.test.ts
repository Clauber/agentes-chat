import { describe, expect, test } from "bun:test";
import { initLiveDoc, LOCAL } from "@agenteschat/live";
import {
  colWidths,
  mergeRange,
  SheetEngine,
  setFrozen,
  sheetIds,
  sheetLocale,
  type WorkbookData,
} from "@agenteschat/live/spreadsheet";
import * as Y from "yjs";
import { boxLabel, cellLabel, commitCell, formulaProblem } from "../../src/features/live-files/spreadsheet/edit";
import {
  colWide,
  dataGridSource,
  liveGridLayout,
  liveGridSource,
  liveSheetTabs,
  rowTall,
  selectionStats,
  tableWorkbook,
  workbookTabs,
} from "../../src/features/live-files/spreadsheet/model";
import {
  addressInto,
  formulaKeys,
  keyInto,
  sumInto,
  type Typing,
} from "../../src/features/live-files/spreadsheet/typing";

const PT = sheetLocale("pt-BR");
const EN = sheetLocale("en-US");

function sheet(name = "Planilha 1") {
  const doc = new Y.Doc();
  initLiveDoc(doc, "spreadsheet", { sheetName: name });
  const id = sheetIds(doc)[0] as string;
  const engine = new SheetEngine(doc);
  const source = (locale = PT) => liveGridSource(doc, engine, id, liveGridLayout(doc, id), locale);
  return { doc, id, engine, source };
}

describe("typing into a cell on the phone, in the person's language (ADR 0196)", () => {
  test("Portuguese: decimal comma, semicolons between arguments, Excel's Brazilian names", () => {
    const { doc, id, engine, source } = sheet();
    engine.setLocale(PT);
    expect(commitCell(doc, { sheet: id, row: 0, col: 1 }, "12,5", PT)).toEqual({ ok: true });
    expect(commitCell(doc, { sheet: id, row: 1, col: 1 }, "7,5", PT)).toEqual({ ok: true });
    expect(commitCell(doc, { sheet: id, row: 2, col: 1 }, "=SOMA(B1;B2)", PT)).toEqual({ ok: true });
    const s = source();
    expect(s.value(2, 1)).toBe(20);
    expect(s.input(2, 1)).toBe("=SOMA(B1;B2)");
    expect(s.input(0, 1)).toBe("12,5");
    // The same file read in English shows the English way.
    expect(source(EN).input(2, 1)).toBe("=SUM(B1,B2)");
  });

  test("English: decimal point, commas, the English names", () => {
    const { doc, id, source } = sheet("Sheet 1");
    expect(commitCell(doc, { sheet: id, row: 0, col: 0 }, "1.5", EN)).toEqual({ ok: true });
    expect(commitCell(doc, { sheet: id, row: 1, col: 0 }, "=A1*2", EN)).toEqual({ ok: true });
    expect(source(EN).value(1, 0)).toBe(3);
  });

  test("a formula that can't be read is not written: the bar says why, in words", () => {
    const { doc, id, source } = sheet();
    const write = (text: string) => commitCell(doc, { sheet: id, row: 0, col: 0 }, text, PT);
    expect(write("=B1+")).toEqual({ ok: false, problem: { key: "operand" } });
    expect(source().input(0, 0)).toBe("");
    expect(formulaProblem({ code: "args", fn: "SOMA", min: 1, max: 255 } as never)).toEqual({
      key: "args",
      params: { fn: "SOMA", min: 1, max: 255 },
    });
  });

  test("each edit is one step of the person's own undo, never an agent's", () => {
    const { doc, id, source } = sheet();
    const undo = new Y.UndoManager(doc.getMap("sheets"), { trackedOrigins: new Set([LOCAL]) });
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "Ada", PT);
    undo.stopCapturing();
    expect(source().input(0, 0)).toBe("Ada");
    undo.undo();
    expect(source().input(0, 0)).toBe("");
  });
});

test("parentheses left open at a formula's end are closed, and what else is wrong with it is what is said", () => {
  const { doc, id, source } = sheet();
  const write = (text: string) => commitCell(doc, { sheet: id, row: 0, col: 0 }, text, PT);
  expect(write("=SOMA(B1;SOMA(B2;B3")).toEqual({ ok: true });
  expect(source().input(0, 0)).toBe("=SOMA(B1;SOMA(B2;B3))");
  // Closed, it is how little VLOOKUP was given that is wrong, not its parenthesis.
  expect(write("=PROCV(B1")).toMatchObject({ ok: false, problem: { key: "args", params: { fn: "PROCV" } } });
  expect(source().input(0, 0)).toBe("=SOMA(B1;SOMA(B2;B3))");
});

describe("a formula written with keys and taps", () => {
  /** The words with the caret in them, or what is chosen between two. */
  const at = (marked: string) => {
    const [before = "", chosen = "", after] = marked.split("|");
    const start = before.length;
    return after === undefined
      ? { text: before + chosen, caret: { start, end: start } }
      : { text: before + chosen + after, caret: { start, end: start + chosen.length } };
  };
  const says = (now: Typing | null) => now && `${now.text.slice(0, now.caret)}|${now.text.slice(now.caret)}`;
  const taps = (marked: string, address: string, locale = PT) => {
    const { text, caret } = at(marked);
    return says(addressInto(text, caret, address, null, locale));
  };
  const presses = (marked: string, key: string) => {
    const { text, caret } = at(marked);
    return says(keyInto(text, caret, key));
  };

  test("a cell tapped gives its address where a formula waits for a value, over what is chosen there", () => {
    expect(taps("=SOMA(|", "B2")).toBe("=SOMA(B2|");
    expect(taps("=SOMA(B1; |", "B2")).toBe("=SOMA(B1; B2|");
    expect(taps("=B1*|+2", "C:C")).toBe("=B1*C:C|+2");
    expect(taps("=SOMA(|C2:C8|)", "D2")).toBe("=SOMA(D2|)");
    expect(taps("=SUM(B1,|", "B2", EN)).toBe("=SUM(B1,B2|");
    // A comma is part of a number in Portuguese.
    expect(taps("=SOMA(1,|", "B2")).toBeNull();
    expect(taps("=SOMA(B1|", "B2")).toBeNull();
    expect(taps("SOMA(|", "B2")).toBeNull();
    expect(taps("|=B1", "B2")).toBeNull();
  });

  test("tapping around swaps the address just put for the new one, until something is typed after it", () => {
    const first = addressInto("=SOMA()", { start: 6, end: 6 }, "B2", null, PT);
    expect(says(first)).toBe("=SOMA(B2|)");
    const caret = { start: first?.caret ?? 0, end: first?.caret ?? 0 };
    const second = addressInto(first?.text ?? "", caret, "C10", first?.put ?? null, PT);
    expect(says(second)).toBe("=SOMA(C10|)");
    expect(says(addressInto("=SOMA(C10;)", { start: 10, end: 10 }, "E1", second?.put ?? null, PT))).toBe(
      "=SOMA(C10;E1|)",
    );
  });

  test("a key goes where the caret is, over what is chosen, and = by a value starts a formula with it", () => {
    expect(presses("=B1|+2", "*")).toBe("=B1*|+2");
    expect(presses("=B1|+2|", "%")).toBe("=B1%|");
    expect(presses("7180|", "=")).toBe("=7180|");
    expect(presses("|", "=")).toBe("=|");
    expect(presses("=B1|", "=")).toBe("=B1=|");
  });

  test("the sum's key adds up the numbers by the cell, ready to be of others, and in a formula it is its name", () => {
    const by = sumInto("", { start: 0, end: 0 }, "C2:C8", PT);
    expect(says(by)).toBe("=SOMA(C2:C8|)");
    expect(says(addressInto(by.text, { start: by.caret, end: by.caret }, "D2", by.put, PT))).toBe("=SOMA(D2|)");
    // What it held gives way to it, as to whatever one would write instead.
    expect(says(sumInto("7180", { start: 4, end: 4 }, "C2:C8", PT))).toBe("=SOMA(C2:C8|)");
    expect(says(sumInto("", { start: 0, end: 0 }, null, EN))).toBe("=SUM(|");
    expect(says(sumInto("=B1+", { start: 4, end: 4 }, "C2:C8", PT))).toBe("=B1+SOMA(|");
  });

  test("the keys over the keyboard follow the person's language", () => {
    expect(formulaKeys(PT)).toEqual(expect.arrayContaining([";", "SOMA"]));
    expect(formulaKeys(EN)).toEqual(expect.arrayContaining([",", "SUM"]));
    expect(formulaKeys(EN)).not.toContain(";");
  });

  test("addresses as the glass says them", () => {
    expect(cellLabel(3, 1)).toBe("B4");
    expect(boxLabel({ r1: 1, c1: 1, r2: 8, c2: 4 }, { rows: 100, cols: 26 })).toBe("B2:E9");
  });
});

describe("what the grid draws", () => {
  test("only the cells holding something, in the reader's language, numbers on the right", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "Total", PT);
    commitCell(doc, { sheet: id, row: 0, col: 1 }, "1234,5", PT);
    const cells = source().cells({ r1: 0, c1: 0, r2: 5, c2: 3 });
    expect(cells.map((c) => [c.r, c.c, c.text, c.align])).toEqual([
      [0, 0, "Total", "l"],
      [0, 1, "1234,5", "r"],
    ]);
  });

  test("text runs over the empty cells on its right, until one holds something", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "Um título bem comprido", PT);
    commitCell(doc, { sheet: id, row: 0, col: 3 }, "x", PT);
    const [title] = source().cells({ r1: 0, c1: 0, r2: 0, c2: 4 });
    const widths = colWidths(doc, id);
    expect(title?.spill).toBe(colWide(widths[1] ?? 0) + colWide(widths[2] ?? 0));
  });

  test("words that start out of sight still run into it, unless a cell on their way or a frozen column ends them", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "Um título comprido que passa por cima das colunas", PT);
    commitCell(doc, { sheet: id, row: 1, col: 0 }, "Outro título comprido que passa por cima das colunas", PT);
    commitCell(doc, { sheet: id, row: 1, col: 1 }, "x", PT);
    commitCell(doc, { sheet: id, row: 2, col: 0 }, "Curto", PT);
    const reach = (c1: number) =>
      source()
        .reaching({ r1: 0, c1, r2: 3, c2: 5 })
        .map((c) => [c.r, c.c]);
    expect(reach(2)).toEqual([[0, 0]]);
    setFrozen(doc, id, 0, 1, LOCAL);
    expect(reach(1)).toEqual([]);
  });

  test("a number is told from words that look like one, since cut it would read as another", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "1234,5", PT);
    commitCell(doc, { sheet: id, row: 1, col: 0 }, "'1234,5", PT);
    commitCell(doc, { sheet: id, row: 2, col: 0 }, "=A1*2", PT);
    const cells = source().cells({ r1: 0, c1: 0, r2: 2, c2: 0 });
    expect(cells.map((c) => c.number ?? false)).toEqual([true, false, true]);
  });

  test("an ordinary row has room for a finger, and a thin one stays thin", () => {
    expect(rowTall(24)).toBeGreaterThanOrEqual(40);
    expect(rowTall(3)).toBeLessThan(8);
    expect(colWide(3)).toBeLessThan(8);
  });

  test("an error shows in the reader's words; a merge covers its block", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "=1/0", PT);
    mergeRange(doc, { sheet: id, r1: 2, c1: 0, r2: 3, c2: 2 }, LOCAL);
    const cells = source().cells({ r1: 0, c1: 0, r2: 4, c2: 3 });
    expect(cells[0]?.error?.code).toBe("#DIV/0!");
    const merged = cells.find((c) => c.r === 2 && c.c === 0);
    expect(merged).toMatchObject({ rows: 2, cols: 3 });
    // Of a block that starts out of sight, what is in sight is drawn from its top-left cell all the same.
    const block = [{ r: 2, c: 0, rows: 2, cols: 3 }];
    expect(source().reaching({ r1: 3, c1: 1, r2: 4, c2: 2 })).toMatchObject(block);
    expect(source().reaching({ r1: 3, c1: 0, r2: 4, c2: 2 })).toMatchObject(block);
    expect(source().reaching({ r1: 2, c1: 0, r2: 4, c2: 2 })).toEqual([]);
  });

  test("the sheets as tabs, and frozen panes in the shape", () => {
    const { doc, id } = sheet();
    setFrozen(doc, id, 1, 0, LOCAL);
    expect(liveSheetTabs(doc)).toEqual([{ id, name: "Planilha 1" }]);
    expect(liveGridLayout(doc, id)).toMatchObject({ rows: 100, cols: 26, frozenRows: 1, frozenCols: 0 });
  });

  test("the selection's sum, average and count; nothing for one cell", () => {
    const { doc, id, source } = sheet();
    commitCell(doc, { sheet: id, row: 0, col: 0 }, "10", PT);
    commitCell(doc, { sheet: id, row: 1, col: 0 }, "20", PT);
    commitCell(doc, { sheet: id, row: 2, col: 0 }, "nota", PT);
    expect(selectionStats(source(), { r1: 0, c1: 0, r2: 3, c2: 0 })).toEqual({
      sum: 30,
      average: 15,
      count: 3,
      numbers: 2,
    });
    expect(selectionStats(source(), { r1: 0, c1: 0, r2: 0, c2: 0 })).toBeNull();
  });
});

describe("read-only workbooks: uploads and old tables (ADR 0198)", () => {
  const workbook: WorkbookData = {
    sheets: [
      {
        name: "Vendas",
        rows: 3,
        cols: 2,
        cells: [
          { r: 0, c: 0, v: "Mês", s: { b: 1 } },
          { r: 1, c: 1, v: 1234.5, s: { nf: "#,##0.00" } },
          { r: 2, c: 1, v: 99, f: "SUM(B2:B2)" },
          { r: 2, c: 0, e: "#N/A" },
        ],
        frozen: { rows: 1, cols: 0 },
        colWidths: { 0: 140 },
      },
      { name: "Custos", rows: 1, cols: 1, cells: [] },
    ],
  };

  test("values in the reader's language with the file's formats; formulas as the file wrote them", () => {
    const s = dataGridSource(workbook.sheets[0] as WorkbookData["sheets"][number], PT, "0");
    expect(s.layout).toMatchObject({ rows: 3, cols: 2, frozenRows: 1 });
    expect(s.layout.colStarts).toEqual([0, colWide(140), colWide(140) + colWide(100)]);
    const cells = s.cells({ r1: 0, c1: 0, r2: 2, c2: 1 });
    expect(cells.find((c) => c.r === 1)?.text).toBe("1.234,50");
    expect(cells.find((c) => c.r === 0)?.bold).toBe(true);
    expect(cells.find((c) => c.r === 2 && c.c === 0)?.text).toBe("#N/D");
    expect(s.input(2, 1)).toBe("=SUM(B2:B2)");
    expect(workbookTabs(workbook)).toEqual([
      { id: "0", name: "Vendas" },
      { id: "1", name: "Custos" },
    ]);
  });

  test("a file that says no widths has columns as wide as what is written in them, within reason", () => {
    const wide = (rows: (string | number)[][], more: Partial<WorkbookData["sheets"][number]> = {}) => {
      const cells = rows.flatMap((row, r) => row.flatMap((v, c) => (v === "" ? [] : [{ r, c, v }])));
      const cols = Math.max(...rows.map((row) => row.length));
      const { colStarts } = dataGridSource({ name: "", rows: rows.length, cols, cells, ...more }, PT, "0").layout;
      return colStarts.slice(1).map((end, c) => end - (colStarts[c] ?? 0));
    };
    const usual = colWide(100);
    const [name = 0, units = 0, price = 0] = wide([
      ["Cliente", "Un.", "Total"],
      ["Padaria Pão de Mel", 3, 1280.5],
    ]);
    // Read whole: a letter takes about half of its size, 15 points here.
    expect(name).toBeGreaterThan(18 * 15 * 0.5);
    expect(units).toBeLessThan(usual);
    expect(price).toBeLessThan(usual);
    // As much written in a script whose letters fill a square takes more.
    expect(wide([["株式会社山田製作所", 1]])[0]).toBeGreaterThan(wide([["Padaria P", 1]])[0] ?? 0);
    const [long = 0] = wide([["palavra ".repeat(80), 1]]);
    expect(long).toBeGreaterThan(name);
    expect(long).toBeLessThan(300);
    // A title that runs over the empty cells beside it, or stands in a merged block, takes no width of its own.
    const title = "Relatório de vendas de outubro";
    const under = ["Jan", 1, 2];
    const block = { merges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }] };
    expect(wide([[title, "", ""], under])[0]).toBe(units);
    expect(wide([[title, "x", ""], under], block)[0]).toBe(units);
    expect(wide([["", 1]])[0]).toBe(usual);
    // One width in the file, and they are its own.
    expect(wide([[title, 1]], { colWidths: { 1: 60 } })).toEqual([usual, colWide(60)]);
  });

  test("an old table is a one-sheet workbook: its header bold and kept on top, numbers on the right", () => {
    const book = tableWorkbook(
      "Leads",
      ["Nome", "Valor"],
      [
        ["Acme", "R$ 1.200"],
        ["Ada", "300"],
      ],
    );
    const only = book.sheets[0];
    expect(only).toMatchObject({ name: "Leads", rows: 3, cols: 2, frozen: { rows: 1, cols: 0 } });
    expect(only?.cells).toContainEqual({ r: 0, c: 0, v: "Nome", s: { b: 1 } });
    expect(only?.cells).toContainEqual({ r: 1, c: 1, v: "R$ 1.200", s: { ha: "r" } });
    expect(only?.cells).toContainEqual({ r: 1, c: 0, v: "Acme" });
  });
});
