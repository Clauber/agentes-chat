import type { LiveRoom } from "@agenteschat/client";
import type { DocBlock } from "@agenteschat/live/document";
import { documentBody } from "@agenteschat/live/document";
import * as Y from "yjs";
import { mapCaret, textDiffs } from "../shared/words";
import { byLetter, letterStands, placeNow } from "./blocks";
import {
  allOf,
  anchorOf,
  type Choice,
  choosable,
  joined,
  type Part,
  partsOf,
  type Side,
  type Spot,
  wholeOf,
} from "./choice";
import { deleteParts, markParts, restyleParts } from "./choice-edits";
import { wordsOf } from "./edits";
import type { BlockForm } from "./logic";
import type { WritingTrouble } from "./writing";

/**
 * Choosing across a document's blocks on the phone (ADR 0339): what is chosen, held by its own letters while others
 * write around them, what is done with it, and what the others in the file see of it. As the writing does
 * (`createWriting`), it draws nothing: a finger says what it is on, the glass what was pressed, and the screen draws
 * `state` and `parts`.
 */

/** One end of what is chosen. */
interface End extends Spot {
  /** The letter it goes by. None: its block is taken whole, or is empty. */
  letter: unknown;
  /** What its block read then. */
  words: string | null;
}

interface Held {
  from: End;
  to: End;
  /** The blocks it went over, by which an end finds its way when its own is gone. */
  ids: ReadonlySet<string>;
}

export interface ChoosingState {
  held: Held | null;
  /** `finger`: one is choosing, and the rest of the page keeps still until it lifts. `hand`: it is in the person's hands. */
  phase: "finger" | "hand";
  /** What the glass holds for it: the tools, or everything its words can be. */
  over: "tools" | "styles";
}

/** At most so many blocks are named to the others in the file. */
const TOLD = 20;
const NOTHING: ChoosingState = { held: null, phase: "hand", over: "tools" };

export type Choosing = ReturnType<typeof createChoosing>;

