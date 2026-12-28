import { lettersOf } from "@/ui/button-sizes";
import { PAGE_X } from "@/ui/page";
import { type OS, variantMetrics } from "@/ui/type-scale";

/** How much of a waiting card a strip shows whole: past it, every card beside it would stand as tall as a page. */
export const STRIP_LINES = { title: 3, words: 5 } as const;
/** How many lines of the words show when all of them don't: enough to know what it is about. */
export const CUT_LINES = 3;

/** How wide a letter is for its size, in the systems' own type, over a whole sentence and its spaces. */
const LETTER = 0.49;
/** What a line loses, in letters, to the word that didn't fit at its end. */
const LOST = 3;

/**
 * About how many lines `words` take in `width` at a type size, told from their letters alone. A card settles how much
 * it shows before it is drawn, so nothing on it is drawn twice: a line more than this only makes it a line taller.
 */
export function linesOf(words: string, width: number, fontSize: number): number {
  const line = Math.max(1, Math.floor(width / (fontSize * LETTER)) - LOST);
  return words
    .split(/\n+/)
    .filter((part) => part.trim())
    .reduce((lines, part) => lines + Math.ceil(lettersOf(part.trim()) / line), 0);
}

/**
 * Whether a waiting card `width` wide in a strip shows all it says: its title, and what is under it (`words`, each a
 * paragraph). What it doesn't show whole is read where it opens, before it is decided. `scale`: the text size.
 */
export function fitsStrip(
  { title, words }: { title: string; words: readonly (string | null | undefined)[] },
  width: number,
  scale: number,
  os: OS,
): boolean {
  const inner = width - 2 * PAGE_X;
  const at = (variant: "title" | "subhead") => variantMetrics(os, variant).fontSize * scale;
  const under = words.reduce((lines, part) => lines + (part ? linesOf(part, inner, at("subhead")) : 0), 0);
  return linesOf(title, inner, at("title")) <= STRIP_LINES.title && under <= STRIP_LINES.words;
}
