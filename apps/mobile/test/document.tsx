/**
 * A document on the phone (ADR 0200, ADR 0339), drawn on a live server with the other people and agents in it, for the
 * tests that write in it. A file that imports it follows `render.tsx`'s rules.
 */
import { expect, test } from "bun:test";
import type { PeerState } from "@agenteschat/live";
import {
  type DocBlock,
  type DocRun,
  deleteBlocks,
  documentToMarkdown,
  readDocument,
  replaceBlocks,
  writeDocument,
} from "@agenteschat/live/document";
import type * as Y from "yjs";
import { act, fireEvent } from "../../../packages/ui/node_modules/@testing-library/react";
import { caughtUp, hand, openLive } from "./live";
import { ended, gesturesOf, given, isOn, pans, phone, places, styleOf } from "./native";
import { controls, field, on, press, words } from "./render";

const { DocumentScreen } = await import("../src/features/live-files/document/DocumentScreen");
const { wordsOf } = await import("../src/features/live-files/document/edits");
const { applyDiff } = await import("../src/features/live-files/document/text");

export const p = (id: string, ...runs: (string | DocRun)[]): DocBlock => ({
  type: "paragraph",
  id,
  runs: runs.map((run) => (typeof run === "string" ? { text: run } : run)),
});
export const open = (blocks: DocBlock[], options: Parameters<typeof openLive>[2] = {}) =>
  openLive("document", (id) => <DocumentScreen id={id} />, {
    init: (doc) => void writeDocument(doc, blocks, null),
    ...options,
  });
type Page = Awaited<ReturnType<typeof open>>;
/** The document as the server holds it. */
export const saved = (page: Page) => documentToMarkdown(readDocument(page.doc())).trim();
/** Someone else changes the words of a block: these letters go in after so many of its own. */
export const writes = (page: Page, id: string, at: number, insert: string, remove = 0) =>
  page.server.edit(page.id, (doc: Y.Doc) => {
    const element = wordsOf(doc, id);
    if (element) applyDiff(element, { at, insert, remove }, {});
  });
/** What the phone says of where I am, as the others in the file hear it. */
export const me = (page: Page) =>
  [...page.server.file(page.id).peers.values()]
    .map(({ state }) => state as PeerState | null)
    .find((state) => state?.user.id === "u-walter");
export const JOAO = { kind: "person", id: "u-joao" } as const;
/** The system draws a block's words on these lines, 26 tall and 10 wide a letter, from the row's top down, and says so. */
export async function drawnOn(row: HTMLElement, ...lines: string[]) {
  const nativeEvent = {
    lines: lines.map((text, i) => ({ text, x: 0, y: i * 26, width: text.length * 10, height: 26 })),
  };
  await act(async () => {
    for (const el of row.querySelectorAll("*")) given.get(el)?.onTextLayout?.({ nativeEvent });
  });
}

// ── A finger that chooses ─────────────────────────────────────────────────────────────────────────────────────────

const LINE = 26;
const LETTER = 10;
/** A picture's, a table's or a line's height, whose size a test doesn't mind. */
const OTHER = 100;
/** Where the blocks start in the window: under the page's head. */
const HEAD = 200;
interface Place {
  x: number;
  y: number;
}
interface Laid {
  row: Element;
  lines: { text: string; y: number }[];
  middle: number;
}

/** The words as a system breaks them on lines of so many letters, each with the space it ends in. */
function broken(text: string, letters: number): string[] {
  const lines = [""];
  for (const word of text.match(/\S+\s*/g) ?? []) {
    if (`${lines.at(-1)}${word}`.trimEnd().length > letters) lines.push(word);
    else lines[lines.length - 1] += word;
  }
  return lines[0] ? lines : [" "];
}
const isRow = (el: Element) =>
  given.get(el)?.accessibilityActions?.some(({ name }: { name: string }) => name === "select");
/** The one written in, whose field says its words: the page asks where it stands. */
const isWritten = (el: Element) =>
  Boolean(el.querySelector("textarea") && given.get(el)?.onLayout && el.parentElement?.closest("[data-gesture]"));

/**
 * The system lays the blocks out one under another and says where their words' lines fell: 26 tall, 10 wide a letter, so
 * many of them to a line. Again each time something of it changed.
 */
