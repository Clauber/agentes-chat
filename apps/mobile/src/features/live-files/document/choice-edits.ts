import { LOCAL } from "@agenteschat/live";
import { deleteBlocks, readBlock, replaceBlocks } from "@agenteschat/live/document";
import type * as Y from "yjs";
import { allHave, choosable, type Part } from "./choice";
import { wordsOf } from "./edits";
import { type BlockForm, editable, inForm } from "./logic";
import { appendRuns, deleteRange, formatRange, plainOf, runsOf, runsSlice } from "./text";

/** What is done with what is chosen across a document's blocks (ADR 0200, ADR 0339), each as one change of the file. */

/** A mark on all the words chosen, or off them when they all have it. */
export function markParts(doc: Y.Doc, parts: readonly Part[], mark: "bold" | "italic"): void {
  const value = allHave(parts, mark) ? null : {};
  doc.transact(() => {
    for (const { block, start, end } of parts) {
      const words = block.id && choosable(block) !== null ? wordsOf(doc, block.id) : null;
      if (words) formatRange(words, start, end, { [mark]: value });
    }
  }, LOCAL);
}

/** The blocks chosen as something else, each with its own words. What isn't words stays as it is. */
export function restyleParts(doc: Y.Doc, parts: readonly Part[], form: BlockForm): void {
  doc.transact(() => {
    for (const { block } of parts) {
      const now = block.id && editable(block) ? readBlock(doc, block.id) : null;
      if (now?.id) replaceBlocks(doc, now.id, undefined, [inForm(now, form)], LOCAL);
    }
  }, LOCAL);
}

const SPACE_LAST = /[^\S\n]$/;
const SPACE_FIRST = /^[^\S\n]/;
/** What stands right after a word, with no space between. */
const CLOSES = /^(?:[.,;:!?…)\]}»”’]|$)/;

/** What goes along with the words between two others: a space too many where they meet, of the one or the other. */
function seam(before: string, after: string): { back: number; ahead: number } {
  if (SPACE_FIRST.test(after) && (!before || /\s$/.test(before))) return { back: 0, ahead: 1 };
  return { back: SPACE_LAST.test(before) && CLOSES.test(after) ? 1 : 0, ahead: 0 };
}

/**
 * What is chosen goes: blocks chosen whole, and the words of the first and the last. When both of those leave something
 * they become one block, the first with the rest of the last.
 */
export function deleteParts(doc: Y.Doc, parts: readonly Part[]): void {
  const first = parts[0];
  const last = parts.at(-1);
  if (!first?.block.id || !last?.block.id) return;
  const ends = [first.block.id, last.block.id] as const;
  const head = first.whole ? null : wordsOf(doc, ends[0]);
  const tail = last.whole ? null : wordsOf(doc, ends[1]);
  const before = head ? plainOf(head).slice(0, first.start) : "";
  const after = tail ? plainOf(tail).slice(last.end) : "";
  const { back, ahead } = seam(before, after);
  doc.transact(() => {
    if (first === last) {
      if (head) deleteRange(head, first.start - back, last.end + ahead);
      else deleteBlocks(doc, ends[0], undefined, LOCAL);
      return;
    }
    if (!before && tail) {
      // The last one stays as what it is, with what is left of it.
      deleteRange(tail, 0, last.end + ahead);
      deleteBlocks(doc, ends[0], parts.at(-2)?.block.id, LOCAL);
      return;
    }
    if (!before || !head) {
      deleteBlocks(doc, ends[0], ends[1], LOCAL);
      return;
    }
    const rest = tail ? runsSlice(runsOf(tail), last.end + ahead, last.end + after.length) : [];
    deleteRange(head, before.length - back, plainOf(head).length);
    appendRuns(head, rest);
    deleteBlocks(doc, parts[1]?.block.id ?? ends[1], ends[1], LOCAL);
  }, LOCAL);
}
