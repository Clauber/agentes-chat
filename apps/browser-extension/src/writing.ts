import { editor, fill, focusOn, loose, takes, typed } from "./dom";
import { frame, type Point, pointOn } from "./drag";

/** Words put in a text that others write in too: at its end, or in place of some of it. The rest stays as it is. */

/** All that a field or an editor holds, as it is written: its lines, and no space that isn't there. */
export const textOf = (el: HTMLElement) => (typed(el) ? el.value : editor(el) ? el.innerText : "");
/** A text of its own, and no line of a form. */
export const isText = (el: HTMLElement) => editor(el) || el instanceof HTMLTextAreaElement;

type Letters = { text: string; nodes: { node: Text; from: number }[] };
/** The letters of an editor with where each one is, line by line. */
function lettersOf(el: HTMLElement): Letters {
  const nodes: Letters["nodes"] = [];
  const inline = new Map<Element, boolean>();
  const blockOf = (node: Node) => {
    let up = node.parentElement;
    while (up && up !== el) {
      const is = inline.get(up) ?? getComputedStyle(up).display.startsWith("inline");
      inline.set(up, is);
      if (!is) break;
      up = up.parentElement;
    }
    return up;
  };
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = "";
  let line: Element | null | undefined;
  while (walker.nextNode()) {
    const { currentNode: node } = walker;
    if (node instanceof HTMLBRElement) text += "\n";
    if (!(node instanceof Text)) continue;
    const at = blockOf(node);
    if (line && at !== line) text += "\n";
    line = at;
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  return { text, nodes };
}

/** Who writes words down from a page changes its spaces and the kind of its marks. */
const ALIKE = ['["“”„«»]', "['‘’]", "[-–—]"].map((marks) => ({ marks, is: new RegExp(marks) }));
const patternOf = (words: string, flags: string) => {
  const letter = (c: string) => ALIKE.find(({ is }) => is.test(c))?.marks ?? c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const word = (w: string) => Array.from(w, letter).join("");
  return new RegExp(words.trim().split(/\s+/).map(word).join("\\s+"), flags);
};

/** Some letters of the text in a field or an editor. `words`: what they said as they were found. */
export type Passage = { el: HTMLElement; from: number; words: string };
const textIn = (el: HTMLElement) => (typed(el) ? el.value : lettersOf(el).text);
/** Every place in these that holds the words, from the first of them up to where the last ones end next. */
export function placesOf(fields: HTMLElement[], first: string, last?: string): Passage[] {
  const texts = fields.map((el) => ({ el, text: textIn(el) }));
  // Capitals and all, before any other way.
  for (const flags of ["g", "gi"]) {
    const found = texts.flatMap(({ el, text }) =>
      [...text.matchAll(patternOf(first, flags))].flatMap(({ index: from, 0: words }) => {
        if (!last) return [{ el, from, words }];
        const ends = patternOf(last, flags);
        ends.lastIndex = from;
        for (let end = ends.exec(text); end; end = ends.exec(text)) {
          if (ends.lastIndex >= from + words.length) return [{ el, from, words: text.slice(from, ends.lastIndex) }];
          ends.lastIndex = end.index + 1;
        }
        return [];
      }),
    );
    if (found.length) return found;
  }
  return [];
}

/** So many lines before and after some words show what they are part of. */
const AROUND = 12;
/** The lines a place is in and those next to them, up to an empty one, as they are written. */
export function linesAround({ el, from, words }: Passage): string {
  const text = textIn(el);
  const lines = text.split("\n");
  const lineOf = (at: number) => text.slice(0, at).split("\n").length - 1;
  const reach = (start: number, by: 1 | -1) => {
    let at = start;
    while (Math.abs(at - start) < AROUND && lines[at + by]?.trim()) at += by;
    return at;
  };
  return lines.slice(reach(lineOf(from), -1), reach(lineOf(from + words.length), 1) + 1).join("\n");
}
/** Words that are alike in fewer letters than this only happen to be. */
const ALIKE_FOR = 8;
/** What one of these holds where words that it doesn't hold at least begin, as far as they go and a bit more. */
export function nearestTo(fields: HTMLElement[], words: string): string | undefined {
  const texts = fields.map(textIn);
  let near: string | undefined;
  let [holds, not] = [0, words.length];
  while (not - holds > 1) {
    const n = Math.floor((holds + not) / 2);
    const begins = patternOf(words.slice(0, n), "i");
    const [found] = texts.flatMap((text) => {
      const at = text.search(begins);
      return at < 0 ? [] : [text.slice(at, at + words.length + 40)];
    });
    if (found === undefined) not = n;
    else [holds, near] = [n, found];
  }
  return holds < ALIKE_FOR ? undefined : near;
}
/** Where the words begin now: an editor that draws only the lines in sight has others before them once it is scrolled. */
function beginsAt({ from, words }: Passage, text: string) {
  let near = -1;
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1))
    if (near < 0 || Math.abs(at - from) < Math.abs(near - from)) near = at;
  return near;
}

