import { describe, expect, test } from "bun:test";
import { contrastRatio } from "@agenteschat/live";
import { type DocBlock, documentBody, insertBlocks, readDocument, writeDocument } from "@agenteschat/live/document";
import * as Y from "yjs";
import { blockReader, caretOf, placeOf } from "../../src/features/live-files/document/blocks";
import {
  allAtOnce,
  blockUnder,
  breaksCode,
  caretAt,
  caretIn,
  chosenGround,
  type DrawnLine,
  emptyDrop,
  fieldRise,
  goesBy,
  gripAt,
  intoSight,
  roomOver,
  tagPlace,
  tallParts,
  wordAround,
  wordAt,
  wordInk,
} from "../../src/features/live-files/document/page";
import { applyDiff, editableElement } from "../../src/features/live-files/document/text";

const LINE = 26;
/** Lines as a system draws them, 10 points a letter. */
const drawn = (...texts: string[]): DrawnLine[] =>
  texts.map((text, i) => ({ text, x: 0, y: i * LINE, width: text.trimEnd().length * 10, height: LINE }));

describe("where a finger puts the caret, and where someone else's stands", () => {
  const words = "Toast with orange syrup\nand cinnamon";
  const lines = drawn("Toast with ", "orange syrup\n", "and cinnamon");
  const wordAt = (x: number, line: number) => {
    const at = caretAt(words, lines, x, line * LINE + 10);
    return `${words.slice(0, at).split(/\s/).at(-1)}|${words.slice(at).split(/\s/)[0]}`;
  };

  test("at the nearest end of the word under it, on the line under it", () => {
    expect(wordAt(2, 0)).toBe("|Toast");
    expect(wordAt(44, 0)).toBe("Toast|");
    expect(wordAt(8, 1)).toBe("|orange");
    expect(wordAt(200, 1)).toBe("syrup|");
    expect(wordAt(45, 2)).toBe("|cinnamon");
    expect(caretAt(words, lines, 500, 500)).toBe(words.length);
    // A block with nothing in it, and one not drawn yet.
    expect([caretAt("", drawn(" "), 50, 10), caretAt("later", [], 50, 10)]).toEqual([0, 5]);
  });

  test("a system that leaves the break out of its line counts it all the same", () => {
    const bare = drawn("Toast with ", "orange syrup", "and cinnamon");
    expect(caretAt(words, bare, 0, 2 * LINE + 10)).toBe(words.indexOf("and"));
  });

  test("words written with no space between them take it at any letter", () => {
    const at = caretAt("冬のメニュー", drawn("冬のメニュー"), 31, 10);
    expect(at).toBe(3);
  });

  test("a caret stands on the line that holds its letter, and says whether that line goes on after it", () => {
    const at = (letters: number | null) => {
      const place = caretIn(words, lines, letters);
      return place && [lines.indexOf(place.line), words.slice(place.from, place.to), place.ends];
    };
    expect(at(3)).toEqual([0, "Toa", false]);
    expect(at(words.indexOf("orange"))).toEqual([1, "", false]);
    expect(at(words.indexOf("\n"))).toEqual([1, "orange syrup", true]);
    expect(at(null)).toEqual([2, "and cinnamon", true]);
    expect(caretIn(words, [], null)).toBeNull();
  });

  test("the end of what is chosen stands after its last word, though the next letter opens another line", () => {
    const at = (letters: number, ends: boolean) => {
      const place = caretIn(words, lines, letters, ends);
      return place && [lines.indexOf(place.line), words.slice(place.from, place.to), place.ends];
    };
    const wraps = words.indexOf("orange");
    expect([at(wraps, false), at(wraps, true)]).toEqual([
      [1, "", false],
      [0, "Toast with ", true],
    ]);
    expect(at(words.indexOf("and"), true)).toEqual([1, "orange syrup\n", true]);
    expect(at(words.indexOf(" syrup"), true)).toEqual([1, "orange", false]);
    // Nothing comes before a block's first letter.
    expect(at(0, true)).toEqual([0, "", false]);
  });
});

test("all of a field's words chosen at once isn't an end taken to theirs, nor what was chosen already", () => {
  const all = (start: number, end: number) => allAtOnce({ start, end }, { start: 0, end: 9 }, 9);
  expect([all(4, 4), all(0, 0), all(9, 9), all(2, 6)]).toEqual([true, true, true, true]);
  expect([all(0, 4), all(4, 9), all(0, 9)]).toEqual([false, false, false]);
  expect(allAtOnce({ start: 0, end: 0 }, { start: 0, end: 4 }, 9)).toBe(false);
  expect(allAtOnce({ start: 0, end: 0 }, { start: 0, end: 0 }, 0)).toBe(false);
});