export function createChoosing({
  room,
  read,
  trouble,
}: {
  room: Pick<LiveRoom, "doc" | "setLocal" | "destroyed"> & { undo?: LiveRoom["undo"] };
  /** The document's blocks now. */
  read: () => readonly DocBlock[];
  trouble: (what: WritingTrouble) => void;
}) {
  const { doc } = room;
  let state = NOTHING;
  /** What stays chosen under a finger that moves: the block it held, or the word at the other end. */
  let anchor: Held | null = null;
  const heard = new Set<() => void>();

  const hold = (choice: Choice): Held => {
    const blocks = read();
    const end = (spot: Spot, which: "after" | "before"): End => {
      const block = blocks.find(({ id }) => id === spot.block);
      const words = block ? choosable(block) : null;
      const element = words ? wordsOf(doc, spot.block) : null;
      return { ...spot, words, letter: element && byLetter(element, spot.at, which) };
    };
    return {
      from: end(choice.from, "after"),
      to: end(choice.to, "before"),
      ids: new Set(partsOf(blocks, choice).flatMap(({ block }) => block.id ?? [])),
    };
  };

  /** Where one end is by now, whatever the others wrote around it. Null: nothing of what was chosen is left. */
  const endNow = (held: Held, side: Side, blocks: readonly DocBlock[]): Spot | null => {
    const { block: id, at, letter, words } = held[side];
    const by = letter && letterStands(doc, letter) ? placeNow(doc, letter) : null;
    if (by && by.at !== null) return { block: by.block, at: by.at };
    const block = blocks.find((one) => one.id === id);
    if (!block) {
      const left = (one: DocBlock) => one.id !== undefined && held.ids.has(one.id);
      return wholeOf(side === "from" ? blocks.find(left) : blocks.findLast(left))?.[side] ?? null;
    }
    const now = choosable(block);
    // All of it stays all of it. Else its letters are gone, and what it reads says where they were.
    if (now === null || words === null || at === (side === "from" ? 0 : words.length))
      return wholeOf(block)?.[side] ?? null;
    return { block: id, at: mapCaret(at, textDiffs(words, now), side === "from") };
  };
  const now = (held: Held | null, blocks: readonly DocBlock[]): Choice | null => {
    const from = held && endNow(held, "from", blocks);
    const to = held && endNow(held, "to", blocks);
    return from && to && { from, to };
  };
  const choice = () => now(state.held, read());
  const parts = (): Part[] => partsOf(read(), choice());

  /** Where it is, as the web's editor says and reads its own: between two letters, or two blocks. */
  const told = ({ block, at }: Spot, side: Side) => {
    const words = wordsOf(doc, block);
    if (words && words.nodeName !== "code_block") return byLetter(words, at, "after");
    const body = documentBody(doc);
    const index = body.toArray().findIndex((node) => node instanceof Y.XmlElement && node.getAttribute("id") === block);
    return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(body, index + (side === "to" ? 1 : 0)));
  };

  const say = (next: Partial<ChoosingState>) => {
    const was = state;
    state = { ...was, ...next };
    if (!state.held && !was.held) state = was;
    else if (!room.destroyed && state.held !== was.held) {
      const at = choice();
      room.setLocal(
        at
          ? {
              mode: "viewing",
              sel: { document: [...(state.held?.ids ?? [])].slice(0, TOLD) },
              cursorPm: { anchor: told(at.from, "from"), head: told(at.to, "to") },
            }
          : { mode: "viewing", sel: undefined, cursorPm: undefined },
      );
    }
    if (state !== was) for (const tell of [...heard]) tell();
  };

  const take = (next: Choice | null, phase: ChoosingState["phase"] = "hand") => {
    if (!next) anchor = null;
    say(next ? { held: hold(next), phase, over: "tools" } : NOTHING);
  };
  /** The finger is on this now. Says whether that chose something else than before. */
  const reach = (on: Choice | null): boolean => {
    const blocks = read();
    const from = now(anchor, blocks);
    const was = choice();
    if (!on || !from || !was) return false;
    const next = joined(blocks, from, on);
    if (same(was.from, next.from) && same(was.to, next.to)) return false;
    say({ held: hold(next) });
    return true;
  };

  /** Runs an edit of what is chosen, one step of the undo by itself. False: it was refused, which is told. */
  const does = (edit: (parts: readonly Part[]) => void): boolean => {
    room.undo?.stopCapturing();
    try {
      edit(parts());
      return true;
    } catch {
      trouble("refused");
      return false;
    } finally {
      room.undo?.stopCapturing();
    }
  };

  return {
    subscribe: (tell: () => void) => {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
    state: () => state,
    /** What is chosen of each block, as the document has them now. */
    parts,

    /** A finger holds block `id`: all of it is chosen, and stays so wherever the finger goes from there. */
    hold: (id: string) => {
      const whole = wholeOf(read().find((block) => block.id === id));
      if (!whole) return;
      anchor = hold(whole);
      take(whole, "finger");
    },
    /** That finger is on block `id` now. */
    over: (id: string) => reach(wholeOf(read().find((block) => block.id === id))),
    /** It lifted. Said again to the others: whatever was being written in the document has ended since. */
    lifts: () => {
      if (state.held && state.phase === "finger") say({ held: { ...state.held }, phase: "hand" });
    },
    /** A finger took one end of what is chosen. */
    grab: (side: Side) => {
      const at = choice();
      const word = at && anchorOf(read(), at, side);
      anchor = word && hold(word);
    },
    /** That end goes to this word. */
    stretch: reach,

    /** Letters of block `id`, or all of it when there are none: what a field had chosen. */
    pick: (id: string, start: number, end: number) => {
      const letters = end > start ? { from: { block: id, at: start }, to: { block: id, at: end } } : null;
      take(letters ?? wholeOf(read().find((block) => block.id === id)));
    },
    all: () => take(allOf(read())),
    lets: () => take(null),

    styles: (open: boolean) => say({ over: open ? "styles" : "tools" }),
    toggle: (mark: "bold" | "italic") => does((chosen) => markParts(doc, chosen, mark)),
    restyle: (form: BlockForm) => {
      does((chosen) => restyleParts(doc, chosen, form));
      say({ over: "tools" });
    },
    /** Takes it out of the document. False: it was refused. */
    takeOut: (): boolean => {
      const done = does((chosen) => deleteParts(doc, chosen));
      if (done) take(null);
      return done;
    },
  };
}

const same = (a: Spot, b: Spot) => a.block === b.block && a.at === b.at;