export async function laidOut(letters = 30): Promise<Laid[]> {
  const written = [...document.querySelectorAll("div")].filter(isWritten).at(-1);
  const rows = [...document.querySelectorAll("div")].filter((el) => isRow(el) || el === written);
  const all: Laid[] = [];
  await act(async () => {
    let y = 24;
    for (const row of rows) {
      const room = Number(styleOf(row).paddingTop ?? 0);
      const said = [...row.querySelectorAll("*")].find((el) => given.get(el)?.onTextLayout);
      const field = row.querySelector("textarea");
      const lines = said || field ? broken(field?.value ?? said?.textContent ?? "", letters) : [];
      const [start, top, height] = [y, y + room, lines.length * LINE || OTHER];
      places.set(row, () => [start, room + height]);
      for (const part of [row.firstElementChild, said?.parentElement]) if (part) places.set(part, () => [top, height]);
      all.push({ row, lines: lines.map((text, i) => ({ text, y: top + i * LINE })), middle: top + height / 2 });
      const drawn = lines.map((text, i) => {
        const width = text.trimEnd().length * LETTER;
        return { text, x: 0, y: i * LINE, width, height: LINE };
      });
      given.get(said as Element)?.onTextLayout({ nativeEvent: { lines: drawn } });
      if (row === written) given.get(row)?.onLayout({});
      y = top + height;
    }
  });
  return all;
}

/** The middle of these words where they were laid out, or of the block that has this name. */
function placeOf(all: Laid[], what: string): Place {
  for (const { lines } of all)
    for (const { text, y } of lines) {
      const at = text.indexOf(what);
      if (at >= 0) return { x: (at + what.length / 2) * LETTER, y: y + LINE / 2 };
    }
  const row = on().getByLabelText(what, { exact: false }).closest("div");
  const block = all.find((one) => one.row === row || one.row.contains(row));
  if (!block) throw new Error(`nothing on the page is ${what}`);
  return { x: 5, y: block.middle };
}

const TAG = 9000;
const told = ({ x, y }: Place, from: Place = { x: 0, y: 0 }) => ({
  x: x - from.x,
  y: y - from.y,
  absoluteX: x,
  absoluteY: y + HEAD,
  handlerTag: TAG,
  numberOfPointers: 1,
  canceled: false,
});

/** A finger one of the page's gestures has, on its way over the words. Null: that gesture let it be. */
async function goesOn(pan: NonNullable<ReturnType<typeof pans.get>>[number], at: Place, letters: number) {
  ended.clear();
  await act(async () => pan.onBegin(told(at)));
  if (ended.has(TAG)) {
    await act(async () => pan.onFinalize(told(at)));
    return null;
  }
  await act(async () => pan.onActivate(told(at)));
  await caughtUp(20);
  let now = at;
  const goes = async (to: string | Place, from: Place = { x: 0, y: 0 }) => {
    const place = typeof to === "string" ? placeOf(await laidOut(letters), to) : to;
    now = { x: place.x + from.x, y: place.y + from.y };
    await act(async () => pan.onUpdate(told(now)));
    await caughtUp(20);
  };
  return {
    /** Goes to these words, or to a place of the page. */
    goes,
    lifts: async () => {
      await act(async () => {
        pan.onDeactivate?.(told(now));
        pan.onFinalize(told(now));
      });
      await caughtUp(40);
    },
  };
}

/** A finger rests on these words for as long as it takes to choose. Null: nothing of the page hears it. */
export async function rests(what: string | Place, letters = 30) {
  const all = await laidOut(letters);
  const [row] = all;
  const pan = row && gesturesOf(pans, row.row).find((one) => one.activateAfterLongPress && isOn(one));
  return pan ? goesOn(pan, typeof what === "string" ? placeOf(all, what) : what, letters) : null;
}