describe("a finger that chooses", () => {
  test("begins on the very word whose handle it took, however wide its letters are", () => {
    const words = "Will iii mm, Wax ill. Mimi";
    // Drawn narrower than the letters say, as a font of its own is.
    const lines = [
      { text: "Will iii mm, ", x: 12, y: 0, width: 71, height: 26 },
      { text: "Wax ill. Mimi", x: 12, y: 26, width: 83, height: 26 },
    ];
    for (const { 0: word, index: start } of words.matchAll(/\S+/g)) {
      const end = start + word.length;
      for (const grip of [gripAt(words, lines, start, false), gripAt(words, lines, end, true)])
        expect(grip && wordAt(words, lines, grip.x, grip.y)).toEqual({ start, end });
    }
    expect(gripAt(words, [], 3, true)).toBeNull();
  });

  test("is on the block it stands on, the first over them all and the last under them", () => {
    const tops = [0, 40, 100, 260];
    const under = (y: number) => blockUnder(y, tops.length, (i) => tops[i] ?? 0);
    expect([-50, 0, 39, 40, 99, 100, 259, 260, 9000].map(under)).toEqual([0, 0, 0, 1, 1, 2, 2, 3, 3]);
    expect(blockUnder(10, 1, () => 30)).toBe(0);
  });

  test("takes the page along near an end of what is in sight, faster the nearer it is", () => {
    // What is in sight goes from 100 to 700; the finger was held in the middle of it.
    const at = (y: number) => goesBy(y, 400, 100, 700);
    expect(at(400)).toBe(0);
    expect(at(600)).toBe(0);
    expect(at(650)).toBeGreaterThan(0);
    expect(at(690)).toBeGreaterThan(at(650));
    // Past the end no faster than at it.
    expect(at(760)).toBe(at(700));
    expect(at(150)).toBe(-at(650));
  });

  test("leaves it still while it rests where it was held, near an end as it may be", () => {
    expect(goesBy(690, 688, 100, 700)).toBe(0);
    expect(goesBy(699, 688, 100, 700)).toBeGreaterThan(0);
    // Going back to the middle asks for nothing either.
    expect(goesBy(660, 690, 100, 700)).toBe(0);
  });

  test("lifted, has the end it left under the glass or the bar come out from there, with its round handle", () => {
    // What is in sight goes from 100 to 700, and past the line's middle the handle takes what is left of its room.
    const goes = (line: number, side: "from" | "to", went = true) => intoSight(line, side, went, 100, 700);
    expect([goes(400, "to"), goes(400, "from"), goes(690, "from"), goes(110, "to")]).toEqual([0, 0, 0, 0]);
    const under = goes(690, "to");
    expect(under).toBeGreaterThan(20);
    // The same room at either side, and as much more as the line itself is out of sight.
    expect(goes(110, "from")).toBe(-under);
    expect(goes(790, "to")).toBe(under + 100);
    // What it held may end far under the glass, where it never went, or where it can't have been.
    expect(goes(690, "to", false)).toBe(under);
    expect([goes(790, "to", false), goes(2000, "to")]).toEqual([0, 0]);
  });

  test("has room to rest in between the two ends of a short page", () => {
    expect(goesBy(200, 260, 100, 300)).toBe(0);
    expect(goesBy(200, 120, 100, 300)).toBe(0);
  });
});

describe("someone's name by their caret", () => {
  const tag = (x: number, line: { ends?: boolean; first?: boolean; last?: boolean } = {}) =>
    tagPlace({ name: "Flor", x, width: 350, ends: true, first: false, last: false, ...line });

  test("stands after it where its line says nothing more and has the room for it", () => {
    expect(tag(100)).toEqual({ at: "beside", back: false, covers: false });
    expect(tag(340)).toEqual({ at: "over", back: true, covers: true });
  });

  test("among words goes over its line, or under the block's last, and only over other words does it cover any", () => {
    expect(tag(100, { ends: false })).toEqual({ at: "over", back: false, covers: true });
    expect(tag(100, { ends: false, first: true })).toEqual({ at: "over", back: false, covers: false });
    expect(tag(100, { ends: false, last: true })).toEqual({ at: "under", back: false, covers: false });
  });
});

