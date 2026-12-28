import { describe, expect, test } from "bun:test";
import type { PeerState } from "@agenteschat/live/awareness";
import {
  type DocBlock,
  type DocRun,
  deleteBlocks,
  documentToMarkdown,
  readDocument,
  replaceBlocks,
  writeDocument,
} from "@agenteschat/live/document";
import * as Y from "yjs";
import { blockReader, placeNow } from "../../src/features/live-files/document/blocks";
import { choiceText } from "../../src/features/live-files/document/choice";
import { createChoosing } from "../../src/features/live-files/document/choosing";
import { wordsOf } from "../../src/features/live-files/document/edits";
import { applyDiff } from "../../src/features/live-files/document/text";

const p = (id: string, ...runs: (string | DocRun)[]): DocBlock => ({
  type: "paragraph",
  id,
  runs: runs.map((run) => (typeof run === "string" ? { text: run } : run)),
});
const code = (id: string, text: string): DocBlock => ({ type: "code_block", id, text });
const LINE: DocBlock = { type: "horizontal_rule", id: "l" };
const ABC = [p("a", "Buy flour now."), p("b", "Call Ana"), p("c", "Pay the rent")];

/** A document with something to choose in it. */
function on(blocks: DocBlock[]) {
  const doc = new Y.Doc();
  writeDocument(doc, blocks, null);
  const { read } = blockReader(doc);
  let told: Partial<PeerState> = {};
  const troubles: string[] = [];
  const choosing = createChoosing({
    room: {
      doc,
      destroyed: false,
      setLocal: (next) => {
        told = { ...told, ...next };
      },
    },
    read,
    trouble: (what) => void troubles.push(what),
  });
  return {
    doc,
    choosing,
    troubles,
    told: () => told,
    /** What is chosen, a line for each block. */
    get says() {
      return choosing.parts().map((part) => choiceText([part], new Map()));
    },
    get saved() {
      return documentToMarkdown(readDocument(doc)).trim();
    },
    /** From a letter of one block to a letter of another, as a finger does by the ends. */
    from(block: string, start: number, to = block, end = 1000) {
      choosing.pick(block, start, to === block ? end : 1000);
      if (to === block) return;
      choosing.grab("to");
      choosing.stretch({ from: { block: to, at: end }, to: { block: to, at: end } });
    },
    theirs(id: string, at: number, insert: string, remove = 0) {
      const words = wordsOf(doc, id);
      if (words) doc.transact(() => applyDiff(words, { at, insert, remove }, {}), null);
    },
  };
}

describe("choosing across blocks", () => {
  test("a held block is chosen whole, the finger that slides takes the others, and back lets go of them", () => {
    const page = on(ABC);
    page.choosing.hold("b");
    expect(page.says).toEqual(["Call Ana"]);
    expect(page.choosing.state().phase).toBe("finger");
    expect(page.choosing.over("b")).toBe(false);
    expect(page.choosing.over("c")).toBe(true);
    expect(page.says).toEqual(["Call Ana", "Pay the rent"]);
    expect(page.choosing.over("a")).toBe(true);
    expect(page.says).toEqual(["Buy flour now.", "Call Ana"]);
    page.choosing.lifts();
    expect(page.choosing.state().phase).toBe("hand");
    page.choosing.lets();
    expect(page.choosing.parts()).toEqual([]);
  });

  test("an end goes from word to word, past the other one too", () => {
    const page = on(ABC);
    page.choosing.pick("b", 5, 8);
    expect(page.says).toEqual(["Ana"]);
    page.choosing.grab("to");
    page.choosing.stretch({ from: { block: "c", at: 4 }, to: { block: "c", at: 7 } });
    expect(page.says).toEqual(["Ana", "Pay the"]);
    page.choosing.stretch({ from: { block: "a", at: 4 }, to: { block: "a", at: 9 } });
    expect(page.says).toEqual(["flour now.", "Call Ana"]);
    page.choosing.pick("b", 0, 0);
    expect(page.says).toEqual(["Call Ana"]);
    page.choosing.all();
    expect(page.says).toHaveLength(3);
  });

  test("what others write moves it along, and what they write over leaves it by the same words", () => {
    const page = on(ABC);
    page.from("a", 4, "c", 7);
    expect(page.says).toEqual(["flour now.", "Call Ana", "Pay the"]);
    // The same word before it: it is still the second one.
    page.theirs("a", 4, "flour ");
    expect(page.choosing.parts()[0]?.start).toBe(10);
    page.theirs("a", 0, "Please ");
    page.theirs("c", 7, " whole");
    expect(page.says).toEqual(["flour now.", "Call Ana", "Pay the"]);
    replaceBlocks(page.doc, "c", undefined, [p("c", "On Friday, Pay the rent")], null);
    expect(page.says).toEqual(["flour now.", "Call Ana", "On Friday, Pay the"]);
    // The block at one end goes: it ends with the last one there is of those it had.
    deleteBlocks(page.doc, "c", undefined, null);
    expect(page.says).toEqual(["flour now.", "Call Ana"]);
    deleteBlocks(page.doc, "a", "b", null);
    expect(page.says).toEqual([]);
  });

  test("a block chosen whole stays whole when someone writes it anew", () => {
    const page = on(ABC);
    page.choosing.hold("b");
    replaceBlocks(page.doc, "b", undefined, [{ type: "heading", level: 2, runs: [{ text: "Today" }] }], null);
    expect(page.says).toEqual(["Today"]);
  });

  test("the others see from where to where, and nothing once it is let go of", () => {
    const page = on([...ABC, LINE]);
    page.from("a", 4, "c", 7);
    const ends = () => page.told().cursorPm as { anchor: unknown; head: unknown };
    expect(placeNow(page.doc, ends().anchor)).toEqual({ block: "a", at: 4 });
    expect(placeNow(page.doc, ends().head)).toEqual({ block: "c", at: 7 });
    expect(page.told().sel).toEqual({ document: ["a", "b", "c"] });
    page.choosing.lets();
    expect(page.told()).toMatchObject({ mode: "viewing", sel: undefined, cursorPm: undefined });
    // With nothing chosen there is nothing to let go of, nor to draw again.
    let heard = 0;
    page.choosing.subscribe(() => heard++);
    page.choosing.lets();
    expect(heard).toBe(0);
  });
});

