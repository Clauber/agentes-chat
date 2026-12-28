import type { LiveRoom, LiveSelection } from "@agenteschat/client";
import { LOCAL } from "@agenteschat/live";
import { type DocBlock, readBlock, replaceBlocks } from "@agenteschat/live/document";
import { normalizeHref } from "@agenteschat/live/rich";
import { type Caret, type Typed, textDiffs, through, typedIn } from "../shared/words";
import { caretOf, type Hold, heldAt, holdOf, stillHeld } from "./blocks";
import {
  joinBlock,
  linkHere,
  linkRange,
  openEnd,
  type Place,
  placeAt,
  splitBlock,
  takeBack,
  typeInto,
  wordsOf,
} from "./edits";
import { askSelection } from "./logic";
import { formatRange, hasMark, type Marks, marksAt, plainOf, rangeHas, withMark } from "./text";

/**
 * Writing in a document on the phone (ADR 0200, ADR 0339): which block is written in, what is chosen there, what the
 * tools over the keyboard light and do, and where the others see this person. It draws nothing: the block's field says
 * what was typed and where its caret went, the tools what was pressed, and the screen draws `state`.
 */

/** The block written in. `place`: what its field is to have chosen, until the person moves it. */
export interface Taken {
  id: string;
  place?: Caret | undefined;
}

/** Which tools are in effect where the caret is. */
export interface Lit {
  bold: boolean;
  italic: boolean;
  link: boolean;
}

export interface WritingState {
  taken: Taken | null;
  lit: Lit;
  /** What the glass over the keyboard holds: the tools, everything the block can be, or the place for an address. */
  over: "tools" | "styles" | "address";
}

/** What the person is told: the document refused an edit, a link has no word to go on, an address that isn't one. */
export type WritingTrouble = "refused" | "noWord" | "noAddress";

const DARK: Lit = { bold: false, italic: false, link: false };

export type Writing = ReturnType<typeof createWriting>;

