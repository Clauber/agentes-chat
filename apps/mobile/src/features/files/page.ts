import type { Artifact, ArtifactContent } from "@agenteschat/client";
import { parsePatch } from "@agenteschat/client/lib/artifacts";
import {
  extensionOf,
  fileIcon,
  isCodeName,
  isJsonFile,
  isMarkdownFile,
  previewKind,
} from "@agenteschat/client/lib/files";
import type { CanvasPreview } from "@agenteschat/live/canvas";
import { blocksLength, blockText, type DocBlock, markdownToBlocks } from "@agenteschat/live/document";
import type { SlidesPreview } from "@agenteschat/live/slides";
import type { SheetPreview } from "@agenteschat/live/spreadsheet";
import { htmlLines } from "./html-words";

/**
 * A file as its own page, drawn small (ADR 0339): the first lines of a document, the top of a sheet, a diff's first
 * changed lines, a deck's first slide, a board's map, and only for what can't be drawn its type's letters. Pure: what
 * the page shows, from the file's content at its version. `FilePreview` draws it, at any size.
 */

/** How a line of words reads on the page. */
export type PageWords = "title" | "head" | "text" | "quote" | "code";

export type PageLine =
  | { kind: PageWords; text: string }
  /** A list's item: its number or its dot, and how deep it is. */
  | { kind: "item"; mark: string; level: number; text: string }
  | { kind: "table"; grid: PageGrid }
  | { kind: "picture" | "rule" };

export interface PageCell {
  text: string;
  align: "l" | "c" | "r";
  bold: boolean;
}

export interface PageGrid {
  /** Each column's share of the width, adding up to 1. */
  columns: number[];
  /** Its first row names the columns. */
  head: boolean;
  rows: PageCell[][];
}

export type PageShown =
  /** `whole`: nothing of the file was left out. */
  | { kind: "words"; lines: PageLine[]; whole: boolean }
  | ({ kind: "grid" } & PageGrid)
  | { kind: "diff"; lines: { kind: "add" | "del" | "same"; text: string }[] }
  | { kind: "slide"; preview: SlidesPreview }
  | { kind: "board"; preview: CanvasPreview }
  | { kind: "picture" }
  /** A video's still, or a type nothing here draws: its letters, which stand while the still is read. */
  | { kind: "video" | "letters"; letters: string };

/** The most lines, rows and columns a page holds: past them it is cut by its own edge, as a sheet of paper in a folder. */
const PAGE_LINES = 10;
const PAGE_ROWS = 8;
const PAGE_COLUMNS = 3;
const DIFF_LINES = 10;
/** How much of a text is read for its page. */
const TEXT_CHARS = 3000;
/** A sheet's page shows about as many of its columns as fit this many of its own pixels, two at least. */
const SHEET_WIDTH = 360;
const SHEET_COLUMNS = 4;
const COLUMN_LEAST = 40;

const CURRENCY_OR_SIZE = /^(?:R|US)\$|[kKmMbB]$/g;
/** A cell that says a number: "1.240,50", "R$ 89", "12%", "3k", "12/10". */
const isNumber = (cell: string) =>
  cell.length <= 24 && /\d/.test(cell) && !/\p{L}/u.test(cell.replace(CURRENCY_OR_SIZE, ""));
/** A cell with nothing to read: empty, or only a dash. */
const isBlank = (cell: string) => !/[\p{L}\d]/u.test(cell);

/** Rows of words as a page's grid: even columns, one whose cells are all numbers standing to the right. */
function gridOf(head: readonly string[] | null, body: readonly (readonly string[])[], most = PAGE_ROWS): PageGrid {
  const width = Math.max(1, head?.length ?? 0, ...body.map((row) => row.length));
  const count = Math.min(PAGE_COLUMNS, width);
  const shown = body.slice(0, most - (head ? 1 : 0));
  const right = Array.from({ length: count }, (_, j) => {
    const cells = shown.map((row) => row[j] ?? "").filter((cell) => !isBlank(cell));
    // The first column names its row, whatever it holds.
    return j > 0 && cells.length > 0 && cells.every(isNumber);
  });
  const row = (cells: readonly string[], bold: boolean): PageCell[] =>
    right.map((r, j) => ({ text: (cells[j] ?? "").trim(), align: r ? "r" : "l", bold }));
  return {
    // The names a little wider than what stands beside them.
    columns: count === 1 ? [1] : right.map((_, j) => (j === 0 ? 1.25 : 1) / (count + 0.25)),
    head: head !== null,
    rows: [...(head ? [row(head, true)] : []), ...shown.map((cells) => row(cells, false))],
  };
}

