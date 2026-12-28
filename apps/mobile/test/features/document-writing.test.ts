import { describe, expect, test } from "bun:test";
import type { PeerState } from "@agenteschat/live/awareness";
import {
  type DocBlock,
  type DocRun,
  documentBody,
  readDocument,
  replaceBlocks,
  writeDocument,
} from "@agenteschat/live/document";
import * as Y from "yjs";
import { placeOf } from "../../src/features/live-files/document/blocks";
import { wordsOf } from "../../src/features/live-files/document/edits";
import { inForm } from "../../src/features/live-files/document/logic";
import { applyDiff, plainOf, runsOf } from "../../src/features/live-files/document/text";
import { createWriting, type WritingTrouble } from "../../src/features/live-files/document/writing";
import type { Caret } from "../../src/features/live-files/shared/words";

/**
 * Writing in a document on the phone (ADR 0200): what the tools over the keyboard do to what is chosen and to what is
 * typed next, where the caret goes under everyone else's changes, and what is told of it.
 */

const p = (...runs: (string | DocRun)[]): DocBlock => ({
  type: "paragraph",
  runs: runs.map((run) => (typeof run === "string" ? { text: run } : run)),
});

/** Runs as one would say them: `um [bolo b] bom`. */
const say = (runs: DocRun[]) =>
  runs
    .map(({ text, bold, italic, link }) => {
      const marks = [bold && "b", italic && "i", link].filter(Boolean).join(" ");
      return marks ? `[${text}|${marks}]` : text;
    })
    .join("");

/**
 * A document of these blocks and the field one writes in, as the iPhone has it: what is typed lands at its caret, the
 * words told first and the caret after them; words drawn again with other marks lose what was chosen in them, unless
 * the writing gives it back.
 */
function open(...blocks: DocBlock[]) {
  const doc = new Y.Doc();
  writeDocument(doc, blocks, null);
  const troubles: WritingTrouble[] = [];
  const told: Partial<PeerState>[] = [];
  let focused = 0;
  const writing = createWriting({
    room: { doc, destroyed: false, setLocal: (state) => void told.push(state) },
    trouble: (what) => troubles.push(what),
    focus: () => {
      focused++;
    },
  });
  const none = { id: "", text: "", drawn: "", start: 0, end: 0 };
  let field = none;
  /** The screen drawn again. */
  const draw = () => {
    const { taken } = writing.state();
    const words = taken && wordsOf(doc, taken.id);
    if (!taken || !words) {
      field = none;
      return;
    }
    const text = plainOf(words);
    const drawn = say(runsOf(words));
    if (field.id !== taken.id) field = { ...none, id: taken.id, text };
    const end = drawn === field.drawn ? field.end : field.start;
    const given = taken.place || field.text !== text ? writing.here() : null;
    field = { ...field, text, drawn, end, ...given };
  };
  writing.subscribe(draw);
  const id = (i: number) => readDocument(doc)[i]?.id ?? "";
  return {
    doc,
    writing,
    id,
    draw,
    troubles,
    told,
    focused: () => focused,
    field: () => field,
    says: (i = 0) => {
      const words = wordsOf(doc, id(i));
      return words ? say(runsOf(words)) : null;
    },
    /** Someone else writes there. */
    other: (i: number, at: number, said: string) => {
      const words = wordsOf(doc, id(i));
      if (words) doc.transact(() => applyDiff(words, { at, remove: 0, insert: said }, {}), "someone else");
    },
    choose: (start: number, end = start) => {
      field = { ...field, start, end };
      writing.moved(field.id, { start, end }, field.text);
    },
    /** Types `words` over what is chosen, or presses Delete `less` times first. */
    types: (words: string, less = 0) => {
      const { id: at, text, start: from, end } = field;
      const start = from - less;
      const next = text.slice(0, start) + words + text.slice(end);
      const caret = start + words.length;
      field = { ...field, text: next, start: caret, end: caret };
      writing.typed(at, { was: text, next });
      draw();
      if (field.id === at) writing.moved(at, { start: caret, end: caret }, next);
    },
  };
}
const chosen = ({ start, end }: Caret) => [start, end];

