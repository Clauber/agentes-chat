import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { given, styleOf } from "./native";
import { show } from "./render";

const { Segmented } = await import("../src/ui/Segmented");

const NARROW = 340;
const WIDE = 800;
let track = NARROW;
/** A label's own letters and line, as it asks for them before the phone's scale. */
const letters = (el: Element): number => styleOf(el).fontSize;
const labels = () => [...document.querySelectorAll('[role="button"] span')];
let scale = 1;
/** How wide a label's words are in one line: a letter is about 0.55 of its size. */
const wide = (el: Element) => (el.textContent ?? "").length * letters(el) * scale * 0.55;
/** Its part of the track: an even one, or its own words' as long as all of them fit beside each other. */
function room(el: Element) {
  const all = labels();
  const sides = 16 * all.length + 6;
  if (styleOf(el.parentElement?.parentElement as Element).flex === 1) return (track - sides) / all.length;
  const asked = all.reduce((sum, one) => sum + wide(one), 0);
  return asked <= track - sides ? wide(el) : (wide(el) / asked) * (track - sides);
}
const lines = (el: Element) => Math.ceil(wide(el) / room(el) - 0.001);

// The tests' page lays nothing out: a label answers how tall its words would stand in its part of the track.
const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return labels().includes(this) ? lines(this) * styleOf(this).lineHeight * scale : 0;
  },
});
afterAll(() => void (own && Object.defineProperty(HTMLElement.prototype, "offsetHeight", own)));

const seen = () => labels().map((el) => ({ lines: lines(el), letters: letters(el) }));

async function views(names: string[], fontScale: number) {
  scale = Math.min(fontScale, 1.3);
  track = NARROW;
  const items = names.map((label) => ({ key: label, label }));
  await show(<Segmented wide items={items} value={names[0] ?? ""} onChange={() => {}} />, { fontScale });
  return seen();
}

/** Its box takes another width, with nothing else drawing it again. */
async function turned(width: number) {
  track = width;
  const list = document.querySelector('[role="tablist"]') as Element;
  await act(async () => given.get(list)?.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } } }));
  return seen();
}

test("a segment's word is never broken in two, however large the phone's letters are", async () => {
  const names = ["Consumo", "Contas", "Agentes", "Pessoas"];
  const asked = await views(names, 1);
  expect(asked.every((one) => one.lines === 1)).toBe(true);

  const large = await views(names, 2);
  expect(large.map((one) => one.lines)).toEqual([1, 1, 1, 1]);
  // Smaller all alike, so they still read as one choice.
  expect(new Set(large.map((one) => one.letters)).size).toBe(1);
});

test("labels of several words wrap between them, in letters as large as the rest of the page's", async () => {
  const [asked] = await views(["List", "Board"], 1);
  const long = await views(["Everything the team made", "Only what I follow myself"], 2);
  expect(long.map((one) => one.lines)).toEqual([2, 2]);
  expect(long.map((one) => one.letters)).toEqual([asked?.letters ?? 0, asked?.letters ?? 0]);
});

test("the words are read again each time the track's width changes, narrower as well as wider", async () => {
  const names = ["Consumo", "Contas", "Agentes", "Pessoas"];
  const [asked] = await views(names, 1);
  const narrow = await views(names, 2);
  expect(await turned(NARROW)).toEqual(narrow);

  const roomy = names.map(() => ({ lines: 1, letters: asked?.letters ?? 0 }));
  expect(await turned(WIDE)).toEqual(roomy);
  expect(await turned(NARROW)).toEqual(narrow);
  expect(await turned(WIDE)).toEqual(roomy);
});
