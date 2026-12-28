import { LOCAL, TIDY } from "@agenteschat/live";
import {
  type DocBlock,
  type DocParagraph,
  type DocRun,
  deleteBlocks,
  documentBody,
  insertBlocks,
  markdownToBlocks,
  readBlock,
  readBlockNode,
  replaceBlocks,
} from "@agenteschat/live/document";
import * as Y from "yjs";
import type { Caret, TextDiff } from "../shared/words";
import { restyled } from "./logic";
import { wordAround } from "./page";
import {
  appendRuns,
  applyDiff,
  deleteRange,
  editableElement,
  linkAround,
  type Marks,
  plainOf,
  rangeHas,
  runsOf,
  runsSlice,
} from "./text";

/**
 * What writing on the phone does to a document's blocks (ADR 0200), over the words themselves (`text.ts`): Return,
 * Delete at a block's start, several lines pasted, the signs people type for a list or a heading (the web's), the word a
 * link goes on, the empty paragraph under everything. Each says where writing goes on. The screen draws it; the tests
 * read it.
 */

/** Where writing goes on: in which block, and what is chosen in it. */
export interface Place extends Caret {
  id: string;
}

export const placeAt = (id: string, letters: number): Place => ({ id, start: letters, end: letters });

const nodeOf = (doc: Y.Doc, id: string) =>
  documentBody(doc)
    .toArray()
    .find((node): node is Y.XmlElement => node instanceof Y.XmlElement && node.getAttribute("id") === id);

/** The words of block `id` as stored now. Null when it is gone, or the phone doesn't write in it. */
export const wordsOf = (doc: Y.Doc, id: string): Y.XmlElement | null => editableElement(nodeOf(doc, id));

const atEnd = (id: string, words: Y.XmlElement) => placeAt(id, plainOf(words).length);

// ── Return and Delete ─────────────────────────────────────────────────────────────────────────────────────────────

/** A paragraph a step out, as on the web: of its list, then of its indent. Null when it is out. */
function lifted({ list, level = 0, ...block }: DocParagraph): DocParagraph | null {
  const out = list ? level : level - 1;
  if (out < 0) return null;
  return out > 0 ? { ...block, level: out } : block;
}

/** The block under this one as one goes on writing: after an item, an item. A heading and a quote end where they are. */
function goesOn(block: DocBlock, runs: DocRun[]): DocBlock {
  if (block.type !== "paragraph") return { type: "paragraph", runs };
  const { id: _id, ...item } = block;
  return { ...item, runs };
}

/**
 * Return. The words after the caret go to a block of their own under this one; at the very start of a block with words
 * they stay, and an empty one comes over them. On an empty item it ends the list.
 */
export function splitBlock(doc: Y.Doc, id: string, { start, end }: Caret): Place | null {
  const words = wordsOf(doc, id);
  const block = readBlock(doc, id);
  if (!words || !block) return null;
  const length = plainOf(words).length;
  const out = length === 0 && block.type === "paragraph" ? lifted(block) : null;
  if (out) {
    replaceBlocks(doc, id, undefined, [out], LOCAL);
    return placeAt(id, 0);
  }
  if (end === 0 && length > 0) {
    insertBlocks(doc, [goesOn(block, [])], { before: id }, LOCAL);
    return placeAt(id, 0);
  }
  return doc.transact(() => {
    const tail = runsSlice(runsOf(words), end, length);
    // A heading broken in two is two headings.
    const next = block.type === "heading" && tail.length > 0 ? { ...block, runs: tail } : goesOn(block, tail);
    // It goes in before anything goes: a document with no room for it keeps every word it had.
    const [made] = insertBlocks(doc, [next], { after: id }, LOCAL);
    deleteRange(words, start, length);
    return made ? placeAt(made, 0) : null;
  }, LOCAL);
}

/** The nearest place over the block at `index` that can be written in: at its end. */
function above(doc: Y.Doc, index: number): Place | null {
  const nodes = documentBody(doc).toArray().slice(0, index);
  for (const node of nodes.reverse()) {
    if (!(node instanceof Y.XmlElement)) continue;
    const words = editableElement(node);
    const id: unknown = node.getAttribute("id");
    if (words && typeof id === "string") return atEnd(id, words);
  }
  return null;
}

/**
 * Delete at a block's start. An item leaves its list and an indented line its indent; the document's first heading,
 * quote or code becomes words again; anything else joins the block over it. Under what can't be written in, an empty
 * block goes and a line across the page goes. "ends": what was being written in is gone, and nothing over it takes it.
 */
