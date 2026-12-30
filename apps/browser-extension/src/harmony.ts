import type { Chord, Press } from "@agenteschat/adapters/browser-music";

const [MAJOR, MINOR, SEVENTH] = [
  [0, 4, 7],
  [0, 3, 7],
  [0, 4, 7, 10],
];
type Known = [above: number, notes: number[], often: number];
/** The chords songs use in a key, by how far above its first note they stand, and how readily each is taken. */
const KEYS: Record<"major" | "minor", Known[]> = {
  major: [
    [0, MAJOR, 0.6],
    [7, SEVENTH, 0.35],
    [5, MAJOR, 0.35],
    [9, MINOR, 0],
    [2, MINOR, -0.05],
    [4, MINOR, -0.4],
  ],
  minor: [
    [0, MINOR, 0.6],
    [7, SEVENTH, 0.35],
    [5, MINOR, 0.35],
    [8, MAJOR, 0.1],
    [3, MAJOR, 0.1],
    [10, MAJOR, 0],
  ],
};
const SCALE = [0, 2, 4, 5, 7, 9, 11];
/** What a note counts for a chord that has it, as its seventh, and for one that doesn't. */
const [IN, AS_SEVENTH, OUT] = [1, 0.4, -0.8];
/** On the first beat a note is heard more. */
const FIRST = 1.5;
/** What it costs to leave a chord: at a bar's beginning, inside one, and from the fifth back home. */
const [CHANGE, INSIDE, HOME] = [0.5, 1.4, 0.1];

interface Note {
  name: number;
  at: number;
  ends: number;
}
interface Span {
  bar: number;
  at: number;
  /** How long each of the twelve notes sounds in it. */
  heard: number[];
  notes: number;
}
const mod = (n: number) => ((n % 12) + 12) % 12;

/** The major scale these notes are of, by its first note. In doubt, the one with no black keys. */
function scaleOf(sums: number[]) {
  const fits = (first: number) =>
    sums.reduce((all, sum, note) => all + (SCALE.includes(mod(note - first)) ? sum : -1.5 * sum), first ? 0 : 0.01);
  return sums.map((_, first) => first).reduce((best, first) => (fits(first) > fits(best) ? first : best), 0);
}

/**
 * The chords of a tune, as who plays by ear finds them: for each bar, or each half of one, the chord of its key that has
 * the notes heard there, changed no more often than the tune asks for (ADR 0341 §7). Those that play under it write only
 * what they do with a chord, so all of them are in tune with it, and nobody waits to read what another wrote.
 */
export function chordsUnder(tune: Map<number, Press[]>, beats: number): Map<number, { at: number; chord: Chord }[]> {
  const notes: Note[] = [...tune].flatMap(([bar, presses]) =>
    presses.flatMap(({ keys, at, long }) =>
      [...new Set(keys.map(mod))].map((name) => ({ name, at: bar * beats + at, ends: bar * beats + at + long })),
    ),
  );
  const half = beats >= 4 && beats % 2 === 0 ? beats / 2 : beats;
  const spans: Span[] = [];
  const last = Math.max(...tune.keys());
  for (let bar = Math.min(...tune.keys()); bar <= last; bar++)
    for (let at = 0; at < beats; at += half) {
      const [from, to] = [bar * beats + at, bar * beats + at + half];
      const heard = Array<number>(12).fill(0);
      let sounds = 0;
      for (const note of notes) {
        const long = Math.min(note.ends, to) - Math.max(note.at, from);
        if (long <= 0) continue;
        sounds++;
        heard[note.name] = (heard[note.name] ?? 0) + long * (note.at === bar * beats ? FIRST : 1);
      }
      spans.push({ bar, at, heard, notes: sounds });
    }
  const sums = spans.reduce((all, { heard }) => all.map((sum, i) => sum + (heard[i] ?? 0)), Array<number>(12).fill(0));
  const first = scaleOf(sums);
  const end = notes.toSorted((a, b) => a.ends - b.ends).at(-1)?.name;
  // It and its relative minor have the same notes. A tune is in the one whose own chord it keeps to, and ends on.
  const own = (from: number) => (sums[mod(from)] ?? 0) + (end === mod(from) ? 3 : 0);
  const minor = own(first + 9) + (sums[mod(first + 8)] ?? 0) > own(first) + (sums[mod(first + 7)] ?? 0);
  const home = minor ? mod(first + 9) : first;
  const known = KEYS[minor ? "minor" : "major"].map(([above, kind, often]) => ({
    chord: kind.map((note) => mod(home + above + note)),
    often,
    above,
  }));
  // The best way through all of them at once: what a bar is depends on where the next one goes.
  let ways = known.map(() => ({ sum: 0, path: [] as number[] }));
  for (const [i, { heard, at, notes }] of spans.entries())
    ways = known.map(({ chord, often, above }, to) => {
      const fit = heard.reduce((all, long, note) => {
        const place = chord.indexOf(note);
        return all + long * (place < 0 ? OUT : place === 3 ? AS_SEVENTH : IN);
      }, 0);
      const before = ways.map(({ sum }, from) => {
        const goesHome = known[from]?.above === 7 && !above;
        return sum - (from === to || !i ? 0 : at ? INSIDE : goesHome ? HOME : CHANGE);
      });
      const from = before.indexOf(Math.max(...before));
      return { sum: (before[from] ?? 0) + fit + (notes ? often : 0), path: [...(ways[from]?.path ?? []), to] };
    });
  const best = ways.reduce((a, b) => (b.sum > a.sum ? b : a), { sum: Number.NEGATIVE_INFINITY, path: [] as number[] });
  const all = new Map<number, { at: number; chord: Chord }[]>();
  for (const [i, { bar, at }] of spans.entries())
    all.set(bar, [...(all.get(bar) ?? []), { at, chord: known[best.path[i] ?? 0]?.chord ?? [] }]);
  return all;
}
