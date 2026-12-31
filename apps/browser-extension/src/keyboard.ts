/** A control by what tells the keys of a piano: its name, and where it stands. */
export interface Key<T> {
  el: T;
  name: string;
  box: { left: number; top: number; width: number; height: number };
}

/** The white keys, each with the semitones from its C. Between two that are a whole tone apart there is a black one. */
const WHITES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = Object.keys(WHITES);
const STEPS = Object.values(WHITES);
const NAME = /^(?:(?:piano )?(?:key|note) )?([a-g])(\d)?(?: key)?$/i;
/** Boxes in one row are drawn this near to each other's lines. */
const NEAR = 6;
const near = (a: number, b: number) => Math.abs(a - b) <= NEAR;

interface White<T> extends Key<T> {
  /** Its place among the letters, and the octave its name says. */
  at: number;
  octave?: number;
}
/** Keys side by side whose letters follow each other, from left to right. */
function runs<T>(row: White<T>[]): White<T>[][] {
  const all: White<T>[][] = [];
  for (const key of row.toSorted((a, b) => a.box.left - b.box.left)) {
    const last = all.at(-1)?.at(-1);
    const goesOn =
      last &&
      key.at === (last.at + 1) % LETTERS.length &&
      key.box.left - last.box.left - last.box.width < last.box.width / 2;
    if (goesOn) all.at(-1)?.push(key);
    else all.push([key]);
  }
  return all;
}

/**
 * The keys of a piano a page draws as controls, by their notes (C4 is 60): the longest row of tall keys called C D E F G
 * A B that has a whole octave, which no list of letters has. The black ones go by where they stand, whatever they are
 * called. Names that say no octave have the middle one as 4.
 */
export function keysOf<T>(all: Omit<Key<T>, "box">[], boxOf: (el: T) => Key<T>["box"]): Map<number, T> | undefined {
  const rows: White<T>[][] = [];
  for (const { el, name } of all) {
    const [, letter, octave] = NAME.exec(name) ?? [];
    if (!letter) continue;
    const key = {
      el,
      name,
      box: boxOf(el),
      at: LETTERS.indexOf(letter.toUpperCase()),
      octave: octave ? Number(octave) : undefined,
    };
    const row = rows.find(([one]) => one && near(one.box.top, key.box.top) && near(one.box.height, key.box.height));
    if (row) row.push(key);
    else rows.push([key]);
  }
  const whole = rows.flatMap(runs).filter((run) => {
    const [first] = run;
    const c = run.findIndex(({ at }) => at === 0);
    return first && c >= 0 && run.length - c >= LETTERS.length && first.box.height > first.box.width * 1.4;
  });
  const [whites] = whole.sort((a, b) => b.length - a.length);
  const [first] = whites ?? [];
  if (!whites || !first) return;
  const c = whites.findIndex(({ at }) => at === 0);
  const lowest = whites[c]?.octave ?? 4 - Math.floor(Math.floor((whites.length - c) / LETTERS.length) / 2);
  const noteAt = (i: number) =>
    12 * (lowest + 1 + Math.floor((i - c) / LETTERS.length)) + (STEPS[whites[i]?.at ?? 0] ?? 0);
  const notes = new Map(whites.map(({ el }, i) => [noteAt(i), el]));
  const taken = new Set(whites.map(({ el }) => el));
  for (const { el } of all) {
    if (taken.has(el)) continue;
    const { left, top, width, height } = boxOf(el);
    if (!near(top, first.box.top) || height > first.box.height * 0.9 || width > first.box.width * 1.1) continue;
    const middle = left + width / 2;
    const after = whites.findIndex(({ box }, i) => i > 0 && Math.abs(box.left - middle) < box.width * 0.4);
    if (after > 0 && noteAt(after) - noteAt(after - 1) === 2) notes.set(noteAt(after) - 1, el);
  }
  return new Map([...notes].sort(([a], [b]) => a - b));
}
