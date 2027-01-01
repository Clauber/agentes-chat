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