/** Where a letter of an editor is in the page. `ends`: what comes before it, and not what follows. */
function spotIn({ nodes }: Letters, at: number, ends = false): [Text, number] | undefined {
  const one = nodes.findLast(({ from }) => (ends ? from < at : from <= at)) ?? nodes[0];
  return one && [one.node, Math.min(one.node.data.length, at - one.from)];
}
/** Which letter comes next after a place of the page. */
function letterAt({ text, nodes }: Letters, node: Node, offset: number) {
  const own = nodes.find((one) => one.node === node);
  if (own) return own.from + offset;
  const place = document.createRange();
  place.setStart(node, offset);
  return nodes.find((one) => place.comparePoint(one.node, 0) >= 0)?.from ?? text.length;
}
/** Whether what is marked in an editor is just these of its letters, whatever space there is around them. */
function marked(el: HTMLElement, from: number, to: number) {
  const selection = getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  if (!range || !el.contains(range.commonAncestorContainer)) return false;
  const letters = lettersOf(el);
  const one = (a: number, b: number) => !letters.text.slice(Math.min(a, b), Math.max(a, b)).trim();
  return (
    one(from, letterAt(letters, range.startContainer, range.startOffset)) &&
    one(to, letterAt(letters, range.endContainer, range.endOffset))
  );
}
/** The place of the window where it begins. Of a plain field, where a cursor is best seen. */
export function placeOf({ el, from }: Pick<Passage, "el" | "from">): Point {
  const spot = editor(el) ? spotIn(lettersOf(el), from) : undefined;
  if (!spot) return pointOn(el);
  const range = document.createRange();
  range.setStart(...spot);
  range.setEnd(spot[0], Math.min(spot[0].data.length, spot[1] + 1));
  const { left, top, bottom } = range.getBoundingClientRect();
  return [left, (top + bottom) / 2];
}
/** The element that holds it, to be scrolled to. */
export const lineOf = ({ el, from }: Pick<Passage, "el" | "from">) =>
  (editor(el) && spotIn(lettersOf(el), from)?.[0].parentElement) || el;

/** Several lines, as an editor takes them at once. False: this one takes nothing that is pasted. */
function pasted(el: HTMLElement, text: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  const init = { clipboardData, bubbles: true, cancelable: true, composed: true };
  return !el.dispatchEvent(new ClipboardEvent("paste", init));
}
/** An editor has drawn by then what it took, and left a caret where that was put. */
const DRAWS = 12;
const REFUSED = "The editor didn't take this text.";
/** The end of a text, however much of it is drawn. */
const END = Number.POSITIVE_INFINITY;
type Marks = () => readonly [from: number, to: number] | undefined;
/** In place of the letters `marks` marks in an editor and names: `words`, as they are then to be. It keeps the page's own undo. */
async function put(el: HTMLElement, marks: Marks, words: () => string): Promise<string | undefined> {
  focusOn(el);
  for (let n = 1; ; n++) {
    const at = marks();
    if (!at) return REFUSED;
    // One that draws itself again puts its own caret back, unless it has heard of this one by then.
    document.dispatchEvent(new Event("selectionchange"));
    await frame();
    // What a page shows after its text can look like more of it.
    if (marked(el, ...at) || (n === DRAWS && at[0] === END)) break;
    if (n === DRAWS) return REFUSED;
  }
  const [was, text] = [el.innerText, words()];
  // One that draws only some of its lines takes several typed at once for a change to those next to them.
  if (!text.includes("\n") || !pasted(el, text)) document.execCommand(text ? "insertText" : "delete", false, text);
  // Of a long text it may draw only the end, where the caret is now.
  const end = loose(text).slice(-60);
  const took = () => el.innerText !== was && loose(el.innerText).includes(end);
  for (let n = 0; n < DRAWS && !took(); n++) await frame();
  return took() ? undefined : REFUSED;
}

/** Other words in place of these. Says what went wrong, if anything did. */
export async function rewrite(passage: Passage, text: string): Promise<string | undefined> {
  const { el, words } = passage;
  if (typed(el)) {
    const from = beginsAt(passage, el.value);
    return from < 0 ? REFUSED : fill(el, el.value.slice(0, from) + text + el.value.slice(from + words.length));
  }
  const marks: Marks = () => {
    const letters = lettersOf(el);
    const from = beginsAt(passage, letters.text);
    const to = from + words.length;
    const [start, end] = from < 0 ? [] : [spotIn(letters, from), spotIn(letters, to, true)];
    if (!start || !end) return;
    getSelection()?.setBaseAndExtent(...start, ...end);
    return [from, to];
  };
  return put(el, marks, () => text);
}

/** As a person goes to the end of a long text: an editor that draws only the lines in sight draws the last ones then. */
function toEnd(el: HTMLElement) {
  const selection = getSelection();
  selection?.selectAllChildren(el);
  selection?.collapseToEnd();
  const mac = /mac/i.test(navigator.platform);
  const key = { key: "End", code: "End", keyCode: 35, ctrlKey: !mac, metaKey: mac };
  el.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true, composed: true }));
}
/** More at the end of what it holds: in a text on a line of its own. Says what went wrong, if anything did. */
export async function append(el: HTMLElement, text: string): Promise<string | undefined> {
  if (takes(el) !== "text") return "Not an editable text field.";
  if (typed(el)) {
    const lines = isText(el);
    const apart = !el.value || (lines ? /\n[^\S\n]*$/ : /\s$/).test(el.value) ? "" : lines ? "\n" : " ";
    return fill(el, el.value + apart + text);
  }
  const marks = () => {
    toEnd(el);
    return [END, END] as const;
  };
  return put(el, marks, () => (el.innerText.split("\n").at(-1)?.trim() ? "\n" : "") + text);
}
/** The place of the window where the caret stands in an editor. None: it isn't there. */
export function caretIn(el: HTMLElement): Point | undefined {
  const selection = getSelection();
  if (!editor(el) || !selection?.rangeCount || !el.contains(selection.focusNode)) return;
  const { left, top, bottom } = selection.getRangeAt(0).getBoundingClientRect();
  return bottom > top ? [left, (top + bottom) / 2] : undefined;
}
/** Where the last letter it holds is now. */
export function endOf(el: HTMLElement) {
  const { length } = textIn(el).trimEnd();
  return { el, from: Math.max(0, length - 1) };
}
