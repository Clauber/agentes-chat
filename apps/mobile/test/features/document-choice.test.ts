import { describe, expect, test } from "bun:test";
import type { DocBlock, DocParagraph, DocRun } from "@agenteschat/live/document";
import {
  allOf,
  anchorOf,
  askChoice,
  type Choice,
  choiceText,
  formOfChoice,
  joined,
  partsOf,
  type Spot,
  wholeOf,
} from "../../src/features/live-files/document/choice";
import { listNumbers } from "../../src/features/live-files/document/logic";
import { type DrawnLine, wordAt } from "../../src/features/live-files/document/page";

const p = (id: string, text = "", over: Partial<DocParagraph> = {}): DocBlock => ({
  type: "paragraph",
  id,
  runs: text ? [{ text }] : ([] as DocRun[]),
  ...over,
});
const image = (id: string): DocBlock => ({ type: "image", id, asset: "a" }) as DocBlock;
const code = (id: string, text: string): DocBlock => ({ type: "code_block", id, text });
const at = (block: string, letters: number): Spot => ({ block, at: letters });
const go = (from: Spot, to: Spot): Choice => ({ from, to });
/** What is chosen of each block: its words, or its kind when it has none to choose by. All of it ends in a dot. */
const said = (blocks: DocBlock[], choice: Choice | null) =>
  partsOf(blocks, choice).map(({ block, start, end, whole }) => {
    const words = "runs" in block ? block.runs.map((run) => run.text).join("") : null;
    return `${words === null ? block.type : words.slice(start, end)}${whole ? "." : ""}`;
  });

const PAGE = [
  p("a", "Buy flour"),
  p("b", "Call Ana"),
  image("c"),
  p("d"),
  code("e", "let a\nlet b"),
  p("f", "Pay rent"),
];

describe("what is chosen across blocks", () => {
  test("goes from a word of one to a word of another, over all there is between them", () => {
    expect(said(PAGE, go(at("a", 4), at("f", 3)))).toEqual(["flour", "Call Ana.", "image.", ".", "code_block.", "Pay"]);
    expect(said(PAGE, go(at("a", 0), at("a", 9)))).toEqual(["Buy flour."]);
    expect(said(PAGE, allOf(PAGE))).toHaveLength(6);
  });

  test("code and a picture are taken whole, a picture that words became too", () => {
    expect(said(PAGE, go(at("b", 5), at("c", 0)))).toEqual(["Ana", "image."]);
    expect(said(PAGE, go(at("e", 0), at("e", 1)))).toEqual(["code_block."]);
    expect(said([image("a")], go(at("a", 5), at("a", 9)))).toEqual(["image."]);
  });

  test("is nothing where its ends met or their blocks are gone, and an empty paragraph can be all of it", () => {
    expect(said(PAGE, go(at("a", 4), at("a", 4)))).toEqual([]);
    expect(said(PAGE, go(at("a", 9), at("b", 0)))).toEqual([]);
    expect(said([p("a", "Buy flour")], go(at("z", 0), at("a", 3)))).toEqual([]);
    expect(said(PAGE, go(at("a", 0), at("z", 3)))).toEqual([]);
    expect(said(PAGE, wholeOf(PAGE[3]))).toEqual(["."]);
  });

  test("a finger that slides over blocks takes each one whole, down or up the page", () => {
    const [a, , c] = PAGE.map((block) => wholeOf(block) as Choice);
    if (!a || !c) throw new Error("no blocks");
    expect(joined(PAGE, a, c)).toEqual(go(at("a", 0), at("c", 1)));
    expect(joined(PAGE, c, a)).toEqual(go(at("a", 0), at("c", 1)));
  });

  test("an end that is moved keeps the word at the other one, and goes past it to its other side", () => {
    const blocks = [p("a", "Buy flour and rye"), p("b", "Call Ana")];
    const choice = go(at("a", 4), at("b", 4));
    const word = (from: number, to: number, block = "a") => go(at(block, from), at(block, to));
    const last = anchorOf(blocks, choice, "to");
    if (!last) throw new Error("no anchor");
    expect(said(blocks, last)).toEqual(["flour"]);
    expect(said(blocks, joined(blocks, last, word(10, 13)))).toEqual(["flour and"]);
    expect(said(blocks, joined(blocks, last, word(4, 9)))).toEqual(["flour"]);
    expect(said(blocks, joined(blocks, last, word(0, 3)))).toEqual(["Buy flour"]);
    const first = anchorOf(blocks, choice, "from");
    if (!first) throw new Error("no anchor");
    expect(said(blocks, first)).toEqual(["Call"]);
    expect(said(blocks, joined(blocks, first, word(5, 8, "b")))).toEqual(["Call Ana."]);
    // Of what is taken whole, all of it stays.
    expect(anchorOf(PAGE, go(at("a", 4), at("c", 1)), "from")).toEqual(go(at("c", 0), at("c", 1)));
  });
});

