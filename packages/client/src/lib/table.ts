import { LINK_END } from "@agenteschat/tokens/link-end";
import { plainInline, tableSparse } from "@agenteschat/ui/markdown";
import { siteName } from "./sites";

/**
 * How a Markdown table lays out in a conversation, on the web and on the phone alike: each column by what its cells
 * hold, so a table fits the width it has before it scrolls. A column that only counts the rows stays narrow; numbers,
 * short words and links stay on one line (a link as its site's icon and name, cut at its end when it is long); only a
 * column of longer text wraps, at its words.
 */
export type TableColumnKind = "index" | "number" | "link" | "short" | "text";

/** A cell as its column's kind reads it: its words without marks, and whether it is nothing but a link. */
export interface TableCellRead {
  text: string;
  link: boolean;
}

/** The longest cell, in letters, of a column that never wraps. */
export const TABLE_SHORT = 18;

/** Rows a table shows in a conversation: the rest open with "See all N rows", as long code opens its lines. */
export const TABLE_PREVIEW_ROWS = 8;

/** A table that shows its first rows only when the rest are more than a couple (two hidden rows aren't worth a tap). */
export const tablePreviewed = (rows: number) => rows > TABLE_PREVIEW_ROWS + 2;

// "429", "-17,2%", "R$ 1.200", "$3.5k", "300 m", "21 dias", "1.000 m²": a number as people write one, with a short unit.
const NUMBER = /^[~≈<>+-]?\s*(R\$|US\$|\$|€|£)?\s*[+-]?\d[\d.,\s]*(%|k|mil|mi|x)?(\s?\p{L}{1,6}[²³.]?)?$/iu;
const COUNT = /^\d{1,4}\.?$/;

/** The kind of each of a table's `columns` columns, read from its rows (the header never counts). */
export function tableColumnKinds(rows: readonly (readonly TableCellRead[])[], columns: number): TableColumnKind[] {
  // Cell by cell, never every row for every column: a table can be wide and long with hardly a cell in it.
  const read = Array.from({ length: columns }, () => ({ cells: 0, links: 0, count: true, number: true, short: true }));
  for (const row of rows)
    row.forEach((cell, c) => {
      const column = read[c];
      const word = cell.text.trim();
      if (!column || !word) return;
      column.cells++;
      if (cell.link) column.links++;
      column.count &&= COUNT.test(word);
      column.number &&= NUMBER.test(word);
      column.short &&= word.length <= TABLE_SHORT;
    });
  return read.map(({ cells, links, count, number, short }, c): TableColumnKind => {
    if (cells === 0) return "short";
    if (c === 0 && count) return "index";
    if (links * 2 >= cells) return "link";
    if (number) return "number";
    return short ? "short" : "text";
  });
}

const LINK_ONLY = /^\[[^\]]+\]\([^)\s]+\)$/;
/** A cell that is nothing but an address, which is its first group. */
export const ADDRESS_ONLY = new RegExp(`^<?(https?:\\/\\/[^\\s<>${LINK_END}]+)>?$`, "i");

/** A cell of a table as written (its Markdown), read for its column's kind. */
export function tableCellRead(raw: string): TableCellRead {
  const cell = raw.trim();
  return { text: plainInline(cell), link: LINK_ONLY.test(cell) || ADDRESS_ONLY.test(cell) };
}

/**
 * The name a link shows in a table: its site ("tecelagem.com.br", without "https://", "www." or the path), or null
 * when it isn't a web address.
 */
export function linkSite(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return siteName(url.host.toLowerCase());
  } catch {
    return null;
  }
}

/**
 * A link where only words show, before somebody decides on them: its name, then where it leads ("October
 * (files.example.com)"), said once when the name is that site. Its whole address when that is no web page's.
 */
export function linkedName(name: string, href: string): string {
  if (/^data:/i.test(href)) return name;
  const to = linkSite(href) ?? href.replace(/^mailto:/i, "");
  return name === to || linkSite(name) === to ? name : `${name} (${to})`;
}

/**
 * A table as a spreadsheet takes it from the clipboard: cells split by tabs, rows by line breaks, so pasted into a
 * sheet each value lands in its own cell. A tab or a line break inside a cell becomes a space. A header that says
 * nothing is no row of it.
 */
export function tableTsv(header: readonly string[], rows: readonly (readonly string[])[], fill?: number): string {
  const clean = (cell: string) => cell.replace(/[\t\r\n]+/g, " ").trim();
  const named = header.some(clean);
  const sparse = tableSparse(rows, header.length, fill);
  return (named ? [header, ...rows] : rows)
    .map((r) => (sparse ? header.slice(0, r.length) : header).map((_, c) => clean(r[c] ?? "")).join("\t"))
    .join("\n");
}
