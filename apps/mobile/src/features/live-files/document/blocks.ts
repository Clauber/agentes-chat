import type { PeerState } from "@agenteschat/live/awareness";
import { type DocBlock, documentBody, readBlockNode } from "@agenteschat/live/document";
import * as Y from "yjs";
import { editableElement, lettersBefore, placeAfter } from "./text";

/**
 * A document's blocks as the phone follows them (ADR 0200): each the same object until something in it changes, so only
 * what changed is drawn again, and the places in them where the carets of the people and agents in the file stand.
 */

type Node = Y.AbstractType<unknown>;

export interface BlockReader {
  /** The document's blocks now. From the first time on it hears of what changes: the rest are the same objects again. */
  read: () => DocBlock[];
  /** Hears no more, until it is asked again. */
  stop: () => void;
}

/** Reads the document's blocks, only what changed since the last time. */
export function blockReader(doc: Y.Doc): BlockReader {
  const body = documentBody(doc);
  /** The blocks as last read, by where they are kept. None while it doesn't hear of the changes. */
  let known: WeakMap<object, DocBlock | null> | null = null;
  const forget = (events: { target: Node }[]) => {
    for (const { target } of events)
      for (let node: Node | null = target; node && node !== body; node = node.parent) known?.delete(node);
  };
  const follow = forget as Parameters<typeof body.observeDeep>[0];
  const blockOf = (node: unknown): DocBlock | null => {
    if (!(node instanceof Y.XmlElement || node instanceof Y.XmlText)) return null;
    let block = known?.get(node);
    if (block === undefined) {
      block = readBlockNode(node, true);
      known?.set(node, block);
    }
    return block;
  };
  return {
    read: () => {
      if (!known) {
        known = new WeakMap();
        body.observeDeep(follow);
      }
      return body
        .toArray()
        .map(blockOf)
        .filter((block) => block !== null);
    },
    stop: () => {
      if (!known) return;
      known = null;
      body.unobserveDeep(follow);
    },
  };
}

/** Where someone is in a document: at a block, after how many of its letters (null: at its end). */
export interface DocPlace {
  block: string;
  at: number | null;
}

/** The top-level block a node stands in, by its id. */
function blockAround(doc: Y.Doc, node: Node | null): { element: Y.XmlElement; id: string } | null {
  const body: unknown = documentBody(doc);
  let at = node;
  while (at && at.parent !== body) at = at.parent;
  const id: unknown = at instanceof Y.XmlElement ? at.getAttribute("id") : null;
  return at instanceof Y.XmlElement && typeof id === "string" ? { element: at, id } : null;
}

/** Where an end of `caretOf` stands now, whatever was written around it since. Null: this document doesn't know it. */
export function placeNow(doc: Y.Doc, end: unknown): DocPlace | null {
  try {
    const at = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(end), doc);
    const block = at && blockAround(doc, at.type);
    if (!at || !block) return null;
    const words = editableElement(block.element);
    return { block: block.id, at: words && lettersBefore(words, at.type, at.index) };
  } catch {
    return null;
  }
}

/**
 * Where someone's presence says they are: a person's caret (`cursorPm`, y-prosemirror's relative positions, which the
 * web sends), else the last block an agent says it is on, at whose end it writes.
 */
export function placeOf(doc: Y.Doc, { cursorPm, sel }: PeerState): DocPlace | null {
  const head = (cursorPm as { head?: unknown } | null | undefined)?.head;
  const caret = head ? placeNow(doc, head) : null;
  if (caret) return caret;
  const block = sel?.document?.at(-1);
  return block ? { block, at: null } : null;
}

/** A place in a block's words by the letter after it, or the one before it: it goes where that one goes. */
export function byLetter(words: Y.XmlElement, letters: number, which: "after" | "before") {
  const { type, index } = placeAfter(words, letters);
  const side = which === "after" ? 0 : -1;
  return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(type as Y.AbstractType<unknown>, index, side));
}

/** This person's caret in a block's words, as the web's editor says and reads its own (`cursorPm`). */
export const caretOf = (words: Y.XmlElement, { start, end }: { start: number; end: number }) => ({
  anchor: byLetter(words, start, "after"),
  head: byLetter(words, end, "after"),
});

/** What is chosen in a block's words, held by its own letters: what others write around them moves it along. */
export type Hold = ReturnType<typeof holdOf>;

/** What others write at either end of what is chosen stays out of it, and a caret stays after the letter before it. */
export const holdOf = (words: Y.XmlElement, { start, end }: { start: number; end: number }) => ({
  start: byLetter(words, start, end > start ? "after" : "before"),
  end: byLetter(words, end, "before"),
});

/** Where that is now, or was before its letters went. Null: its block is gone, or another one took its place. */
export function heldAt(doc: Y.Doc, hold: Hold): { start: number; end: number } | null {
  const start = placeNow(doc, hold.start)?.at ?? null;
  const end = placeNow(doc, hold.end)?.at ?? null;
  return start === null || end === null ? null : { start, end: Math.max(start, end) };
}

/** Whether the letter a place goes by is still there (or there was none): one written over leaves no trace of it. */
export function letterStands(doc: Y.Doc, place: unknown): boolean {
  const { item } = Y.createRelativePositionFromJSON(place);
  const letter = item && Y.getItem(doc.store, item);
  return !letter || (letter instanceof Y.Item && !letter.deleted);
}

/** Whether the letters it goes by are still there: an agent that writes a paragraph over leaves none of them. */
export const stillHeld = (doc: Y.Doc, hold: Hold) => letterStands(doc, hold.start) && letterStands(doc, hold.end);