describe("what is done with it", () => {
  test("bold goes on all the words chosen, and off them when they all have it", () => {
    const page = on([p("a", "Buy ", { text: "flour", bold: true }), LINE, p("b", "Call Ana")]);
    page.from("a", 4, "b", 4);
    page.choosing.toggle("bold");
    expect(page.saved).toBe("Buy **flour**\n\n---\n\n**Call** Ana");
    page.choosing.toggle("bold");
    expect(page.saved).toBe("Buy flour\n\n---\n\nCall Ana");
    // A space between two bold words is no word that lacks it.
    const spaced = on([p("a", { text: "Buy", bold: true }, " ", { text: "flour", bold: true })]);
    spaced.choosing.all();
    spaced.choosing.toggle("bold");
    expect(spaced.saved).toBe("Buy flour");
  });

  test("a style goes on every block with words, and they stay chosen as they were", () => {
    const page = on([...ABC, LINE, code("d", "let a\nlet b")]);
    page.from("a", 4, "d");
    page.choosing.styles(true);
    page.choosing.restyle("bullets");
    expect(page.saved).toBe("- Buy flour now.\n- Call Ana\n- Pay the rent\n\n---\n\n- let a\\\n  let b");
    expect(page.choosing.state().over).toBe("tools");
    expect(page.says).toEqual(["flour now.", "Call Ana", "Pay the rent", "", "let a\nlet b"]);
    page.choosing.restyle("h2");
    expect(page.says[0]).toBe("flour now.");
  });

  test("what goes takes its blocks along, and what is left of the first and the last is one", () => {
    const cases: [string, number, string, number, string][] = [
      // Whole blocks, and all there is.
      ["a", 0, "b", 8, "Pay the rent"],
      ["a", 0, "c", 12, ""],
      // From a word on, and up to one: neither leaves a space at the end where it stops.
      ["a", 4, "b", 8, "Buy\n\nPay the rent"],
      ["b", 0, "c", 7, "Buy flour now.\n\nrent"],
      ["a", 0, "c", 7, "rent"],
      ["a", 4, "c", 7, "Buy rent"],
      // In one block, what is around it closes up.
      ["a", 4, "a", 9, "Buy now.\n\nCall Ana\n\nPay the rent"],
      ["a", 10, "a", 13, "Buy flour.\n\nCall Ana\n\nPay the rent"],
      ["a", 4, "a", 10, "Buy now.\n\nCall Ana\n\nPay the rent"],
      ["a", 3, "a", 9, "Buy now.\n\nCall Ana\n\nPay the rent"],
      ["a", 0, "a", 3, "flour now.\n\nCall Ana\n\nPay the rent"],
    ];
    for (const [from, start, to, end, left] of cases) {
      const page = on(ABC);
      page.from(from, start, to, end);
      expect(page.choosing.takeOut()).toBe(true);
      expect(page.saved).toBe(left);
      expect(page.choosing.state().held).toBeNull();
    }
  });

  test("the rest of the last block joins the first with its marks, whatever stood between them", () => {
    const page = on([
      { type: "heading", id: "a", level: 1, runs: [{ text: "Menu for Friday" }] },
      LINE,
      code("b", "let a"),
      p("c", "Bread and ", { text: "butter", italic: true }),
    ]);
    page.from("a", 9, "c", 9);
    page.choosing.takeOut();
    expect(page.saved).toBe("# Menu for *butter*");
  });
});
