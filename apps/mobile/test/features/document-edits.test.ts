import { describe, expect, test } from "bun:test";
import { LOCAL } from "@agenteschat/live";
import {
  type DocBlock,
  type DocParagraph,
  type DocRun,
  documentBody,
  readDocument,
  runsText,
  writeDocument,
} from "@agenteschat/live/document";
import * as Y from "yjs";
import {
  joinBlock,
  linkHere,
  linkRange,
  openEnd,
  type Place,
  splitBlock,
  takeBack,
  typeInto,
  wordsOf,
} from "../../src/features/live-files/document/edits";
import { plainOf } from "../../src/features/live-files/document/text";
import { textDiff } from "../../src/features/live-files/shared/words";

/**
 * What writing on the phone does to a document's blocks (ADR 0200): Return, Delete at a block's start, several lines
 * pasted, the signs typed for a list or a heading, and where the caret goes after each.
 */

const p = (words: string | DocRun[], more: Partial<DocParagraph> = {}): DocBlock => ({
  type: "paragraph",
  ...more,
  runs: typeof words === "string" ? (words ? [{ text: words }] : []) : words,
});
const h = (level: 1 | 2 | 3, words: string): DocBlock => ({ type: "heading", level, runs: [{ text: words }] });
const quote = (words: string): DocBlock => ({ type: "blockquote", blocks: [p(words)] });
const code = (text: string): DocBlock => ({ type: "code_block", text });
const picture: DocBlock = { type: "image", asset: "as_0123456789" };
const rule: DocBlock = { type: "horizontal_rule" };

/** A block as one would write it by hand. */
function line(block: DocBlock): string {
  switch (block.type) {
    case "paragraph": {
      const mark = block.list === "bullet" ? "- " : block.list === "ordered" ? "1. " : "";
      return `${"  ".repeat(block.level ?? 0)}${mark}${runsText(block.runs)}`;
    }
    case "heading":
      return `${"#".repeat(block.level)} ${runsText(block.runs)}`;
    case "blockquote":
      return `> ${block.blocks.map(line).join(" / ")}`;
    case "code_block":
      return `\`\`\`${block.language ?? ""} ${block.text}`;
    default:
      return block.type;
  }
}

/** A document of these blocks, and what one does in it, by the block's place. */
function open(...blocks: DocBlock[]) {
  const doc = new Y.Doc();
  writeDocument(doc, blocks, null);
  const undo = new Y.UndoManager(documentBody(doc), { trackedOrigins: new Set([LOCAL]), captureTimeout: 0 });
  const id = (i: number) => readDocument(doc)[i]?.id ?? "";
  const says = () => readDocument(doc).map(line);
  /** Where writing goes on: which block, and after which of its letters. */
  const at = (place: Place | "ends" | null) =>
    place && place !== "ends" ? [readDocument(doc).findIndex((b) => b.id === place.id), place.start, place.end] : place;
  return {
    doc,
    undo,
    id,
    says,
    at,
    runs: (i: number) => (readDocument(doc)[i] as DocParagraph).runs,
    returns: (i: number, start: number, end = start) => at(splitBlock(doc, id(i), { start, end })),
    deletes: (i: number) => at(joinBlock(doc, id(i))),
    /** The field of block `i` now holds this. */
    types: (i: number, next: string) => {
      const words = wordsOf(doc, id(i));
      const diff = words && textDiff(plainOf(words), next);
      return diff ? at(typeInto(doc, id(i), diff, {})) : null;
    },
    words: (i: number) => wordsOf(doc, id(i)) as Y.XmlElement,
  };
}