test("a text too tall to be drawn is cut at the ends of its own lines, none of its words lost nor a line added", () => {
  const lines = drawn(...Array.from({ length: 400 }, (_, i) => `line ${i}${i % 2 ? "\n" : " "}`));
  const words = lines.map((line) => line.text).join("");
  const parts = tallParts(words, lines) ?? [];
  expect(parts.map(({ start }) => words.slice(start, start + 8).trim())).toEqual(["line 0 l", "line 153", "line 306"]);
  // What stands between two parts: nothing after a line that wrapped, the break itself after one that ended there.
  expect(parts.slice(1).map(({ start }, i) => words.slice(parts[i]?.end, start))).toEqual(["", "\n"]);
  expect(parts.at(-1)?.end).toBe(words.length);
  expect(tallParts(words, lines.slice(0, 100))).toBeNull();
});

test("code keeps its lines whole until one is too long to be moved sideways, at the size they are drawn", () => {
  const code = `${"x\n".repeat(500)}${"y".repeat(200)}`;
  expect([breaksCode(code, 14), breaksCode(code, 28), breaksCode("y".repeat(400), 14)]).toEqual([false, true, true]);
});

test("a link goes on the word the caret is in or at the end of, with no comma, and on none where that isn't known", () => {
  const words = "Order menu, then ask ana@example.com about d'Água";
  const at = (place: number) => {
    const word = wordAround(words, place);
    return word && words.slice(word.start, word.end);
  };
  expect([at(0), at(8), at(words.indexOf(",")), at(words.length)]).toEqual(["Order", "menu", "menu", "d'Água"]);
  expect(at(words.indexOf("@"))).toBe("ana@example.com");
  expect(at(words.indexOf(",") + 1)).toBeNull();
  expect(wordAround("冬のメニュー", 2)).toBeNull();
});

describe("a colour someone gave their words", () => {
  const WHITE = "#ffffff";
  const BLACK = "#000000";

  test("stands where it can be read, and gives way to the page's own where it can't", () => {
    expect([wordInk({ color: "#c0291f" }, WHITE), wordInk({ color: "#c0291f" }, BLACK)]).toEqual([
      "#c0291f",
      "#c0291f",
    ]);
    expect([wordInk({ color: BLACK }, WHITE), wordInk({ color: BLACK }, BLACK)]).toEqual([BLACK, undefined]);
    expect(wordInk({}, BLACK)).toBeUndefined();
  });

  test("a highlight is written on in what reads there, in either theme", () => {
    const onYellow = [WHITE, BLACK].map((ground) => wordInk({ highlight: "#ffe99a" }, ground));
    expect(onYellow[0]).toBe(onYellow[1] as string);
    expect(onYellow[0]).toBe(wordInk({ highlight: "#ffe99a", color: WHITE }, BLACK) as string);
    expect(wordInk({ highlight: "#1b1b1b" }, WHITE)).not.toBe(onYellow[0] as string);
    expect(wordInk({ highlight: "#ffe99a", color: "#1a237e" }, WHITE)).toBe("#1a237e");
  });

  test("what is chosen is told from what isn't on the page and on a highlight, in either theme", () => {
    for (const [ground, ink] of [
      [WHITE, BLACK],
      [BLACK, WHITE],
    ] as const) {
      expect(contrastRatio(chosenGround(undefined, ground, ink), ground)).toBeGreaterThan(1.3);
      for (const highlight of ["#ffe99a", "#1b1b1b"])
        expect(contrastRatio(chosenGround(highlight, ground, ink), highlight)).toBeGreaterThan(1.3);
    }
  });
});

test("a field's words go up to where the text's stood only on the iPhone, by what its line has over its letters", () => {
  const loose = { fontSize: 17, lineHeight: 26 };
  expect(fieldRise(loose, "ios")).toBeGreaterThan(fieldRise({ fontSize: 17, lineHeight: 22 }, "ios"));
  expect(fieldRise({ fontSize: 17, lineHeight: 18 }, "ios")).toBe(0);
  expect(fieldRise(loose, "android")).toBe(0);
});

test("an empty field goes down only on Android, by half of what its line has over its letters", () => {
  // As filmed: at twice the pixels, a 26 point line's first letter stood 6 pixels over where it went next.
  expect(Math.round(emptyDrop({ fontSize: 17, lineHeight: 26 }, "android") * 2)).toBe(6);
  expect(emptyDrop({ fontSize: 17, lineHeight: 18 }, "android")).toBe(0);
  expect(emptyDrop({ fontSize: 17, lineHeight: 26 }, "ios")).toBe(0);
});

