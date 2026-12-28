import type { LiveSelection } from "@agenteschat/client";
import { blockText, type DocBlock, runsText } from "@agenteschat/live/document";
import { type BlockForm, blockRuns, editable, formOf, itemOf, QUOTE_MAX, quoteOf } from "./logic";
import { wordEnd, wordStart } from "./page";
import { runsSlice } from "./text";

/**
 * What is chosen across a document's blocks on the phone (ADR 0339), the pure part. A field chooses only within its
 * own block: this goes from a word of one to a word of another, over whatever stands between them. Words are chosen by
 * the letter; code, a picture, a table, a line and a quote of many parts are taken whole. The screen draws it, the
 * tests read it.
 */

/** A place in a document: after so many letters of one of its blocks. */
export interface Spot {
  block: string;
  at: number;
}

/** What is chosen, from the first of its two ends in the document to the last. */
export interface Choice {
  from: Spot;
  to: Spot;
}
export type Side = keyof Choice;

/** What is chosen of one block. */
export interface Part {
  block: DocBlock;
  start: number;
  end: number;
  /** All of it. */
  whole: boolean;
}

/** The words of a block that is chosen by the letter. Null: it is taken whole. */
export const choosable = (block: DocBlock): string | null =>
  editable(block) && block.type !== "code_block" ? runsText(blockRuns(block)) : null;

/** How far a place goes in a block: one taken whole has a place before it and one after. */
const lengthOf = (block: DocBlock) => choosable(block)?.length ?? 1;

const indexOf = (blocks: readonly DocBlock[], id: string) => blocks.findIndex((block) => block.id === id);

/** All of a block. Null: it has no name to go by. */
export const wholeOf = (block: DocBlock | undefined): Choice | null =>
  block?.id ? { from: { block: block.id, at: 0 }, to: { block: block.id, at: lengthOf(block) } } : null;

/** All of the document. */
export function allOf(blocks: readonly DocBlock[]): Choice | null {
  const first = wholeOf(blocks.find((block) => block.id));
  const last = wholeOf(blocks.findLast((block) => block.id));
  return first && last && { from: first.from, to: last.to };
}

/** What is chosen of each block it goes over, in the document's order. Empty: nothing of it is there. */
export function partsOf(blocks: readonly DocBlock[], choice: Choice | null): Part[] {
  if (!choice) return [];
  const first = indexOf(blocks, choice.from.block);
  const last = indexOf(blocks, choice.to.block);
  if (first < 0) return [];
  const parts = blocks.slice(first, last + 1).map((block, i): Part => {
    if (choosable(block) === null) return { block, start: 0, end: 1, whole: true };
    const length = lengthOf(block);
    const start = i === 0 ? Math.min(choice.from.at, length) : 0;
    const end = first + i === last ? Math.min(choice.to.at, length) : length;
    return { block, start, end, whole: start === 0 && end === length };
  });
  // Between two ends that met there is nothing. An empty paragraph is all there.
  return parts.some(({ start, end, whole }) => whole || end > start) ? parts : [];
}

/** Everything from the first to the last of two choices. */
export function joined(blocks: readonly DocBlock[], a: Choice, b: Choice): Choice {
  const before = (one: Spot, other: Spot) =>
    one.block === other.block ? one.at <= other.at : indexOf(blocks, one.block) < indexOf(blocks, other.block);
  return { from: before(a.from, b.from) ? a.from : b.from, to: before(a.to, b.to) ? b.to : a.to };
}

/**
 * What stays chosen while a finger moves one end of it: the word at the other end. Past it, the choice goes on to the
 * other side of that word, as one made with a mouse does.
 */
export function anchorOf(blocks: readonly DocBlock[], { from, to }: Choice, moves: Side): Choice | null {
  const fixed = moves === "to" ? from : to;
  const block = blocks.find(({ id }) => id === fixed.block);
  const words = block && choosable(block);
  if (typeof words !== "string") return wholeOf(block);
  return moves === "to"
    ? { from: fixed, to: { block: fixed.block, at: wordEnd(words, fixed.at) } }
    : { from: { block: fixed.block, at: wordStart(words, fixed.at) }, to: fixed };
}

// ── What it says ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The words chosen of a block: a table's are its cells, a picture and a line have none. */
export function wordsOfPart({ block, start, end }: Part): string {
  const words = choosable(block);
  if (words !== null) return words.slice(start, end);
  return block.type === "image" || block.type === "horizontal_rule" ? "" : blockText(block);
}

/** How far in an item of a list within another one is written. */
const STEP = "  ";

/**
 * What is chosen as it is copied: words alone, a line without any between two blocks, a list's items one under another
 * with their marks. One block's words, or a part of them, are just that.
 */
export function choiceText(parts: readonly Part[], numbers: ReadonlyMap<string, number>): string {
  let out = "";
  let listed = false;
  for (const part of parts) {
    const words = wordsOfPart(part);
    if (!words.trim()) continue;
    const item = itemOf(part.block);
    const lists = item?.list !== undefined;
    const mark = item?.list === "ordered" ? `${numbers.get(part.block.id ?? "") ?? 1}. ` : "- ";
    if (out) out += listed && lists ? "\n" : "\n\n";
    if (lists && part.start === 0 && parts.length > 1) out += STEP.repeat(item?.level ?? 0) + mark;
    out += words;
    listed = lists;
  }
  return out;
}

/** Its first words, as a message about it quotes them. */
export function quoteOfChoice(parts: readonly Part[]): ReturnType<typeof quoteOf> {
  let said = "";
  for (const part of parts) {
    if (said.length > QUOTE_MAX * 2) break;
    said += `${wordsOfPart(part)} `;
  }
  return quoteOf(said);
}

/** What a message about it says of it: from which block to which, and its first words. */
export function askChoice(parts: readonly Part[]): LiveSelection | null {
  const [first] = parts;
  const last = parts.at(-1);
  if (!first?.block.id || !last?.block.id) return null;
  return {
    ...quoteOfChoice(parts),
    block: first.block.id,
    ...(last === first ? {} : { toBlock: last.block.id }),
  };
}

/** Whether any of it is words, which marks and styles are for. */
export const hasWords = (parts: readonly Part[]): boolean =>
  parts.some((part) => part.end > part.start && choosable(part.block) !== null);

/** Whether all the words chosen carry a mark. */
export function allHave(parts: readonly Part[], mark: "bold" | "italic"): boolean {
  const runs = parts.flatMap(({ block, start, end }) =>
    choosable(block) === null ? [] : runsSlice(blockRuns(block), start, end),
  );
  const said = runs.filter((run) => run.text.trim());
  return said.length > 0 && said.every((run) => run[mark]);
}

/** What all the words chosen are, when they are all the same. */
export function formOfChoice(parts: readonly Part[]): BlockForm | null {
  const forms = new Set(parts.map(({ block }) => formOf(block)).filter((form) => form !== null));
  const [form] = forms;
  return forms.size === 1 && form ? form : null;
}