export function joinBlock(doc: Y.Doc, id: string): Place | "ends" | null {
  const words = wordsOf(doc, id);
  const block = readBlock(doc, id);
  if (!words || !block) return null;
  const out = block.type === "paragraph" ? lifted(block) : null;
  if (out) {
    replaceBlocks(doc, id, undefined, [out], LOCAL);
    return placeAt(id, 0);
  }
  const nodes = documentBody(doc).toArray();
  const index = nodes.indexOf(nodeOf(doc, id) as Y.XmlElement);
  const over = nodes[index - 1];
  if (!(over instanceof Y.XmlElement)) {
    if (block.type === "paragraph") return null;
    replaceBlocks(doc, id, undefined, [restyled(block, "paragraph")], LOCAL);
    return placeAt(id, 0);
  }
  const into = editableElement(over);
  const runs = runsOf(words);
  if (runs.length === 0) {
    const next = above(doc, index);
    deleteBlocks(doc, id, undefined, LOCAL);
    return next ?? "ends";
  }
  if (into && into.nodeName !== "code_block") {
    const meet = plainOf(into).length;
    doc.transact(() => {
      appendRuns(into, runs);
      deleteBlocks(doc, id, undefined, LOCAL);
    }, LOCAL);
    return placeAt(over.getAttribute("id") as string, meet);
  }
  if (over.nodeName !== "horizontal_rule") return null;
  deleteBlocks(doc, over.getAttribute("id") as string, undefined, LOCAL);
  return placeAt(id, 0);
}

// ── What is typed and pasted ──────────────────────────────────────────────────────────────────────────────────────

const BREAKS = /[\r\n]+/;

/** Where the last letters of a text that are all of this kind begin: its end when the last one isn't. */
function endsIn(kind: RegExp, text: string): number {
  let at = text.length;
  while (at > 0 && kind.test(text.charAt(at - 1))) at -= 1;
  return at;
}

/**
 * A change of a block's words as its field tells it. Says where writing goes on when that isn't where the field left
 * it: several lines become blocks, a sign at a paragraph's start its style, and a third empty line leaves code.
 */
export function typeInto(doc: Y.Doc, id: string, diff: TextDiff, marks: Marks): Place | null {
  const words = wordsOf(doc, id);
  if (!words) return null;
  if (words.nodeName === "code_block") return typeCode(doc, id, words, diff);
  if (!BREAKS.test(diff.insert)) {
    doc.transact(() => applyDiff(words, diff, marks), LOCAL);
    return signed(doc, id, words, diff);
  }
  // A line copied whole brings the break that ends it, which is no line of its own.
  const said = diff.insert.slice(0, endsIn(BREAKS, diff.insert));
  return doc.transact(() => {
    if (BREAKS.test(said)) return paste(doc, id, words, diff, said);
    applyDiff(words, { ...diff, insert: said }, marks);
    const at = placeAt(id, diff.at + said.length);
    return said ? at : splitBlock(doc, id, at);
  }, LOCAL);
}

/** Code keeps its lines, with no marks. After two empty ones at its end, the next Return is a paragraph under it. */
function typeCode(doc: Y.Doc, id: string, words: Y.XmlElement, diff: TextDiff): Place | null {
  const code = plainOf(words);
  if (diff.insert !== "\n" || diff.at !== code.length || !code.endsWith("\n\n")) {
    doc.transact(() => applyDiff(words, diff, {}), LOCAL);
    return null;
  }
  return doc.transact(() => {
    const [made] = insertBlocks(doc, [{ type: "paragraph", runs: [] }], { after: id }, LOCAL);
    deleteRange(words, code.length - 2, code.length);
    return made ? placeAt(made, 0) : null;
  }, LOCAL);
}

/** Markdown as the document's blocks. A picture it points at isn't one of the file's. */
const read = (markdown: string) => markdownToBlocks(markdown, { images: () => null });
const isWords = (block: DocBlock): block is DocParagraph => block.type === "paragraph" && !block.list && !block.level;

/** One of the lines pasted, with the marks written in its words. The indent it had among the others isn't kept. */
const lineRuns = (line: string): DocRun[] => read(line.trim()).flatMap((block) => ("runs" in block ? block.runs : []));

const SPACES = /[^\S\r\n]+/;
/** The spaces at one end of what was pasted, which stand between it and the words it joins. */
const spaces = (text: string): DocRun[] => (text ? [{ text }] : []);

/**
 * Several lines pasted at a place of a block's words. Lists, headings, quotes and tables written as Markdown come in as
 * blocks of their own, as on the web; words are a block for each line, the first and the last joining the words around
 * them (in a list, each an item). They go in before anything goes, as a new block does (`splitBlock`).
 */