/** A finger takes the round handle at one end of what is chosen, which is this word's, and goes along the words. */
export async function takesEnd(side: "from" | "to", word: string, letters = 30) {
  const all = await laidOut(letters);
  await caughtUp(20);
  const [pan] = gesturesOf(pans, on().getByTestId(`choice-${side}`)).filter(isOn);
  const middle = placeOf(all, word);
  const end = { x: middle.x + ((side === "to" ? 1 : -1) * word.length * LETTER) / 2, y: middle.y };
  // Under the last line or over the first, as a finger has a handle: the end stays where the finger found it.
  const off = { x: side === "to" ? 6 : -6, y: side === "to" ? 22 : -22 };
  const finger = pan && (await goesOn(pan, { x: end.x + off.x, y: end.y + off.y }, letters));
  if (!finger) throw new Error("the handle has no finger");
  return { ...finger, goes: (to: string | Place) => finger.goes(to, off) };
}

const ground = (el: Element) => (styleOf(el) as { backgroundColor?: unknown }).backgroundColor;
/** What is lit as chosen, block after block: the letters of its words, or in brackets what isn't words, whole. */
export function lit(): string[] {
  return [...document.querySelectorAll("div")].filter(isRow).flatMap((row) => {
    const over = [...row.querySelectorAll("div")].some((el) => given.get(el)?.pointerEvents === "none" && ground(el));
    if (over) return [`[${row.getAttribute("aria-label") ?? row.textContent}]`];
    const letters = [...row.querySelectorAll("span")].filter((el) => el.children.length === 0 && ground(el));
    return letters.length > 0 ? [letters.map((el) => el.textContent).join("")] : [];
  });
}

/**
 * The caret and what is chosen stay the person's own, whatever changes in the words they are in. Each system's field
 * puts them somewhere else by itself (`MarkedInput`, native.tsx), so both run these.
 */
