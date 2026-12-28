import { contrastRatio, readableOn } from "@agenteschat/live";
import type { DocBlock, DocRun } from "@agenteschat/live/document";
import { type OS, type Weight, weights } from "../../../ui/type-scale";
import { type Block, blockGap, PAGE_TEXT } from "../../chat/logic";
import { blend } from "../shared/blend";
import type { Caret } from "../shared/words";
import { blockStyle } from "./logic";

/**
 * A document as one reads it on the phone (ADR 0200, ADR 0339), the pure part: how large each block's words are, their
 * colour and the room over it, the same as a conversation's words on a page, and where in its drawn lines a finger
 * landed or someone's caret stands. The screen draws it; the tests read it.
 */

export interface WordsLook {
  fontSize: number;
  lineHeight: number;
  fontWeight: Weight;
}

const heading = (fontSize: number, lineHeight: number): WordsLook => ({
  fontSize,
  lineHeight,
  fontWeight: weights.bold,
});
const CODE: WordsLook = { fontSize: 14, lineHeight: 20, fontWeight: weights.regular };
const WORDS: WordsLook = { ...PAGE_TEXT.md, fontWeight: weights.regular };
/** A page's headings, under its title (28). */
const HEADINGS = { h1: heading(22, 28), h2: heading(20, 26), h3: heading(17, 24) } as const;

/** A block's words at the default text size: one look read and written, so a block that turns into a field moves none. */
export function wordsLook(block: DocBlock): WordsLook {
  const style = blockStyle(block);
  if (style === "code") return CODE;
  return style === "h1" || style === "h2" || style === "h3" ? HEADINGS[style] : WORDS;
}

/** How tall a font draws its letters, from its highest to its lowest, in parts of its size: each system's own two. */
const LETTERS = {
  ios: { words: 1.193359375, code: 1.1640625 },
  android: { words: 1.171875, code: 1.1640625 },
} as const;

type LineLook = Omit<WordsLook, "fontWeight">;

/** The room a line has over its letters, and under them. */
const overLetters = ({ fontSize, lineHeight }: LineLook, os: OS, code: boolean): number =>
  Math.max(0, (lineHeight - fontSize * LETTERS[os][code ? "code" : "words"]) / 2);

/**
 * How far up a field goes for its words to stand where the same words did as a text. In a line taller than its letters
 * iOS centres a text's and leaves a field's at the line's foot. Android draws both the same.
 */
export const fieldRise = (look: LineLook, os: OS, code = false): number =>
  os === "ios" ? overLetters(look, os, code) : 0;

/**
 * How far down an empty field goes, for the first letter typed in it to stand where it stays. Android gives a line its
 * height along with its words: until then it is as tall as the letters alone, at the field's top.
 */
export const emptyDrop = (look: LineLook, os: OS, code = false): number =>
  os === "android" ? overLetters(look, os, code) : 0;

/** Under this contrast a colour is lost in what is behind it, whoever chose it. */
const LOST = 2;
/** What is written on a highlight, whose colour is the same in both themes. */
const ON_HIGHLIGHT = ["#0d0d0f", "#ffffff"];

/**
 * The colour a run's words take over the page's own (none: the page's). The one it was given, unless it can't be read
 * where it stands: a document written on a white page brings its black to a dark one.
 */
export function wordInk({ color, highlight }: Pick<DocRun, "color" | "highlight">, ground: string): string | undefined {
  if (color && contrastRatio(color, highlight ?? ground) >= LOST) return color;
  return highlight ? readableOn(highlight, ON_HIGHLIGHT) : undefined;
}

/** How much ink lies over what is chosen: neutral, as in the web's editor, never an agent's colour. */
export const CHOSEN = 0.18;

/**
 * What chosen words stand on: what they stood on, with a little of the ink that is read there. A highlight keeps its
 * colour in both themes, and a dark page's light ink would change nothing on a yellow one.
 */
export const chosenGround = (highlight: string | undefined, ground: string, ink: string): string =>
  blend(highlight ?? ground, highlight ? readableOn(highlight, ON_HIGHLIGHT) : ink, CHOSEN);

