import { TABLE_PREVIEW_ROWS, tableColumnKinds } from "@agenteschat/client/lib/table";
import { type DocCell, type DocRun, type DocTable, runsText } from "@agenteschat/live/document";
import type { Block, Inline } from "../../chat/logic";

/**
 * A document's table on the phone (ADR 0200, ADR 0339), the pure part: the conversation's own table draws it
 * (`Table`), so here it becomes one, each cell's words as that one measures and sorts them, with their marks kept
 * beside (`cellRuns`) for the page to draw.
 */

export type TableView = Pick<Extract<Block, { kind: "table" }>, "header" | "rows" | "align">;

const marked = new WeakMap<Inline[], DocRun[]>();

/** The words of a cell as the document marks them, by the cell the table was given (`tableView`). */
export const cellRuns = (cell: Inline[]): readonly DocRun[] => marked.get(cell) ?? [];

/** A cell's paragraphs, each on a line of its own. One that holds nothing but a link is that link. */
function cellOf({ blocks }: DocCell): Inline[] {
  const runs = blocks.flatMap((block, i) => (i > 0 ? [{ text: "\n" }, ...block.runs] : block.runs));
  const said = runs.filter((run) => run.text.trim());
  const href = said[0]?.link;
  const only = href !== undefined && said.every((run) => run.link === href);
  const text = runsText(only ? said : runs);
  const cell: Inline[] = text ? [only ? { kind: "link", text, href } : { kind: "text", text }] : [];
  marked.set(cell, runs);
  return cell;
}

const NONE: Inline[] = [];

/** The table, its first `most` rows under its header (all of them: none said). */
export function tableView({ header, rows }: DocTable, most?: number): TableView {
  const head = header ? rows[0] : undefined;
  const body = (head ? rows.slice(1) : rows).slice(0, most);
  const columns = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  const cells = body.map((row) => row.map(cellOf));
  const kinds = tableColumnKinds(
    cells.map((row) => row.map((cell) => ({ text: cell[0]?.text ?? "", link: cell[0]?.kind === "link" }))),
    columns,
  );
  return {
    // As many as there are columns, with nothing in them where the document gives them no names.
    header: Array.from({ length: columns }, (_, at) => (head?.[at] ? cellOf(head[at]) : NONE)),
    rows: cells,
    // As its cells stand, by the first one that says so. Numbers line up on their units unless told otherwise.
    align: kinds.map(
      (kind, at) =>
        body.map((row) => row[at]?.blocks.find((block) => block.align)?.align).find((align) => align !== undefined) ??
        (kind === "number" ? "right" : "left"),
    ),
  };
}

/** The rows a table has under its header. */
export const tableRows = ({ header, rows }: DocTable) => rows.length - (header && rows.length > 0 ? 1 : 0);

/** Texts one table may put on the page: past them the rest is a touch away, or a long one would hold up every word. */
const CELLS = 300;
const MOST_ROWS = 30;

/** How many of a table's rows stand on the page: all, or the first ones when more than a couple would be left out. */
export function rowsOnPage(table: DocTable): number {
  const columns = Math.max(1, table.rows[0]?.length ?? 1);
  const most = Math.max(TABLE_PREVIEW_ROWS, Math.min(MOST_ROWS, Math.floor(CELLS / columns)));
  const count = tableRows(table);
  return count > most + 2 ? most : count;
}
