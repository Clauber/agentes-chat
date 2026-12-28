import { describe, expect, test } from "bun:test";
import type { DocCell, DocRun, DocTable } from "@agenteschat/live/document";
import { cellRuns, rowsOnPage, tableView } from "../../src/features/live-files/document/table";

/** A document's table as the phone reads it (ADR 0200): the conversation's table, with the document's own marks. */

type Align = "left" | "center" | "right";
const cell = (runs: DocRun[] | string, align?: Align): DocCell => ({
  blocks: [
    { type: "paragraph", runs: typeof runs === "string" ? [{ text: runs }] : runs, ...(align ? { align } : {}) },
  ],
});
const table = (rows: DocCell[][], header = true): DocTable => ({ type: "table", rows, ...(header ? { header } : {}) });
const said = (view: ReturnType<typeof tableView>) => view.rows.map((row) => row.map((c) => c[0]?.text ?? ""));

describe("a table of a document", () => {
  test("its first row names its columns, and a cell keeps its words' marks and its lines", () => {
    const bold: DocRun[] = [{ text: "Bolo " }, { text: "de fubá", bold: true }];
    const two: DocCell = {
      blocks: [
        { type: "paragraph", runs: [{ text: "Forno" }] },
        { type: "paragraph", runs: [{ text: "180 °C", code: true }] },
      ],
    };
    const view = tableView(
      table([
        [cell("Receita"), cell("Como")],
        [cell(bold), two],
      ]),
    );
    expect(view.header.map((c) => c[0]?.text)).toEqual(["Receita", "Como"]);
    expect(said(view)).toEqual([["Bolo de fubá", "Forno\n180 °C"]]);
    expect(cellRuns(view.rows[0]?.[0] ?? [])).toEqual(bold);
    expect(cellRuns(view.rows[0]?.[1] ?? [])).toEqual([
      { text: "Forno" },
      { text: "\n" },
      { text: "180 °C", code: true },
    ]);
  });

  test("one with no names for its columns keeps every row, and a short row's missing cells", () => {
    const view = tableView(table([[cell("a")], [cell("b"), cell("c")]], false));
    expect(view.header).toEqual([[], []]);
    expect(said(view)).toEqual([["a"], ["b", "c"]]);
  });

  test("numbers line up on the right, unless the document puts their column elsewhere", () => {
    const row = (what: string, price: string, code: string) => [cell(what), cell(price), cell(code, "center")];
    const view = tableView(
      table([row("O que", "Preço", "Código"), row("Bolo", "R$ 40", "1"), row("Pão", "R$ 8", "2")]),
    );
    expect(view.align).toEqual(["left", "right", "center"]);
  });

  test("a cell that is only a link is one, whatever marks its words have, and one with more words isn't", () => {
    const link = "https://acme.example/menu";
    const view = tableView(
      table(
        [
          [
            cell([
              { text: "o ", link },
              { text: "cardápio", link, bold: true },
            ]),
            cell([{ text: "aqui", link }, { text: " tem mais" }]),
          ],
        ],
        false,
      ),
    );
    expect(view.rows[0]).toEqual([
      [{ kind: "link", text: "o cardápio", href: link }],
      [{ kind: "text", text: "aqui tem mais" }],
    ]);
  });

  test("a long one stands on the page by its first rows, fewer the more columns it has, and never for a couple more", () => {
    const of = (rows: number, columns: number) =>
      rowsOnPage(table(Array.from({ length: rows + 1 }, () => Array.from({ length: columns }, () => cell("x")))));
    expect(of(32, 3)).toBe(32);
    expect(of(33, 3)).toBe(30);
    expect(of(500, 20)).toBe(15);
    expect(of(500, 50)).toBe(8);
    expect(rowsOnPage(table([[cell("x")]], false))).toBe(1);
  });
});