/** A document of these blocks. */
function docOf(...blocks: DocBlock[]) {
  const doc = new Y.Doc();
  writeDocument(doc, blocks, null);
  return doc;
}
const words = (id: string, text: string): DocBlock => ({ type: "paragraph", id, runs: [{ text }] });
const elementOf = (doc: Y.Doc, at: number) => {
  const element = editableElement(documentBody(doc).get(at) as Y.XmlElement);
  if (!element) throw new Error("nothing to write in");
  return element;
};

test("a change draws only what it changed again: every other block is the one it was", () => {
  const quote: DocBlock = { type: "blockquote", id: "q", blocks: [{ type: "paragraph", runs: [{ text: "Quoted" }] }] };
  const doc = docOf(words("a", "One"), quote, words("c", "Three"));
  const reader = blockReader(doc);
  const before = reader.read();
  expect(before).toEqual(readDocument(doc));
  applyDiff(elementOf(doc, 1), { at: 0, remove: 0, insert: "Well " }, {});
  const after = reader.read();
  expect(after).toEqual(readDocument(doc));
  expect(after.map((block, i) => block === before[i])).toEqual([true, false, true]);
  insertBlocks(doc, [words("b", "Two")], { after: "a" }, null);
  expect(reader.read().map((block) => after.includes(block))).toEqual([true, false, true, true]);
  // A change it didn't hear of is in what it says next, and from there on it hears again.
  reader.stop();
  applyDiff(elementOf(doc, 0), { at: 0, remove: 0, insert: "Just " }, {});
  const again = reader.read();
  expect(again).toEqual(readDocument(doc));
  applyDiff(elementOf(doc, 0), { at: 0, remove: 0, insert: "And " }, {});
  expect(reader.read()).toEqual(readDocument(doc));
  expect(reader.read().map((block) => again.includes(block))).toEqual([false, true, true, true]);
});

test("a caret said by one app is found by another in the block and after the letters it stood at", () => {
  const doc = docOf(words("a", "One"), {
    type: "paragraph",
    id: "b",
    runs: [{ text: "Toast " }, { text: "with", bold: true }, { text: "\nsyrup" }],
  });
  const text = elementOf(doc, 1);
  const user = { kind: "person", id: "u-ana" } as const;
  const said = (letters: number) =>
    placeOf(doc, { user, mode: "editing", cursorPm: caretOf(text, { start: 0, end: letters }) });
  for (const letters of [0, 8, 10, 11, 16]) expect(said(letters)).toEqual({ block: "b", at: letters });
  // Words that come before it move it along.
  const cursorPm = caretOf(text, { start: 8, end: 8 });
  applyDiff(text, { at: 0, remove: 0, insert: "French " }, {});
  expect(placeOf(doc, { user, mode: "editing", cursorPm })).toEqual({ block: "b", at: 15 });
  // In a block with nothing written, in one that went, and an agent that says only the blocks it is on.
  const empty = docOf({ type: "paragraph", id: "e", runs: [] });
  const inEmpty = caretOf(elementOf(empty, 0), { start: 0, end: 0 });
  expect(placeOf(empty, { user, mode: "editing", cursorPm: inEmpty })).toEqual({ block: "e", at: 0 });
  expect(placeOf(empty, { user, mode: "editing", cursorPm })).toBeNull();
  const agent = { user: { kind: "agent", id: "flor" }, mode: "editing", sel: { document: ["a", "b"] } } as const;
  expect(placeOf(doc, { ...agent, sel: { document: ["a", "b"] } })).toEqual({ block: "b", at: null });
});

test("a page's words keep a conversation's rhythm: a heading by what it opens, a list's items close together", () => {
  const item: DocBlock = { type: "paragraph", list: "bullet", runs: [] };
  const heading: DocBlock = { type: "heading", level: 2, runs: [] };
  const plain = words("a", "One");
  const rooms = [roomOver(undefined, plain), roomOver(plain, heading), roomOver(heading, plain), roomOver(plain, item)];
  expect(rooms[0]).toBe(0);
  expect(rooms[1]).toBeGreaterThan(roomOver(plain, plain));
  expect(rooms[2]).toBeLessThan(roomOver(plain, plain));
  expect(roomOver(item, item)).toBeLessThan(rooms[3] as number);
});