describe("what it says", () => {
  const copied = (blocks: DocBlock[], choice = allOf(blocks)) =>
    choiceText(partsOf(blocks, choice), listNumbers(blocks));

  test("copied, blocks stand apart and a list's items one under another with their marks", () => {
    const list = [
      p("a", "To buy", { runs: [{ text: "To buy", bold: true }] }),
      p("b", "Flour", { list: "ordered" }),
      p("c", "Rye", { list: "bullet", level: 1 }),
      p("d", "Eggs", { list: "ordered" }),
      image("e"),
      p("f"),
      p("g", "Call Ana"),
    ];
    expect(copied(list)).toBe("To buy\n\n1. Flour\n  - Rye\n2. Eggs\n\nCall Ana");
    // An item begun in its middle has no mark, and neither has one alone.
    expect(copied(list, go(at("b", 3), at("d", 4)))).toBe("ur\n  - Rye\n2. Eggs");
    expect(copied(list, wholeOf(list[1]))).toBe("Flour");
  });

  test("asked about, it names its first and last blocks and quotes its words", () => {
    expect(askChoice(partsOf(PAGE, go(at("a", 4), at("f", 3))))).toEqual({
      label: "“flour Call Ana let a let b Pay”",
      text: "flour Call Ana let a let b Pay",
      block: "a",
      toBlock: "f",
    } as never);
    expect(askChoice(partsOf(PAGE, wholeOf(PAGE[1])))).toEqual({
      label: "“Call Ana”",
      text: "Call Ana",
      block: "b",
    });
    expect(askChoice([])).toBeNull();
  });

  test("it has a style when all its words have the same", () => {
    const h = (id: string): DocBlock => ({ type: "heading", id, level: 2, runs: [{ text: "Menu" }] });
    const forms = (...blocks: DocBlock[]) => formOfChoice(partsOf(blocks, allOf(blocks)));
    expect(forms(h("a"), image("b"), h("c"))).toBe("h2");
    expect(forms(h("a"), p("b", "Flour"))).toBeNull();
    expect(forms(image("a"))).toBeNull();
  });
});

describe("the word under a finger that chooses", () => {
  /** Lines 20 tall and 10 wide a letter. */
  const drawn = (...lines: string[]): DrawnLine[] =>
    lines.map((text, i) => ({ text, x: 0, y: i * 20, width: text.trimEnd().length * 10, height: 20 }));
  const taken = (words: string, lines: DrawnLine[], x: number, y: number) => {
    const { start, end } = wordAt(words, lines, x, y);
    return words.slice(start, end);
  };

  test("is the one it is on or the nearest of its line, with the signs that touch it", () => {
    const words = "nnnn, nnn (on) nn\n\nnnn";
    const lines = drawn("nnnn, nnn ", "(on) nn\n", "\n", "nnn");
    expect(taken(words, lines, 12, 5)).toBe("nnnn,");
    expect(taken(words, lines, 400, 5)).toBe("nnn");
    expect(taken(words, lines, -30, 25)).toBe("(on)");
    expect(taken(words, lines, 400, 900)).toBe("nnn");
    // On an empty line there is none, and the choice goes up to there.
    expect(wordAt(words, lines, 40, 45)).toEqual({ start: 18, end: 18 });
    expect(taken(words, [], 0, 0)).toBe(words);
  });

  test("is a letter where words have no space between them", () => {
    expect(taken("日本語です", drawn("日本語です"), 25, 5)).toBe("語");
  });
});