/** What a block is in the rhythm of a page's words. */
function kindOf(block: DocBlock): Block["kind"] {
  switch (block.type) {
    case "paragraph":
      return block.list ? "bullet" : "paragraph";
    case "heading":
      return "heading";
    case "blockquote":
      return "quote";
    case "code_block":
      return "code";
    default:
      return "table";
  }
}

/** The room over a block, by the one before it (none: the page's first). */
export const roomOver = (before: DocBlock | undefined, block: DocBlock): number =>
  blockGap(before && kindOf(before), kindOf(block), true);

// ── Lines, as the system drew them ─────────────────────────────────────────────────────────────────────────────────

/** One line of a text as it was drawn (`onTextLayout`), in points from the text's own corner. */
export interface DrawnLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Letters by how wide they are beside the others of a font without serifs, in parts of its size. */
const WIDTHS: readonly (readonly [RegExp, number])[] = [
  [/[\u1100-\u11ff\u2e80-\ud7af\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u, 1],
  [/[ijlI|!.,:;'’‘`·]/u, 0.26],
  [/[ftr()[\]{}\-/\\"“”\s]/u, 0.34],
  [/[mwMW@%—–…&]/u, 0.86],
  [/\p{Lu}/u, 0.66],
];
const letterWidth = (letter: string) => WIDTHS.find(([of]) => of.test(letter))?.[1] ?? 0.54;

/** About how wide words are, in parts of their size: enough to tell which word a finger is on, or if a name fits. */
export function widthOf(words: string): number {
  let width = 0;
  for (const letter of words) width += letterWidth(letter);
  return width;
}

/** Where each line starts in the words. A line may hold the break that ends it, or not: each system does its own. */
function startsOf(words: string, lines: readonly DrawnLine[]): number[] {
  let at = 0;
  return lines.map(({ text }) => {
    const start = at;
    at += text.length;
    if (!text.endsWith("\n") && words[at] === "\n") at += 1;
    return start;
  });
}

/** Scripts that write no space between words: a caret goes between any two of their letters. */
const UNSPACED = "\\u2e80-\\u9fff\\uf900-\\ufaff\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff";
const NO_SPACES = new RegExp(`[${UNSPACED}]`, "u");
/** What a finger takes as one: a word with the signs that touch it, or a letter where no space parts the words. */
const TAKEN = new RegExp(`[${UNSPACED}]\\p{M}*|[^\\s${UNSPACED}]+`, "gu");

/** About how far across the page the place after so many letters of a line is, by how wide they are drawn. */
function acrossOf(line: DrawnLine): (at: number) => number {
  const said = line.text.trimEnd();
  const letters = widthOf(said);
  const scale = letters > 0 ? line.width / letters : 0;
  return (at) => line.x + widthOf(said.slice(0, at)) * scale;
}

/** The line a finger is on: what it says, where in the words it starts, and how far across the page a letter of it is. */
function lineUnder(words: string, lines: readonly DrawnLine[], y: number) {
  const index = Math.max(
    0,
    lines.findLastIndex((line) => line.y <= y),
  );
  const line = lines[index];
  return line ? { said: line.text.trimEnd(), start: startsOf(words, lines)[index] ?? 0, across: acrossOf(line) } : null;
}

/**
 * Where a finger on the words puts the caret: at the nearest end of the word under it, as the iPhone's own text does
 * (nobody taps between two letters on purpose, and the field one is in then takes the next, finer touch).
 */
export function caretAt(words: string, lines: readonly DrawnLine[], x: number, y: number): number {
  const line = lineUnder(words, lines, y);
  if (!line) return words.length;
  let best = { at: 0, far: Math.abs(x - line.across(0)) };
  const look = (at: number) => {
    const far = Math.abs(x - line.across(at));
    if (far < best.far) best = { at, far };
  };
  for (const { 0: word, index: from } of line.said.matchAll(TAKEN)) {
    look(from);
    look(from + word.length);
  }
  return Math.min(words.length, line.start + best.at);
}

/** The word a finger that chooses is on, or the nearest one of its line. All of them while no line is drawn. */
export function wordAt(words: string, lines: readonly DrawnLine[], x: number, y: number): Caret {
  const line = lineUnder(words, lines, y);
  if (!line) return { start: 0, end: words.length };
  let best = { start: 0, end: 0, far: Infinity };
  for (const { 0: word, index: start } of line.said.matchAll(TAKEN)) {
    const end = start + word.length;
    const far = Math.max(line.across(start) - x, x - line.across(end));
    if (far < best.far) best = { start, end, far };
  }
  return { start: line.start + best.start, end: line.start + best.end };
}

const FIRST_WORD = new RegExp(`^\\s*(?:${TAKEN.source})`, "u");
const LAST_WORD = new RegExp(`(?:${TAKEN.source})\\s*$`, "u");

/** Where the word that begins at a place of the words, or holds it, ends. */
export const wordEnd = (words: string, at: number): number => at + (FIRST_WORD.exec(words.slice(at))?.[0].length ?? 0);
/** Where the word that ends at a place of the words, or holds it, begins. */
export const wordStart = (words: string, at: number): number =>
  at - (LAST_WORD.exec(words.slice(0, at))?.[0].length ?? 0);

/**
 * The word a caret stands in, or at either end of: what a link goes on when nothing is chosen. None between two
 * words, nor where they are written with no space between them (which letters make the word isn't known).
 */
export function wordAround(words: string, at: number): Caret | null {
  for (const { 0: word, index: start } of words.matchAll(/[\p{L}\p{M}\p{N}]+(?:[.'’@_/-][\p{L}\p{M}\p{N}]+)*/gu)) {
    const end = start + word.length;
    if (start <= at && at <= end) return NO_SPACES.test(word) ? null : { start, end };
  }
  return null;
}

/** Where a caret stands: on which line, after which of its letters, and whether that line says nothing after it. */
export interface CaretPlace {
  line: DrawnLine;
  /** The words from the line's start up to the caret, as places in the block's words. */
  from: number;
  to: number;
  ends: boolean;
}

/**
 * The place of a caret after `at` letters of a block's words (null: after the last). Null while no line is drawn.
 * Between two lines it is on the one of the letter after it, or, when it `ends` something, of the one before it.
 */
export function caretIn(
  words: string,
  lines: readonly DrawnLine[],
  at: number | null,
  ends = false,
): CaretPlace | null {
  const starts = startsOf(words, lines);
  const to = Math.min(words.length, at ?? words.length);
  const index = Math.max(
    0,
    starts.findLastIndex((start) => (ends ? start < to : start <= to)),
  );
  const line = lines[index];
  if (!line) return null;
  const from = starts[index] ?? 0;
  return { line, from, to, ends: !words.slice(to, starts[index + 1]).trim() };
}

// ── A finger that chooses ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Whether all of a field's words came to be chosen at once: from a caret, or from words that reached neither end. The
 * system's own "Select all" does that, and a finger only where all there is to choose is one word.
 */
export const allAtOnce = (was: Caret, now: Caret, letters: number): boolean =>
  letters > 0 &&
  now.start === 0 &&
  now.end === letters &&
  (was.start === was.end || (was.start > 0 && was.end < letters));

/**
 * Where a finger is that has one end of what is chosen, by the measure `wordAt` finds a word with: in the middle of its
 * line, whatever part of the round handle under it the finger took.
 */
export function gripAt(
  words: string,
  lines: readonly DrawnLine[],
  at: number,
  ends: boolean,
): { x: number; y: number } | null {
  const place = caretIn(words, lines, at, ends);
  if (!place) return null;
  const { line, from, to } = place;
  return { x: acrossOf(line)(to - from), y: line.y + line.height / 2 };
}

/**
 * Which of `count` blocks one under another a finger is on: the last one that `begins` over it, or the first while it is
 * over them all.
 */
export function blockUnder(y: number, count: number, begins: (index: number) => number): number {
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (begins(middle) <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** How near the end of what is in sight a finger takes the page along (points), and how fast at that very end. */
const ZONE = 88;
const FASTEST = 1100;
/** How far from where it landed it goes first: one that rests near an end isn't asking for more. */
export const LEAVES = 10;

/**
 * How fast the page goes by itself (points a second, down it) under a finger that chooses: it was held at `from`, is
 * `at` now, and what is in sight goes from `top` to `bottom`, all in the window. A worklet.
 */
export function goesBy(at: number, from: number, top: number, bottom: number): number {
  "worklet";
  const zone = Math.min(ZONE, (bottom - top) / 4);
  const into = (depth: number) => Math.max(0, Math.min(1, depth / zone));
  const up = at < from - LEAVES ? into(top + zone - at) : 0;
  const down = at > from + LEAVES ? into(at - bottom + zone) : 0;
  return FASTEST * (down * down - up * up);
}

/** From the middle of a line to past the round handle that stands at one end of what is chosen in it. */
const HANDLE = 44;

/**
 * How far the page goes (down it) once a finger that chose has lifted, for the end it had, and the round handle there, to
 * come out from under what covers the page. `line` is the middle of that end's line, and what is in sight goes from
 * `top` to `bottom`, all in the window. An end the finger never `went` to stays where it is: what it held may be taller
 * than the page.
 */
export function intoSight(line: number, side: "from" | "to", went: boolean, top: number, bottom: number): number {
  const by = side === "to" ? Math.max(0, line + HANDLE - bottom) : Math.min(0, line - HANDLE - top);
  return Math.abs(by) <= (went ? (bottom - top) / 3 : HANDLE) ? by : 0;
}

/** The tallest a text is drawn in one piece: past some 5400 points, down or across, iOS draws nothing of it. */
const TALLEST = 4000;
/** The longest a line of code goes unbroken, as wide as its own font draws it: other scripts' letters take more. */
const WIDEST = 3000;
const CODE_LETTER = 0.6;

/**
 * Where a very tall text is cut, to be drawn in several one under another: at the ends of its own lines, so they fall
 * as they did. Null: it is drawn whole.
 */
export function tallParts(words: string, lines: readonly DrawnLine[]): Caret[] | null {
  const last = lines.at(-1);
  if (!last || last.y + last.height <= TALLEST) return null;
  const starts = startsOf(words, lines);
  const parts = [{ start: 0, end: words.length }];
  let top = 0;
  for (const [i, { y, height }] of lines.entries()) {
    const at = starts[i] ?? 0;
    const part = parts.at(-1);
    if (!part || y + height - top <= TALLEST) continue;
    // The break a part ends with would be one more line under it.
    part.end = words[at - 1] === "\n" ? at - 1 : at;
    parts.push({ start: at, end: words.length });
    top = y;
  }
  return parts;
}

/** Whether code has a line too long to be moved sideways (minified, say): it is broken at the card's edge then. */
export const breaksCode = (text: string, size: number): boolean =>
  text.split("\n").some((line) => line.length * CODE_LETTER * size > WIDEST);

/** A name's tag by a caret: its words' size, what stands at their sides, and how far from the caret it is. */
export const TAG = { size: 11, height: 17, side: 6, away: 7, longest: 140 } as const;

/** Where someone's name goes by their caret (`tagPlace`). */
export interface TagPlace {
  /** Right after the caret, under its line, or over it. */
  at: "beside" | "under" | "over";
  /** It ends at the caret instead of starting there: the page would end before it. */
  back: boolean;
  /** It lies on words, which it can't do for long. */
  covers: boolean;
}

/**
 * Where a name fits by a caret at `x` of words `width` wide: after it when its line says nothing more and has the
 * room, under a block's last line, else over the line it is on.
 */
export function tagPlace({
  name,
  x,
  width,
  ends,
  first,
  last,
}: {
  name: string;
  x: number;
  width: number;
  ends: boolean;
  first: boolean;
  last: boolean;
}): TagPlace {
  const long = Math.min(TAG.longest, widthOf(name) * TAG.size + TAG.side * 2);
  const room = width - x;
  if (ends && room >= TAG.away + long) return { at: "beside", back: false, covers: false };
  return { at: last ? "under" : "over", back: room < long, covers: !last && !first };
}