function paste(doc: Y.Doc, id: string, words: Y.XmlElement, { at, remove }: TextDiff, text: string): Place | null {
  const block = readBlock(doc, id);
  if (!block) return null;
  const blocks = read(text);
  const lines = blocks.every(isWords) ? text.split(BREAKS).map(lineRuns) : null;
  const length = plainOf(words).length;
  const tail = runsSlice(runsOf(words), at + remove, length);
  if (lines) {
    const [first = [], ...rest] = lines;
    const last = [...(rest.pop() ?? []), ...spaces(text.slice(endsIn(SPACES, text)))];
    const next = [...rest, [...last, ...tail]].map((runs) => goesOn(block, runs));
    const made = insertBlocks(doc, next, { after: id }, LOCAL).at(-1);
    deleteRange(words, at, length);
    appendRuns(words, [...spaces(/^[^\S\r\n]*/.exec(text)?.[0] ?? ""), ...first]);
    return made
      ? placeAt(
          made,
          last.reduce((letters, run) => letters + run.text.length, 0),
        )
      : null;
  }
  const after: DocBlock[] = tail.length > 0 ? [{ type: "paragraph", runs: tail }] : [];
  const made = insertBlocks(doc, [...blocks, ...after], { after: id }, LOCAL);
  deleteRange(words, at, length);
  // They take the place of the empty line they were pasted on.
  if (at === 0 && block.type === "paragraph") deleteBlocks(doc, id, undefined, LOCAL);
  const last = made[blocks.length - 1];
  const written = last ? wordsOf(doc, last) : null;
  if (last && written) return atEnd(last, written);
  const under =
    made[blocks.length] ?? insertBlocks(doc, [{ type: "paragraph", runs: [] }], { after: last ?? id }, LOCAL)[0];
  return under ? placeAt(under, 0) : null;
}

/** What a paragraph becomes by the sign just typed at its start (`said`: its words up to the caret). */
function signOf(said: string, block: DocParagraph): DocBlock[] | null {
  const hashes = /^(#{1,3})\s$/.exec(said)?.[1]?.length;
  if (hashes) return [restyled(block, hashes === 1 ? "h1" : hashes === 2 ? "h2" : "h3")];
  if (/^\s*[-*•]\s$/.test(said)) return block.list === "bullet" ? null : [{ ...block, list: "bullet" }];
  if (/^\s*1[.)]\s$/.test(said)) return block.list === "ordered" ? null : [{ ...block, list: "ordered" }];
  if (/^\s*>\s$/.test(said)) return [restyled(block, "quote")];
  const fence = /^```([a-z0-9_+#.-]{0,40})\s$/i.exec(said);
  if (!fence) return null;
  const code = restyled(block, "code");
  return [code.type === "code_block" && fence[1] ? { ...code, language: fence[1] } : code];
}

/** Three of them on a line of their own are a line across the page. The iPhone writes two as one long one. */
const LINE = /^(?:---|—-|___|\*\*\*)$/;
/** What ends a sign: nothing else typed is looked at again. */
const ENDS = /[\s*_-]$/;

function signed(doc: Y.Doc, id: string, words: Y.XmlElement, { at, insert }: TextDiff): Place | null {
  const block = ENDS.test(insert) ? readBlock(doc, id) : null;
  if (block?.type !== "paragraph") return null;
  const plain = plainOf(words);
  if (!block.list && LINE.test(plain)) {
    const made = replaceBlocks(
      doc,
      id,
      undefined,
      [{ type: "horizontal_rule" }, { type: "paragraph", runs: [] }],
      LOCAL,
    );
    return made[1] ? placeAt(made[1], 0) : null;
  }
  const to = at + insert.length;
  const said = plain.slice(0, to);
  if (!/\s$/.test(said) || !signOf(said, block)) return null;
  return doc.transact(() => {
    deleteRange(words, 0, to);
    const next = signOf(said, readBlock(doc, id) as DocParagraph);
    if (next) replaceBlocks(doc, id, undefined, next, LOCAL);
    return placeAt(id, 0);
  }, LOCAL);
}

// ── Links ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The link where one is, whole: the one the caret is in, or all that is chosen when all of it is one. */
export function linkHere(words: Y.XmlElement, { start, end }: Caret): Caret | null {
  if (end > start) return rangeHas(words, start, end, "link") ? { start, end } : null;
  const link = linkAround(runsOf(words), start);
  return link && { start: link.start, end: link.end };
}

/** What a link goes on: the words chosen, else the word the caret is in. */
export const linkRange = (words: Y.XmlElement, { start, end }: Caret): Caret | null =>
  end > start ? { start, end } : wordAround(plainOf(words), start);

// ── Under everything ──────────────────────────────────────────────────────────────────────────────────────────────

/** The empty paragraph at the document's end, where writing goes on: its last block when it is one, else a new one. */
export function openEnd(doc: Y.Doc): { place: Place; made: boolean } | null {
  const node = documentBody(doc).toArray().at(-1);
  const last = node instanceof Y.XmlElement ? readBlockNode(node, true) : null;
  if (last?.id && isWords(last) && last.runs.length === 0) return { place: placeAt(last.id, 0), made: false };
  const [id] = insertBlocks(doc, [{ type: "paragraph", runs: [] }], {}, LOCAL);
  return id ? { place: placeAt(id, 0), made: true } : null;
}

/** Takes back the empty paragraph a touch made when nothing was written in it: the document is as it was. */
export function takeBack(doc: Y.Doc, id: string): void {
  const block = readBlock(doc, id);
  if (!block || !isWords(block) || block.runs.length > 0) return;
  if (documentBody(doc).length > 1) deleteBlocks(doc, id, undefined, TIDY);
}
