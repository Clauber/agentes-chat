import type { LiveSelection } from "@agenteschat/client";
import { blockText, type DocBlock, type DocParagraph, type DocRun, runsText } from "@agenteschat/live/document";

/**
 * A document on the phone (ADR 0200), the pure part: which blocks the phone edits, a block's style changed (text,
 * headings, quote, code) and its list toggled, the numbers of a numbered list, and what "Ask Atlas" quotes. The words
 * themselves are edited character by character (`text.ts`). The screen draws it; the tests read it.
 */

/** What a block's words are written as. */
export type BlockStyle = "paragraph" | "h1" | "h2" | "h3" | "quote" | "code";

/** The paragraph a quote holds when it is one paragraph (the phone edits that); null otherwise. */
const quoted = (block: DocBlock): DocParagraph | null =>
  block.type === "blockquote" && block.blocks.length === 1 && block.blocks[0]?.type === "paragraph"
    ? block.blocks[0]
    : null;

/** What says a block's side, its level and its list: the paragraph it is, or a quote's one. */
export const itemOf = (block: DocBlock): DocParagraph | null => (block.type === "paragraph" ? block : quoted(block));

/** Whether the phone edits this block's words (a picture, a table, a line and a quote of many parts: on a computer). */
export function editable(block: DocBlock): boolean {
  if (block.type === "paragraph" || block.type === "heading" || block.type === "code_block") return true;
  return quoted(block) !== null;
}

/** The block's style now; a picture, a table or a line has none. */
export function blockStyle(block: DocBlock): BlockStyle | null {
  switch (block.type) {
    case "paragraph":
      return "paragraph";
    case "heading":
      return block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3";
    case "blockquote":
      return "quote";
    case "code_block":
      return "code";
    default:
      return null;
  }
}

/** The block's words as runs, whatever its style (a code block's lines as plain words). */
export function blockRuns(block: DocBlock): DocRun[] {
  if (block.type === "paragraph" || block.type === "heading") return block.runs;
  if (block.type === "code_block") return block.text ? [{ text: block.text }] : [];
  const p = quoted(block);
  return p ? p.runs : [{ text: blockText(block) }];
}

/** Whether nothing is written in the document yet: all it has is one empty paragraph. */
export const isBlank = ([first, second]: readonly DocBlock[]): boolean =>
  !first || (!second && editable(first) && !blockText(first).trim());

/** What a screen reader does with a block where it stands. A finger holds it, and the glass has the same for it. */
export type BlockAct = "ask" | "copy" | "select" | "delete";

/** Those of them a block has: a line across the page says nothing to ask about or to copy, a picture is no words. */
export function blockActs(block: DocBlock, { asks, edits }: { asks: boolean; edits: boolean }): BlockAct[] {
  const acts: BlockAct[] = [];
  const line = block.type === "horizontal_rule";
  if (asks && !line) acts.push("ask");
  if (!line && block.type !== "image" && blockText(block).trim()) acts.push("copy");
  acts.push("select");
  if (edits) acts.push("delete");
  return acts;
}

/** The block in another style, its words, their side and its id kept (code keeps the words alone). */
export function restyled(block: DocBlock, style: BlockStyle): DocBlock {
  const id = block.id ? { id: block.id } : {};
  const runs = blockRuns(block);
  const words = quoted(block) ?? block;
  const align = "align" in words && words.align ? { align: words.align } : {};
  switch (style) {
    case "paragraph":
      return { type: "paragraph", ...id, ...align, runs };
    case "h1":
    case "h2":
    case "h3":
      return { type: "heading", ...id, ...align, level: style === "h1" ? 1 : style === "h2" ? 2 : 3, runs };
    case "quote":
      return { type: "blockquote", ...id, blocks: [{ type: "paragraph", ...align, runs }] };
    case "code":
      return { type: "code_block", ...id, text: runsText(runs) };
  }
}

/** A list item of `list` (the same again: a paragraph again); any other style becomes a paragraph first. */
export function toggledList(block: DocBlock, list: "bullet" | "ordered"): DocBlock {
  const p = block.type === "paragraph" ? block : (restyled(block, "paragraph") as DocParagraph);
  if (p.list === list) {
    const { list: _list, level: _level, ...rest } = p;
    return rest;
  }
  return { ...p, list };
}

/** Everything a block of words can be, as the tools over the keyboard name it: a style, or an item of a list. */
export type BlockForm = BlockStyle | "bullets" | "numbers";

export const BLOCK_FORMS: readonly BlockForm[] = ["paragraph", "h1", "h2", "h3", "bullets", "numbers", "quote", "code"];

/** What the block is now; a picture, a table or a line is none of them. */
export const formOf = (block: DocBlock): BlockForm | null =>
  block.type === "paragraph" && block.list ? (block.list === "bullet" ? "bullets" : "numbers") : blockStyle(block);

/** The block as `form`, its words kept: one that already is stays as it is. */
export function inForm(block: DocBlock, form: BlockForm): DocBlock {
  if (form === formOf(block)) return block;
  if (form === "bullets" || form === "numbers") return toggledList(block, form === "bullets" ? "bullet" : "ordered");
  return restyled(block, form);
}

/** The number each item of a numbered list shows: counted along consecutive items of its level. */
export function listNumbers(blocks: readonly DocBlock[]): Map<string, number> {
  const out = new Map<string, number>();
  const counts: number[] = [];
  for (const block of blocks) {
    if (block.type !== "paragraph" || !block.list) {
      counts.length = 0;
      continue;
    }
    const level = Math.max(0, Math.min(4, block.level ?? 0));
    counts.length = level + 1;
    if (block.list === "ordered") {
      const n = (counts[level] ?? 0) + 1;
      counts[level] = n;
      if (block.id) out.set(block.id, n);
    } else counts[level] = 0;
  }
  return out;
}

/** The most letters a quote carries to the conversation (ADR 0199 §3), and the most its label shows. */
export const QUOTE_MAX = 200;
const LABEL_MAX = 60;

/** Words of the document as a message about them quotes them, with a short label of them ("“Summer came early…”"). */
export function quoteOf(said: string): Pick<LiveSelection, "label" | "text"> {
  const words = said.replace(/\s+/g, " ").trim();
  if (!words) return { label: "¶" };
  const label = words.length > LABEL_MAX ? `${words.slice(0, LABEL_MAX - 1).trimEnd()}…` : words;
  return { label: `“${label}”`, text: words.slice(0, QUOTE_MAX) };
}

/** What "Ask Atlas" sends about a block: its id, and the words chosen in it (or all of its own) as the quote. */
export const askSelection = (block: DocBlock, chosen?: string): LiveSelection | null =>
  block.id ? { ...quoteOf(chosen?.trim() || blockText(block)), block: block.id } : null;