describe("bold and italic", () => {
  test("turned on with nothing chosen, they are for the words typed next there and nowhere else", () => {
    const { writing, id, says, types, choose } = open(p("um bolo"));
    writing.edit(id(0), 2);
    writing.toggle("bold");
    expect(writing.state().lit).toEqual({ bold: true, italic: false, link: false });
    types(" b");
    types("om");
    expect(says()).toBe("um[ bom|b] bolo");
    writing.toggle("bold");
    types("!");
    expect(says()).toBe("um[ bom|b]! bolo");
    writing.toggle("italic");
    choose(0);
    expect(writing.state().lit.italic).toBe(false);
    types("só ");
    expect(says()).toBe("só um[ bom|b]! bolo");
  });

  test("words typed over others are written as the first of those, and Delete takes the letter before the caret", () => {
    const { writing, id, says, choose, types } = open(p("um b", { text: "bolo", bold: true }, " bom"));
    writing.edit(id(0));
    choose(4, 8);
    types("bis");
    expect(says()).toBe("um b[bis|b] bom");
    choose(4);
    types("", 1);
    expect(says()).toBe("um [bis|b] bom");
  });

  test("on what is chosen they go on and come off whole, and it stays chosen", () => {
    const { doc, writing, id, says, choose, draw, field } = open(p("um ", { text: "bolo", bold: true }, " bom"));
    writing.edit(id(0));
    choose(0, 7);
    expect(writing.state().lit.bold).toBe(false);
    writing.toggle("bold");
    draw();
    expect(says()).toBe("[um bolo|b] bom");
    expect(chosen(field())).toEqual([0, 7]);
    writing.toggle("italic");
    writing.toggle("bold");
    writing.moved(id(0), { start: 0, end: 7 }, "um bolo bom");
    expect(says()).toBe("[um bolo|i] bom");
    writing.restyle((block) => inForm(block, "code"));
    draw();
    writing.restyle((block) => inForm(block, "h2"));
    draw();
    expect(readDocument(doc)[0]).toMatchObject({ type: "heading", level: 2 });
    expect(chosen(field())).toEqual([0, 7]);
  });
});

describe("a link", () => {
  test("goes on the word the caret is in, wherever the others move it while its address is typed", () => {
    const { writing, id, says, other, draw, field, focused } = open(p("veja o cardápio hoje"));
    writing.edit(id(0), 9);
    writing.link();
    expect(writing.state().over).toBe("address");
    other(0, 0, "Ana, ");
    draw();
    expect(writing.linking()).toEqual({ start: 12, end: 20 });
    writing.address("acme.com/menu");
    expect(says()).toBe("Ana, veja o [cardápio|https://acme.com/menu] hoje");
    expect([writing.state().over, focused(), ...chosen(field())]).toEqual(["tools", 1, 20, 20]);
    expect(writing.state().lit.link).toBe(true);
    writing.link();
    expect(says()).toBe("Ana, veja o cardápio hoje");
  });

  test("asks for a word and for an address that is one, and none leaves the words as they were", () => {
    const { writing, id, says, choose, troubles } = open(p("um  bolo"));
    writing.edit(id(0));
    choose(3);
    writing.link();
    expect(writing.state().over).toBe("tools");
    choose(4, 8);
    writing.link();
    writing.address("amanhã");
    expect(troubles).toEqual(["noWord", "noAddress"]);
    expect(writing.state().over).toBe("address");
    writing.address(" ");
    expect(writing.state().over).toBe("tools");
    expect(says()).toBe("um  bolo");
  });

  test("its address's field takes the keyboard from the words without ending them, and ends them with its own", () => {
    const { writing, id } = open(p("um bolo"));
    writing.edit(id(0));
    writing.link();
    writing.left(id(0));
    expect(writing.state().taken?.id).toBe(id(0));
    writing.left(null);
    expect(writing.state()).toMatchObject({ taken: null, over: "tools" });
  });
});