export function createWriting({
  room,
  trouble,
  focus,
}: {
  room: Pick<LiveRoom, "doc" | "setLocal" | "destroyed">;
  trouble: (what: WritingTrouble) => void;
  /** Gives the keyboard back to the words, from the address's field. */
  focus: () => void;
}) {
  const { doc } = room;
  let state: WritingState = { taken: null, lit: DARK, over: "tools" };
  /** What is chosen, as last said: where in which words, and by its own letters. `here` says where it is by now. */
  let held: { at: Caret; words: string; letters: Hold | null } = { at: { start: 0, end: 0 }, words: "", letters: null };
  /** Marks turned on or off with nothing chosen: what is typed next at that place takes them. */
  let pending: { marks: Marks; at: Hold } | null = null;
  /** The empty paragraph a touch under the text made: it goes again if nothing comes of it. */
  let made: string | null = null;
  /** What the address being typed goes on. */
  let linked: Hold | null = null;
  const heard = new Set<() => void>();

  /** The words written in, as stored now: a block of another kind is another node. */
  const words = () => (state.taken ? wordsOf(doc, state.taken.id) : null);

  const hold = (at: Caret, element = words()) => {
    held = { at, words: element ? plainOf(element) : "", letters: element && holdOf(element, at) };
  };
  /** What is chosen, in the words as the document has them now: whatever others wrote around it, it is the same. */
  const here = (): Caret => {
    const now = held.letters && stillHeld(doc, held.letters) ? heldAt(doc, held.letters) : null;
    if (now) return now;
    // Someone took those letters out, or wrote the words anew: what they read says where it is.
    const element = words();
    return through(held.at, element ? textDiffs(held.words, plainOf(element)) : []);
  };

  const litNow = (): Lit => {
    const at = words();
    if (!at) return DARK;
    const { start, end } = here();
    const marks = pending?.marks ?? marksAt(at, start);
    const has = (mark: string) => (end > start ? rangeHas(at, start, end, mark) : hasMark(marks, mark));
    return { bold: has("bold"), italic: has("italic"), link: linkHere(at, { start, end }) !== null };
  };

  /**
   * Tells everyone else in the file where this person's caret is, and then the screen where writing is, when that
   * changed: it may go on to something else at once (a choice), which is the last the others hear.
   */
  const say = (next: Partial<Omit<WritingState, "lit">> = {}) => {
    const was = state;
    state = { ...was, ...next };
    const lit = litNow();
    if (lit.bold !== was.lit.bold || lit.italic !== was.lit.italic || lit.link !== was.lit.link) state.lit = lit;
    if (state.taken === was.taken && state.over === was.over && state.lit === was.lit) state = was;
    if (!room.destroyed && (state.taken || was.taken)) {
      const at = words();
      room.setLocal(
        state.taken
          ? {
              mode: "editing",
              sel: { document: [state.taken.id] },
              cursorPm: at ? caretOf(at, here()) : undefined,
            }
          : { mode: "viewing", sel: undefined, cursorPm: undefined },
      );
    }
    if (state !== was) for (const tell of [...heard]) tell();
  };

  /** Runs an edit of the document: null when it was refused, which is told. */
  const attempt = <T>(edit: () => T): T | null => {
    try {
      return edit();
    } catch {
      trouble("refused");
      return null;
    }
  };
  const format = (range: Caret, marks: Marks) => {
    const at = words();
    if (at) attempt(() => doc.transact(() => formatRange(at, range.start, range.end, marks), LOCAL));
  };

  /** What is chosen, given back to the field: iOS lets go of it when its words are drawn with other marks. */
  const again = (next: Partial<Omit<WritingState, "lit">> = {}) =>
    say({ ...next, taken: state.taken && { id: state.taken.id, place: here() } });

  /** The block written in, its caret the person's again. */
  const free = () => (state.taken?.place ? { id: state.taken.id } : state.taken);

  /** Writing goes on there. Null: it ends. */
  const take = (place: Place | null) => {
    const left = made;
    if (left && left !== place?.id) {
      made = null;
      takeBack(doc, left);
    }
    pending = null;
    linked = null;
    if (place) hold({ start: place.start, end: place.end }, wordsOf(doc, place.id));
    say({ taken: place && { id: place.id, place: held.at }, over: "tools" });
  };

  /** A key that makes, joins or ends blocks: from then on the paragraph a touch made is one the person wants. */
  const go = (change: (id: string) => Place | "ends" | null) => {
    const { taken } = state;
    const next = taken && attempt(() => change(taken.id));
    if (!next) return;
    made = null;
    take(next === "ends" ? null : next);
  };

  /** What the address being typed goes on now, wherever the others' changes took it. */
  const linking = (): Caret | null => {
    const on = state.over === "address" && linked ? heldAt(doc, linked) : null;
    return on && on.end > on.start ? on : null;
  };

  return {
    subscribe: (tell: () => void) => {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
    state: () => state,
    here,
    /** Where that is in these words, which the field holds while the document's are on their way to it. */
    within: (text: string): Caret => {
      const element = words();
      return through(here(), element ? textDiffs(plainOf(element), text) : []);
    },
    linking,

    /** Writes in block `id`, the caret after `at` letters (null: after the last). False: the phone doesn't write there. */
    edit: (id: string, at: number | null = null): boolean => {
      const element = wordsOf(doc, id);
      if (!element) return false;
      const { length } = plainOf(element);
      take(placeAt(id, Math.min(at ?? length, length)));
      return true;
    },
    /** Goes on writing under everything. */
    under: () => {
      const end = attempt(() => openEnd(doc));
      if (!end) return;
      take(end.place);
      if (end.made) made = end.place.id;
    },
    end: () => {
      if (state.taken) take(null);
    },
    /** The field of block `id` lost the keyboard (null: the address's, which had taken it from the words'). */
    left: (id: string | null) => {
      if (state.taken && id === (state.over === "address" ? null : state.taken.id)) take(null);
    },

    /** What the person typed in the field of block `id`. */
    typed: (id: string, what: Typed) => {
      const element = wordsOf(doc, id);
      const mine = state.taken?.id === id;
      const change = element && typedIn(plainOf(element), mine ? here() : null, what);
      if (!change) return;
      // Words typed over others are written as the first of those was.
      const marks = (mine && pending?.marks) || marksAt(element, change.at + (change.remove > 0 ? 1 : 0));
      const done = attempt(() => ({ place: typeInto(doc, id, change, marks) }));
      // A field just left tells its last words late: they go in, and writing stays where it went.
      if (!mine) return;
      // Refused, the field goes back to the document's words, the caret where it was in them.
      if (!done) return again();
      pending = null;
      if (done.place) {
        made = null;
        take(done.place);
        return;
      }
      const after = change.at + change.insert.length;
      hold({ start: after, end: after });
      say({ taken: free() });
    },
    /** The person's caret, or what they chose, in the field of block `id` while it held the words `said`. */
    moved: (id: string, to: Caret, said: string) => {
      const element = state.taken?.id === id ? words() : null;
      if (!element) return;
      hold(through(to, textDiffs(said, plainOf(element))), element);
      const { start, end } = held.at;
      const on = pending && heldAt(doc, pending.at);
      // What was turned on for the next words goes once the caret is somewhere else.
      if (!on || end > start || start < on.start || start > on.start + 1) pending = null;
      say({ taken: free() });
    },
    /** Return. */
    split: () => go((id) => splitBlock(doc, id, here())),
    /** Delete, which only at the words' start does more than its field. */
    join: () => {
      if (here().end === 0) go((id) => joinBlock(doc, id));
    },

    /** Bold or italic: on what is chosen (off when all of it has it), else for the words typed next. */
    toggle: (mark: "bold" | "italic") => {
      const at = words();
      if (!at) return;
      const on = here();
      if (on.end > on.start) {
        format(on, { [mark]: rangeHas(at, on.start, on.end, mark) ? null : {} });
        again();
        return;
      }
      const marks = pending?.marks ?? marksAt(at, on.start);
      pending = { marks: withMark(marks, mark, !hasMark(marks, mark)), at: holdOf(at, on) };
      say();
    },
    /** The block as something else, its words and what is chosen in them the same. */
    restyle: (how: (block: DocBlock) => DocBlock) => {
      const id = state.taken?.id;
      const block = id && readBlock(doc, id);
      if (!id || !block) return;
      const next = how(block);
      const on = here();
      if (next !== block) attempt(() => replaceBlocks(doc, id, undefined, [next], LOCAL));
      hold(on);
      pending = null;
      again({ over: "tools" });
    },
    styles: (open: boolean) => say({ over: open ? "styles" : "tools" }),
    /** A link comes off where one is. Else its address is asked, for what is chosen or the word the caret is in. */
    link: () => {
      const at = words();
      if (!at) return;
      const link = linkHere(at, here());
      if (link) {
        format(link, { link: null });
        again();
        return;
      }
      const on = linkRange(at, here());
      if (!on) return trouble("noWord");
      linked = holdOf(at, on);
      say({ over: "address" });
    },
    /** The address as typed: one that isn't stays in its field, none leaves the words as they were. */
    address: (typed: string | null) => {
      const on = linking();
      if (typed?.trim() && on) {
        const href = normalizeHref(typed);
        if (!href) return trouble("noAddress");
        format(on, { link: { href } });
      }
      linked = null;
      if (on) hold({ start: on.end, end: on.end });
      // Said first: the address's field losing the keyboard to the words' then ends nothing.
      again({ over: "tools" });
      focus();
    },

    /** What is in the person's hands, as a message about it says it: the words chosen, else the block's. */
    about: (): LiveSelection | null => {
      const block = state.taken && readBlock(doc, state.taken.id);
      const at = words();
      if (!block || !at) return null;
      const { start, end } = here();
      return askSelection(block, plainOf(at).slice(start, end) || undefined);
    },
  };
}