/** A spreadsheet's top-left corner, its columns as wide as its own. */
function sheetGrid(preview: SheetPreview): PageGrid {
  // A preview kept by an older version may lack a part.
  const rows = (preview.rows ?? []).slice(0, PAGE_ROWS);
  const all = Math.max(1, preview.widths?.length ?? 0, ...rows.map((row) => row.length));
  const widths: number[] = [];
  let taken = 0;
  for (let j = 0; j < Math.min(all, SHEET_COLUMNS); j++) {
    const width = Math.max(COLUMN_LEAST, preview.widths?.[j] ?? 100);
    if (j >= 2 && taken + width > SHEET_WIDTH) break;
    widths.push(width);
    taken += width;
  }
  const filled = (rows[0] ?? []).flatMap((text, j) => (text.trim() ? [Boolean(preview.bold?.[0]?.[j])] : []));
  return {
    columns: widths.map((width) => width / taken),
    head: filled.length > 0 && filled.every(Boolean),
    rows: rows.map((cells, i) =>
      widths.map((_, j) => ({
        text: cells[j] ?? "",
        align: preview.align?.[i]?.[j] ?? "l",
        bold: Boolean(preview.bold?.[i]?.[j]),
      })),
    ),
  };
}

/** A task's box, as Markdown writes it at the start of an item: "[ ] ", "[x] ". */
const TASK_BOX = /^\[([ xX])\]\s+/;

/** A document's first blocks as the page's lines; blocks with nothing to show take no room. */
function linesOf(blocks: readonly DocBlock[]): PageLine[] {
  const out: PageLine[] = [];
  /** How many numbered items came at each depth of the list being read. */
  const counts: number[] = [];
  let titled = false;
  for (const block of blocks) {
    if (out.length === PAGE_LINES) break;
    if (block.type !== "paragraph" || !block.list) counts.length = 0;
    switch (block.type) {
      case "image":
        out.push({ kind: "picture" });
        continue;
      case "horizontal_rule":
        out.push({ kind: "rule" });
        continue;
      case "table": {
        const rows = block.rows.map((row) => row.map((cell) => cell.blocks.map(blockText).join(" ")));
        const [first, ...rest] = rows;
        if (first) out.push({ kind: "table", grid: block.header ? gridOf(first, rest, 4) : gridOf(null, rows, 4) });
        continue;
      }
    }
    const text = blockText(block).trim();
    if (!text) continue;
    if (block.type === "heading") {
      // The document's own name is its first main heading.
      out.push({ kind: block.level === 1 && !titled ? "title" : "head", text });
      if (block.level === 1) titled = true;
    } else if (block.type === "blockquote") out.push({ kind: "quote", text });
    else if (block.type === "code_block") out.push({ kind: "code", text });
    else if (block.list) {
      const level = block.level ?? 0;
      counts.length = level + 1;
      counts[level] = block.list === "ordered" ? (counts[level] ?? 0) + 1 : 0;
      const box = TASK_BOX.exec(text);
      const mark = box ? (box[1] === " " ? "○" : "✓") : block.list === "ordered" ? `${counts[level]}.` : "•";
      out.push({ kind: "item", mark, level, text: box ? text.slice(box[0].length) : text });
    } else out.push({ kind: "text", text });
  }
  return out;
}

const markdownWords = (markdown: string): PageShown => ({
  kind: "words",
  lines: linesOf(markdownToBlocks(markdown.slice(0, TEXT_CHARS))),
  whole: false,
});

