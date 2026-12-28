import { expect, test } from "bun:test";
import { initLiveDoc } from "@agenteschat/live";
import { SheetEngine, sheetIds, sheetLocale } from "@agenteschat/live/spreadsheet";
import * as Y from "yjs";
import {
  cellActs,
  chosenWords,
  placeName,
  takesNumber,
  toSum,
} from "../../src/features/live-files/spreadsheet/cell-acts";
import { commitCell } from "../../src/features/live-files/spreadsheet/edit";
import { liveGridLayout, liveGridSource } from "../../src/features/live-files/spreadsheet/model";
import { chosenAt, type GridSelection } from "../../src/features/live-files/spreadsheet/selection";
import { translator } from "./fixtures";

const PT = sheetLocale("pt-BR");

/** A sheet with these cells, by address. */
function sheet(cells: Record<string, string>) {
  const doc = new Y.Doc();
  initLiveDoc(doc, "spreadsheet", { sheetName: "Vendas" });
  const id = sheetIds(doc)[0] as string;
  const engine = new SheetEngine(doc);
  engine.setLocale(PT);
  for (const [address, text] of Object.entries(cells)) {
    const { row, col } = place(address);
    expect(commitCell(doc, { sheet: id, row, col }, text, PT)).toEqual({ ok: true });
  }
  return liveGridSource(doc, engine, id, liveGridLayout(doc, id), PT);
}
const place = (address: string) => ({ row: Number(address.slice(1)) - 1, col: address.charCodeAt(0) - 65 });

/** What is chosen by an address, a letter ("C"), a number ("3"), a block ("B2:B9") or "all". */
function chosen(source: ReturnType<typeof sheet>, what: string): GridSelection {
  const [from = "", to] = what.split(":");
  const touch =
    what === "all"
      ? { row: -1, col: -1 }
      : /^\d+$/.test(what)
        ? { row: Number(what) - 1, col: -1 }
        : /^[A-Z]$/.test(what)
          ? { row: -1, col: what.charCodeAt(0) - 65 }
          : place(from);
  const one = chosenAt(source.layout, touch);
  if (!one) throw new Error(what);
  if (!to) return one;
  const end = place(to);
  return { ...one, box: { r1: one.row, c1: one.col, r2: end.row, c2: end.col } };
}

const SALES = { B1: "Pedidos", B2: "128", B3: "96", B4: "54", C3: "=SOMA(B2:B4)", C4: "=B2/B9", A2: "Centro" };

test("a cell and a block may go into rows and columns, a whole row or column is one, and a reader only takes away", () => {
  const { layout, ...source } = sheet(SALES);
  const acts = (what: string, edits = true) =>
    cellActs(layout, chosen({ layout, ...source }, what), { edits, asks: true });
  expect(acts("C3")).toEqual([["ask"], ["copy", "paste", "clear"], ["lines", "sort"]]);
  expect(acts("B2:B4")).toEqual(acts("C3"));
  expect(acts("B")).toEqual([["ask"], ["copy", "paste", "clear"], ["colsLeft", "colsRight", "sort"], ["deleteCols"]]);
  expect(acts("3")).toEqual([["ask"], ["copy", "paste", "clear"], ["rowsAbove", "rowsBelow"], ["deleteRows"]]);
  // Nobody deletes every row of a sheet from here.
  expect(acts("all")).toEqual([["ask"], ["copy", "paste", "clear"]]);
  expect(acts("B", false)).toEqual([["ask"], ["copy"]]);
  expect(cellActs(layout, chosen({ layout, ...source }, "C3"), { edits: false, asks: false })).toEqual([["copy"]]);
});

test("what is chosen is called what one would call it", async () => {
  const t = await translator("pt-BR");
  const source = sheet(SALES);
  const name = (what: string) => placeName(t, source.layout, chosen(source, what));
  expect(name("C3")).toBe("C3");
  expect(name("B2:B4")).toBe("B2:B4");
  expect(name("C")).toBe("Coluna C");
  expect(name("3")).toBe("Linha 3");
});

test("the glass says what a cell shows with how it is worked out, or why it isn't, and what several come to", async () => {
  const t = await translator("pt-BR");
  const source = sheet(SALES);
  const says = (what: string) => chosenWords(t, "pt-BR", source, chosen(source, what));
  expect(says("B2")).toEqual({ over: "B2", shown: "128", empty: false });
  expect(says("C3")).toEqual({ over: "C3 · =SOMA(B2:B4)", shown: "278", empty: false });
  expect(says("D9")).toEqual({ over: "D9", shown: "Vazia", empty: true });
  // An empty cell is worth nothing, and nothing divides by it.
  expect(says("C4").over).toBe(`C4 · ${t("live.sheet.errors.div0")}`);
  expect(says("B2:B4")).toEqual({ over: "B2:B4 · Média 92,67 · Contagem 3", shown: "Soma 278", empty: false });
  expect(says("A1:A2")).toEqual({ over: "A1:A2", shown: "Contagem 1", empty: false });
  expect(says("B")).toMatchObject({ over: "Coluna B · Média 92,67 · Contagem 4", shown: "Soma 278" });
});

test("the sum's key finds the numbers over a cell, or else before it", () => {
  const source = sheet({ ...SALES, E7: "10", F7: "20" });
  const by = (address: string) => toSum(source, place(address).row, place(address).col);
  expect(by("B5")).toBe("B2:B4");
  expect(by("B3")).toBe("B2");
  expect(by("G7")).toBe("E7:F7");
  expect(by("B2")).toBeNull();
});

test("a number is what one writes in a cell that holds one, or under one", () => {
  const source = sheet(SALES);
  const takes = (address: string) => takesNumber(source, place(address).row, place(address).col);
  expect(takes("B3")).toBe(true);
  expect(takes("B5")).toBe(true);
  // Worked out: it is its formula that one writes.
  expect(takes("C3")).toBe(false);
  expect(takes("B1")).toBe(false);
  expect(takes("A1")).toBe(false);
});