describe("Return", () => {
  test("the words after the caret go under, with their marks, and what is chosen goes", () => {
    const file = open(p([{ text: "Oi " }, { text: "a todos", bold: true }]), p("fim"));
    expect(file.returns(0, 5, 7)).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["Oi a ", "dos", "fim"]);
    expect(file.runs(1)).toEqual([{ text: "dos", bold: true }]);
  });

  test("a list goes on with its level, and an item with nothing in it ends it a step at a time", () => {
    const file = open(p("um", { list: "ordered", level: 1 }));
    expect(file.returns(0, 2)).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["  1. um", "  1. "]);
    file.returns(1, 0);
    expect(file.says()).toEqual(["  1. um", "  "]);
    file.returns(1, 0);
    expect(file.says()).toEqual(["  1. um", ""]);
    expect(file.returns(1, 0)).toEqual([2, 0, 0]);
  });

  test("after a heading and after a quote come words, a heading broken in two stays two", () => {
    const file = open(h(2, "Pratos do dia"), quote("Verão chegou"));
    file.returns(1, 12);
    file.returns(0, 13);
    file.returns(0, 6);
    expect(file.says()).toEqual(["## Pratos", "##  do dia", "", "> Verão chegou", ""]);
  });

  test("at the start of a block with words, an empty one comes over it and the words keep their block", () => {
    const file = open(h(1, "Cardápio"), p("um", { list: "bullet" }));
    const [title, item] = [file.id(0), file.id(1)];
    expect(file.returns(1, 0)).toEqual([2, 0, 0]);
    expect(file.returns(0, 0)).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["", "# Cardápio", "- ", "- um"]);
    expect([file.id(1), file.id(3)]).toEqual([title, item]);
  });
});

describe("Delete at a block's start", () => {
  test("an item leaves its list, then its indent, then joins the words over it where they meet", () => {
    const file = open(p("sopa"), p([{ text: "fria", italic: true }], { list: "bullet", level: 1 }));
    expect(file.deletes(1)).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["sopa", "  fria"]);
    file.deletes(1);
    expect(file.says()).toEqual(["sopa", "fria"]);
    expect(file.deletes(1)).toEqual([0, 4, 4]);
    expect(file.runs(0)).toEqual([{ text: "sopa" }, { text: "fria", italic: true }]);
  });

  test("the first heading, quote or code becomes words, and first words stay", () => {
    for (const block of [h(1, "Oi"), quote("Oi"), code("Oi")]) {
      const file = open(block);
      expect(file.deletes(0)).toEqual([0, 0, 0]);
      expect(file.says()).toEqual(["Oi"]);
      expect(file.deletes(0)).toBeNull();
    }
  });

  test("under a picture or code an empty block goes, writing goes on over them, and words stay where they are", () => {
    const file = open(p("sopa"), picture, p(""), code("x = 1"), p(""), p("fim"));
    expect(file.deletes(4)).toEqual([3, 5, 5]);
    expect(file.deletes(4)).toBeNull();
    expect(file.deletes(2)).toEqual([0, 4, 4]);
    expect(file.says()).toEqual(["sopa", "image", "``` x = 1", "fim"]);
    const alone = open(picture, p(""));
    expect(alone.deletes(1)).toBe("ends");
    expect(alone.says()).toEqual(["image"]);
  });

  test("a line across the page goes from over the words", () => {
    const file = open(p("um"), rule, p("dois"));
    expect(file.deletes(2)).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["um", "dois"]);
  });
});