/** The first rows of a text of values: split by whatever its first line is split by most, quoted cells whole. */
export function valueRows(text: string, most: number): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const split = [",", ";", "\t"].reduce((best, mark) =>
    first.split(mark).length > first.split(best).length ? mark : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < most; i++) {
    const at = text[i];
    if (quoted) {
      if (at !== '"') cell += at;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (at === '"' && cell === "") quoted = true;
    else if (at === split || at === "\n") {
      row.push(cell.trim());
      cell = "";
      if (at === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += at;
  }
  if (rows.length < most && (cell.trim() || row.length > 0)) rows.push([...row, cell.trim()]);
  return rows;
}

/** A small text file's own words: a sheet's rows, a document's lines, a page's, or the code as it is written. */
function textPage(name: string, contentType: string, text: string): PageShown | null {
  const start = text.slice(0, TEXT_CHARS);
  const ext = extensionOf(name);
  if (ext === "csv" || ext === "tsv" || contentType.startsWith("text/csv")) {
    const [head, ...rest] = valueRows(start, PAGE_ROWS);
    return head ? { kind: "grid", ...gridOf(head, rest) } : null;
  }
  if (isMarkdownFile(name, contentType)) return markdownWords(text);
  if (previewKind(contentType, name) === "page") return htmlPage(text);
  if (isCodeName(name) || isJsonFile(name, contentType))
    return { kind: "words", lines: [{ kind: "code", text: start.trimEnd() }], whole: false };
  const lines = start.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return null;
  return {
    kind: "words",
    lines: lines.slice(0, PAGE_LINES).map((line) => ({ kind: "text", text: line })),
    whole: false,
  };
}

/** A page made in HTML by its words; one whose words only come once it runs, by its letters. */
function htmlPage(html: string): PageShown {
  const lines = htmlLines(html, PAGE_LINES);
  return lines.length > 0 ? { kind: "words", lines, whole: false } : { kind: "letters", letters: "HTML" };
}

/** A file's type as a few letters: its name's ending, else its title's. */
const lettersOf = (name: string, title: string) =>
  (extensionOf(name) || extensionOf(title) || "file").slice(0, 4).toUpperCase();

/** What a file's page shows. `title` is only for a file whose own name says no type. */
export function pageOf(title: string, content: ArtifactContent): PageShown {
  switch (content.kind) {
    case "document": {
      const preview = content.preview;
      if (!preview) return markdownWords(content.markdown);
      const lines = linesOf(preview.blocks);
      const whole =
        lines.length < PAGE_LINES &&
        preview.count <= preview.blocks.length &&
        preview.chars <= blocksLength(preview.blocks);
      return { kind: "words", lines, whole };
    }
    case "table":
      return { kind: "grid", ...gridOf(content.columns, content.rows) };
    case "spreadsheet":
      return { kind: "grid", ...sheetGrid(content.preview) };
    case "slides":
      return { kind: "slide", preview: content.preview };
    case "canvas":
      return { kind: "board", preview: content.preview };
    case "diff": {
      const lines: { kind: "add" | "del" | "same"; text: string }[] = [];
      for (const file of content.files)
        for (const line of parsePatch(file.patch)) {
          if (line.kind === "hunk") continue;
          // The changed lines tell the story; context only between them.
          if (line.kind === "same" && lines.length === 0) continue;
          lines.push({ kind: line.kind, text: line.text });
          if (lines.length === DIFF_LINES) return { kind: "diff", lines };
        }
      return { kind: "diff", lines };
    }
    case "diagram":
      return { kind: "words", lines: [{ kind: "code", text: content.mermaid.slice(0, TEXT_CHARS) }], whole: false };
    case "html":
      return htmlPage(content.html);
    case "block":
      return content.html ? htmlPage(content.html) : { kind: "letters", letters: "HTML" };
    case "poll":
    case "choices":
      return { kind: "letters", letters: "POLL" };
    case "file": {
      const kind = previewKind(content.contentType, content.name);
      if (kind === "image") return { kind: "picture" };
      const letters = lettersOf(content.name, title);
      if (kind === "video") return { kind: "video", letters };
      const words = content.text ? textPage(content.name || title, content.contentType, content.text) : null;
      return words ?? { kind: "letters", letters };
    }
  }
}

/** What a file's small picture stands on, by what it is: words, cells, a board, or anything else. */
export type PageTone = "words" | "cells" | "board" | "other";

export function pageTone(a: Pick<Artifact, "kind" | "title">): PageTone {
  const icon = a.kind === "file" ? fileIcon(a.title) : null;
  if (a.kind === "document" || icon === "document") return "words";
  if (a.kind === "spreadsheet" || a.kind === "table" || icon === "table") return "cells";
  return a.kind === "canvas" ? "board" : "other";
}

/**
 * Whether a file is drawn from edge to edge of its picture, as a photo is, and not as a page standing on it: a picture,
 * a video, a deck's slide. Before its content is here (`page` null) its kind and its name say.
 */
export function fillsPicture(a: Pick<Artifact, "kind" | "title">, page: PageShown | null): boolean {
  if (page) return page.kind === "picture" || page.kind === "video" || page.kind === "slide";
  const icon = a.kind === "file" ? fileIcon(a.title) : null;
  return a.kind === "slides" || icon === "image" || icon === "video";
}
