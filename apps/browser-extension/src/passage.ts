import type { Look } from "./dom";
import { frame, type Point } from "./drag";
import { press } from "./events";

/** A passage of the page's own text, marked as a hand marks it: for all that works on marked words. */

type Word = { node: Text; el: HTMLElement; from: number; to: number; word: string; said: string };
export type Passage = { first: Word; last: Word; count: number };

/** What a press here would do more than begin to mark, or shows no words. What is written in is text like any other. */
const NOT_TEXT = [
  "a[href],button,label,summary,input,textarea,select,script,style,noscript,template,svg",
  ..."button,link,tab,option,menuitem".split(",").map((role) => `[role="${role}"]`),
].join(",");
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
/** Whoever writes words down from a page changes its spaces, its marks and its capitals. */
const plain = (word: string) => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

function* wordsOf(page: Look): Generator<Word> {
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    const el = node.parentElement;
    if (!el || !node.data.trim() || el.closest(NOT_TEXT) || !page.visible(el)) continue;
    for (const { 0: word, index } of node.data.matchAll(WORD))
      yield { node, el, from: index, to: index + word.length, word, said: plain(word) };
  }
}

/**
 * Every place that begins with the first words, up to where the last ones end next. Of several, those that begin just as
 * they are written, capitals and all: “Never …” begins a sentence, and “They never …” has the same words in it.
 */
export function passages(page: Look, from: string, to: string): Passage[] {
  const written = from.match(WORD) ?? [];
  const [first, last] = [written.map(plain), (to.match(WORD) ?? []).map(plain)];
  if (!first.length || !last.length) return [];
  const all = [...wordsOf(page)];
  const says = (words: string[], at: number) => words.every((word, i) => all[at + i]?.said === word);
  const those = all.flatMap((word, at) => {
    if (!says(first, at)) return [];
    for (let end = at + Math.max(first.length, last.length); end <= all.length; end++) {
      const it = all[end - 1];
      if (it && says(last, end - last.length)) return [{ at, first: word, last: it, count: end - at }];
    }
    return [];
  });
  const just = those.filter(({ at }) => written.every((word, i) => all[at + i]?.word === word));
  return just.length ? just : those;
}

/** The middle of the letter a passage begins or ends with. */
function pointAt({ node }: Word, letter: number): Point {
  const range = document.createRange();
  range.setStart(node, letter);
  range.setEnd(node, letter + 1);
  const { left, right, top, bottom } = range.getBoundingClientRect();
  return [(left + right) / 2, (top + bottom) / 2];
}
export const startOf = ({ first }: Passage) => pointAt(first, first.from);
const endOf = ({ last }: Passage) => pointAt(last, last.to - 1);

/** What gets the focus with a press there. */
const HOLDS = '[contenteditable]:not([contenteditable="false"]),[tabindex]';
/**
 * Pressed on its first word and, with Shift held, on its last. A page that marks words by itself hears just that, and
 * where the browser does, they are marked in between. `again`: finds it on the page as the first press left that.
 * `goes`: hears where the hand is. False: it isn't there any more.
 */
export async function mark(passage: Passage, again: () => Passage | undefined, goes: (at: Point) => void) {
  const on = ({ el }: Word, at: Point, more?: MouseEventInit) =>
    press(el.closest<HTMLElement>(HOLDS) ?? el, 1, at, el, more);
  const free = on(passage.first, startOf(passage));
  await frame();
  const now = [passage.first, passage.last].every(({ node }) => node.isConnected) ? passage : again();
  if (!now) return false;
  const { first, last } = now;
  last.el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  if (free && getComputedStyle(first.el).userSelect !== "none")
    getSelection()?.setBaseAndExtent(first.node, first.from, last.node, last.to);
  goes(endOf(now));
  on(last, endOf(now), { shiftKey: true });
  await frame();
  return true;
}
