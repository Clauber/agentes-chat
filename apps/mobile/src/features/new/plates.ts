/** Where the words that were understood stand in a field, for the plates under them (`WordPlates`). No React Native. */

export interface Range {
  from: number;
  to: number;
}

/** What stands side by side is one plate, with only a space between: the day and its hour. */
export function joined(words: string, marks: readonly Range[]): Range[] {
  const all: Range[] = [];
  for (const { from, to } of [...marks].sort((a, b) => a.from - b.from)) {
    const last = all.at(-1);
    if (last && words.slice(last.to, from).trim() === "") last.to = Math.max(last.to, to);
    else all.push({ from, to });
  }
  return all;
}

/** A line as it was laid out: its own words, with the space it broke at. */
export interface Line {
  text: string;
  y: number;
  height: number;
}

/** A plate on one line: the words before it there, and the ones it is under. */
export interface Piece {
  before: string;
  text: string;
  y: number;
  height: number;
}

/** The plates by line, or null while these lines are of other words: the next ones are on their way. */
export function piecesOf(words: string, lines: readonly Line[], marks: readonly Range[]): Piece[] | null {
  const plates = joined(words, marks);
  if (plates.length === 0) return [];
  const pieces: Piece[] = [];
  let at = 0;
  for (const { text: line, y, height } of lines) {
    const start = words.indexOf(line, at);
    if (start < 0) return null;
    const end = start + line.length;
    for (const plate of plates) {
      const from = Math.max(plate.from, start);
      const text = words.slice(from, Math.min(plate.to, end)).trimEnd();
      if (text) pieces.push({ before: words.slice(start, from), text, y, height });
    }
    at = end;
  }
  return words.slice(at).trim() === "" ? pieces : null;
}