describe("where writing goes on", () => {
  test("what someone else writes before the caret moves it, and what is typed before it shows lands where it was typed", () => {
    const { writing, id, says, other, types, draw, field } = open(p("um bolo"));
    writing.edit(id(0), 2);
    other(0, 0, "Só ");
    draw();
    expect(chosen(field())).toEqual([5, 5]);
    other(0, 0, "É ");
    types("!");
    expect(says()).toBe("É Só um! bolo");
    expect(chosen(field())).toEqual([8, 8]);
  });

  test("letters like the ones after them go in at the caret, whatever of someone else's its field doesn't show yet", () => {
    const { writing, id, says, other, types } = open(p("um", { text: " bolo", bold: true }));
    writing.edit(id(0), 2);
    other(0, 0, "Só ");
    types(" b");
    expect(says()).toBe("Só um b[ bolo|b]");
  });

  test("a block someone wrote anew under the caret leaves it among the same words, and what was turned on for the next", () => {
    const { doc, writing, id, says, other, types, draw, field } = open(p("um bolo bom"));
    writing.edit(id(0), 7);
    writing.toggle("bold");
    other(0, 0, "Só ");
    draw();
    replaceBlocks(doc, id(0), undefined, [{ ...p("Hoje só um bolo bom"), id: id(0) }], "someone else");
    draw();
    expect(chosen(field())).toEqual([15, 15]);
    types("!");
    expect(says()).toBe("Hoje só um bolo[!|b] bom");
  });

  test("the last words of a field just left go into their own block, and nothing of it moves the one written in now", () => {
    const { writing, id, says, told, doc } = open(p("um"), p("dois"));
    writing.edit(id(0));
    writing.edit(id(1), 1);
    writing.typed(id(0), { was: "um", next: "um!" });
    writing.moved(id(0), { start: 3, end: 3 }, "um!");
    writing.left(id(0));
    expect([says(0), says(1)]).toEqual(["um!", "dois"]);
    expect(writing.state().taken?.id).toBe(id(1));
    expect(placeOf(doc, told.at(-1) as PeerState)).toEqual({ block: id(1), at: 1 });
  });

  test("the others see the caret go with the words, and nobody once writing ends", () => {
    const { writing, id, types, told, doc } = open(p("um"), p("dois"));
    writing.edit(id(0));
    types(" bolo");
    expect(told.at(-1)?.mode).toBe("editing");
    expect(placeOf(doc, told.at(-1) as PeerState)).toEqual({ block: id(0), at: 7 });
    writing.split();
    expect(placeOf(doc, told.at(-1) as PeerState)).toEqual({ block: id(1), at: 0 });
    writing.end();
    expect(told.at(-1)).toStrictEqual({ mode: "viewing", sel: undefined, cursorPm: undefined });
  });

  test("Delete joins blocks only from the words' very start", () => {
    const { writing, id, says, choose, doc } = open(p("um "), p("bolo"));
    writing.edit(id(1), 0);
    choose(0, 2);
    writing.join();
    expect(documentBody(doc).length).toBe(2);
    choose(0);
    writing.join();
    expect(says()).toBe("um bolo");
  });

  test("the paragraph a touch under the text makes goes if nothing comes of it, and stays once Return was pressed in it", () => {
    const { writing, id, doc, types } = open(p("um"));
    writing.under();
    expect(documentBody(doc).length).toBe(2);
    writing.left(id(1));
    expect(documentBody(doc).length).toBe(1);
    writing.under();
    writing.split();
    writing.end();
    expect(documentBody(doc).length).toBe(3);
    writing.edit(id(1));
    types("dois");
    writing.end();
    expect(documentBody(doc).length).toBe(3);
  });

  test("a document with no room for one more block says so and keeps every word", () => {
    const { writing, id, says, troubles, choose } = open(p("um bolo"), {
      type: "code_block",
      text: "x".repeat(999_992),
    });
    writing.edit(id(0), 2);
    writing.split();
    expect(troubles).toEqual(["refused"]);
    choose(2);
    writing.typed(id(0), { was: "um bolo", next: "um\ndois\n bolo" });
    expect(troubles).toEqual(["refused", "refused"]);
    expect(says()).toBe("um bolo");
    expect(writing.state().taken).toEqual({ id: id(0), place: { start: 2, end: 2 } });
  });
});

test("a message about what is in one's hands says the words chosen, else the block's", () => {
  const { writing, id, choose } = open(p("um bolo"));
  expect(writing.about()).toBeNull();
  writing.edit(id(0));
  expect(writing.about()).toMatchObject({ block: id(0), text: "um bolo" });
  choose(3, 7);
  expect(writing.about()).toMatchObject({ block: id(0), text: "bolo" });
});