export function caretsStay() {
  test("the keyboard stays up from one block to another, however one gets there", async () => {
    const page = await open([p("a", "Buy flour"), p("b", "Buy eggs")]);
    await press("Buy flour");
    await hand.choose(9);
    await hand.return();
    await hand.type("Buy milk");
    expect(hand.shown).toBe("Buy milk|");
    await hand.choose(0);
    await hand.delete();
    expect(hand.shown).toBe("Buy flour|Buy milk");
    await press("Buy eggs");
    expect(phone).toMatchObject({ letGo: 0, unheard: 0, ahead: 0 });
    await caughtUp();
    expect(saved(page)).toBe("Buy flourBuy milk\n\nBuy eggs");
    // The block goes from under the words in one's hands: nobody comes for the keyboard, and writing is over.
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    page.server.edit(page.id, (doc: Y.Doc) => void deleteBlocks(doc, "b", undefined, null));
    await caughtUp(300);
    expect(document.activeElement).toBe(document.body);
  });

  test("Delete at a block's start joins it to the one before", async () => {
    const page = await open([p("a", "Buy "), p("b", "flour")]);
    await press("flour");
    await hand.choose(0);
    await hand.delete();
    expect(hand.shown).toBe("Buy |flour");
    await hand.delete();
    await caughtUp();
    expect(saved(page)).toBe("Buyflour");
  });

  test("a sign typed at the start of words makes a heading of them, and Return right after breaks them there", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await hand.choose(0);
    await hand.type("#");
    await hand.type(" ");
    expect(hand.shown).toBe("|Buy flour");
    expect(controls()).toContain("Text style, Heading 1");
    await hand.return();
    expect(hand.shown).toBe("|Buy flour");
    await caughtUp();
    expect(readDocument(page.doc())).toMatchObject([
      { type: "paragraph", runs: [] },
      { type: "heading", level: 1, runs: [{ text: "Buy flour" }] },
    ]);
  });

  test("what is chosen stays chosen as it turns bold, and the next letters are what the tools say", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await hand.choose(4, 9);
    await press("Bold");
    expect(hand.shown).toBe("Buy |flour|");
    await press("Italic");
    expect(hand.shown).toBe("Buy |flour|");
    await press("Italic");
    await hand.choose(9);
    await press("Bold");
    await hand.type(" now");
    await caughtUp();
    expect(readDocument(page.doc())).toMatchObject([
      { runs: [{ text: "Buy " }, { text: "flour", bold: true }, { text: " now" }] },
    ]);
  });

  test("Aa offers everything the words can be, and the list has a tool of its own", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await hand.choose(3);
    await press("Text style, Text");
    expect(controls().slice(-9)).toEqual([
      "Back",
      "Text",
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Bulleted list",
      "Numbered list",
      "Quote",
      "Code",
    ]);
    await press("Heading 2");
    expect(hand.shown).toBe("Buy| flour");
    await press("Bulleted list");
    await caughtUp();
    expect(saved(page)).toBe("- Buy flour");
    expect(hand.shown).toBe("Buy| flour");
  });

  test("a link goes on the word at the caret, and the keyboard comes back to the words", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await press("Add a link");
    const address = () => field("Add a link");
    expect(document.activeElement).toBe(address());
    expect(phone).toMatchObject({ unheard: 0, ahead: 0 });
    const say = async (text: string) => {
      await act(async () => void fireEvent.change(address(), { target: { value: text } }));
      await press("Add the link");
    };
    await say("not an address");
    expect(words()).toContain("That address can't be a link");
    expect(document.activeElement).toBe(address());
    await say("example.com");
    expect(hand.shown).toBe("Buy flour|");
    await caughtUp();
    expect(saved(page)).toBe("Buy [flour](https://example.com)");
    // Pressed on a link it takes it off.
    await press("Add a link");
    await caughtUp();
    expect(saved(page)).toBe("Buy flour");
    await press("Add a link");
    await press("Cancel");
    expect(hand.shown).toBe("Buy flour|");
    expect(saved(page)).toBe("Buy flour");
  });

  test("words the document has no room for leave the field as it was", async () => {
    const page = await open([p("a", "Buy flour"), { type: "code_block", id: "b", text: "x".repeat(999_990) }]);
    await press("Buy flour");
    await hand.choose(3);
    await hand.type("\none\ntwo\n");
    expect(hand.shown).toBe("Buy| flour");
    expect(phone.letGo).toBe(0);
    expect(words()).toContain("That change didn't go through");
    await caughtUp();
    expect(readDocument(page.doc())[0]).toMatchObject({ runs: [{ text: "Buy flour" }] });
  });

  test("someone writing in the same words leaves my caret where it was among them", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    writes(page, "a", 9, " today");
    await caughtUp();
    expect(hand.shown).toBe("Buy flour| today");
    await hand.choose(3);
    writes(page, "a", 0, "Please ");
    await caughtUp();
    expect(hand.shown).toBe("Please Buy| flour today");
    await hand.choose(11, 16);
    writes(page, "a", 0, "Ana, ");
    await caughtUp();
    expect(hand.shown).toBe("Ana, Please Buy |flour| today");
    // On both sides at once, right where the choice begins and ends.
    writes(page, "a", 21, " mix");
    writes(page, "a", 16, "rye ");
    await caughtUp();
    expect(hand.shown).toBe("Ana, Please Buy rye |flour| mix today");
  });

  test("a tap in words someone has just written in is where the caret stays, and letters follow each other there", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await hand.choose(6);
    writes(page, "a", 9, " today");
    // On screen, and nothing else drawn since.
    await caughtUp(30);
    await hand.choose(3);
    expect(hand.shown).toBe("Buy| flour today");
    for (const letter of " rye") await hand.type(letter);
    expect(hand.shown).toBe("Buy rye| flour today");
    await caughtUp();
    expect(saved(page)).toBe("Buy rye flour today");
  });

  test("an agent that writes my words over leaves my caret by the word it was at", async () => {
    const page = await open([p("a", "Buy flour and eggs")]);
    await press("Buy flour and eggs");
    await hand.choose(9);
    const over = p("a", "On Friday, Buy flour and fresh eggs");
    page.server.edit(page.id, (doc: Y.Doc) => void replaceBlocks(doc, "a", undefined, [over], null));
    await caughtUp();
    expect(hand.shown).toBe("On Friday, Buy flour| and fresh eggs");
  });

  test("a letter typed as someone else's come in loses neither", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    writes(page, "a", 0, "Please ");
    // In the document already, and not on screen yet.
    await page.server.settle();
    expect(hand.shown).toBe("Buy flour|");
    await hand.type("!");
    await caughtUp();
    expect(saved(page)).toBe("Please Buy flour!");
    expect(hand.shown).toBe("Please Buy flour!|");
  });
}