describe("what is typed and pasted", () => {
  test("letters stay where the field put them", () => {
    const file = open(p("sopa"));
    expect(file.types(0, "sopas")).toBeNull();
    expect(file.says()).toEqual(["sopas"]);
  });

  test("several lines are a block each, the first and the last joining the words around them", () => {
    const file = open(p("De entrada: e só."), p("ovos", { list: "bullet" }));
    expect(file.types(1, "ovos\npão\r\n\nleite")).toEqual([3, 5, 5]);
    expect(file.types(0, "De entrada: sopa\n**pão** da casa e só.")).toEqual([1, 12, 12]);
    expect(file.says()).toEqual(["De entrada: sopa", "pão da casa e só.", "- ovos", "- pão", "- leite"]);
    expect(file.runs(1)[0]).toEqual({ text: "pão", bold: true });
  });

  test("the space before them stays, the indent of a line among them goes", () => {
    const file = open(p("A casa"));
    file.types(0, "A casa grande\n    da avó");
    expect(file.says()).toEqual(["A casa grande", "da avó"]);
  });

  test("a line copied with the break that ends it is only its words", () => {
    const file = open(p("Oi !"));
    expect(file.types(0, "Oi gente\n!")).toEqual([0, 8, 8]);
    expect(file.says()).toEqual(["Oi gente!"]);
  });

  test("Markdown comes in as its blocks, the words after the caret under them", () => {
    const file = open(p("Antes. Depois."));
    expect(file.types(0, "Antes. # Título\n- um\n- doisDepois.")).toEqual([3, 4, 4]);
    expect(file.says()).toEqual(["Antes. ", "# Título", "- um", "- dois", "Depois."]);
    const empty = open(p("sopa"), p(""));
    expect(empty.types(1, "| a | b |\n|---|---|\n| 1 | 2 |")).toEqual([2, 0, 0]);
    expect(empty.says()).toEqual(["sopa", "table", ""]);
  });

  test("the signs typed at a paragraph's start are its style, whatever words follow", () => {
    const signs: [string, string][] = [
      ["# ", "# sopa"],
      ["### ", "### sopa"],
      ["- ", "- sopa"],
      ["* ", "- sopa"],
      ["1. ", "1. sopa"],
      ["> ", "> sopa"],
      ["```sql ", "```sql sopa"],
    ];
    for (const [sign, becomes] of signs) {
      const file = open(p("sopa"));
      // All but the space, then the space.
      file.types(0, `${sign.trimEnd()}sopa`);
      expect(file.types(0, `${sign}sopa`)).toEqual([0, 0, 0]);
      expect(file.says()).toEqual([becomes]);
    }
  });

  test("a sign in the middle of words, in a heading or in code is only what it says", () => {
    const file = open(p("a"), h(1, "b"), code("c"));
    expect(file.types(0, "a - ")).toBeNull();
    expect(file.types(1, "- b")).toBeNull();
    expect(file.types(2, "- c")).toBeNull();
    expect(file.says()).toEqual(["a - ", "# - b", "``` - c"]);
  });

  test("three dashes alone are a line across the page, as the iPhone writes them too", () => {
    for (const [before, dashes] of [
      ["--", "---"],
      ["—", "—-"],
    ] as const) {
      const file = open(p(before), p("fim"));
      expect(file.types(0, dashes)).toEqual([1, 0, 0]);
      expect(file.says()).toEqual(["horizontal_rule", "", "fim"]);
    }
  });

  test("code keeps its lines, and a third empty one leaves it", () => {
    const file = open(code("a"));
    expect(file.types(0, "a\n\n")).toBeNull();
    expect(file.types(0, "a\n\n\n")).toEqual([1, 0, 0]);
    expect(file.says()).toEqual(["``` a", ""]);
  });
});

test("a link goes on what is chosen, else on the caret's word, and is found whole from inside it", () => {
  const link = "https://acme.com/";
  const file = open(p([{ text: "Veja o " }, { text: "cardápio ", link }, { text: "novo", link, bold: true }]));
  const words = file.words(0);
  expect(linkRange(words, { start: 2, end: 2 })).toEqual({ start: 0, end: 4 });
  expect(linkRange(words, { start: 1, end: 3 })).toEqual({ start: 1, end: 3 });
  expect(linkHere(words, { start: 10, end: 10 })).toEqual({ start: 7, end: 20 });
  expect(linkHere(words, { start: 8, end: 12 })).toEqual({ start: 8, end: 12 });
  expect(linkHere(words, { start: 5, end: 12 })).toBeNull();
});

test("the empty paragraph a touch makes at the end is taken back unwritten, and Undo never stops at it", () => {
  const file = open(p("sopa"));
  const made = openEnd(file.doc);
  expect(made?.made).toBe(true);
  expect(file.at(made?.place ?? null)).toEqual([1, 0, 0]);
  // Touched again, it is the same one.
  expect(openEnd(file.doc)).toEqual({ place: made?.place as Place, made: false });
  takeBack(file.doc, made?.place.id ?? "");
  expect(file.says()).toEqual(["sopa"]);
  file.undo.undo();
  expect(file.says()).toEqual(["sopa"]);
  // Written in, it stays, and so does the only one there is.
  const kept = openEnd(file.doc)?.place.id ?? "";
  file.types(1, "fim");
  takeBack(file.doc, kept);
  expect(file.says()).toEqual(["sopa", "fim"]);
  const empty = open(p(""));
  const [only] = [empty.id(0)];
  takeBack(empty.doc, only);
  expect(empty.id(0)).toBe(only);
});
