/**
 * Music as an agent writes it for an instrument that a page draws (ADR 0341 §7): bars parted by `|`, with their notes in
 * a row. Read the same on both sides of the link. The page plays it by itself, for no model answers as fast as a beat.
 */

/** Keys pressed together, C4 as 60: at which beat of their bar, and for how many. */
export interface Press {
  keys: number[];
  /** Notes of the chord the bar has, whichever that is: keys only once somebody knows it. */
  tones?: Tone[];
  at: number;
  long: number;
}
/** The root, third, fifth or seventh of a chord, or all of it, in an octave. */
export interface Tone {
  of: "R" | "T" | "V" | "S" | "X";
  octave: number;
}
/** A chord by the names of its notes, its root first: 0 is C. */
export type Chord = number[];
/** What a line plays. `from`: the bar it begins at. Without it, it goes on where its agent's last one ended. */
export interface Bars {
  from?: number;
  /** Again and again, under every bar the others have. */
  all?: boolean;
  bars: Press[][];
  /** The chords it writes itself: in which of its bars, and from which beat on. */
  chords?: { bar: number; at: number; chord: Chord }[];
}
/** Beats a minute, and how many a bar has. */
export interface Tempo {
  tempo: number;
  beats?: number;
}

const HOW = "Write it as play: C4 E4 G4:2 | C4+E4+G4:3 -";
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** The octave of a note that names none: the one in the middle of a piano. */
const MIDDLE = 4;
const BEATS = 4;

export const isTempo = (value: unknown): value is number => typeof value === "number" && value >= 20 && value <= 400;
export const isBeats = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 16;

/** `C4` as 60, `F#4` or `Gb4` as 66. */
export function noteOf(name: string): number | undefined {
  const [, letter, accidental, octave] = /^([a-g])([#♯b♭]?)(\d?)$/i.exec(name) ?? [];
  if (!letter) return;
  const step = NAMES.indexOf(letter.toUpperCase()) + (accidental ? (/[#♯]/.test(accidental) ? 1 : -1) : 0);
  const key = step + 12 * (Number(octave || MIDDLE) + 1);
  return key >= 0 && key < 128 ? key : undefined;
}
export const noteName = (key: number) => `${NAMES[key % 12]}${Math.floor(key / 12) - 1}`;

/** A page's instrument, in what an agent reads of that page. */
export const keyboardLine = (keys: number[]) =>
  `Instrument: a keyboard of ${keys.length} keys, ${noteName(Math.min(...keys))} to ${noteName(Math.max(...keys))}.`;
/** Its lowest and highest keys, read there. None: the page is no instrument. */
export function keyboardIn(page: string): { low: number; high: number } | undefined {
  const [, from = "", to = ""] = /^Instrument: a keyboard of \d+ keys, (\S+) to (\S+)\./m.exec(page) ?? [];
  const [low, high] = [noteOf(from), noteOf(to)];
  return low === undefined || high === undefined ? undefined : { low, high };
}

/** Where a line plays: `5:`, `bar 5:`, `5-8:`, `all:`, or `:` alone for where the last one ended. */
const WHERE = /^\s*(?:(?:bars?\s*)?(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?|(all)(?:\s+bars)?)?\s*:\s*/i;
const REST = /^(?:[-–—_~.]+|r|z|rest)$/i;
const WORD = /^(.+?)(?::(\d+(?:\.\d+)?|\.\d+)(?:\/([1-9]\d?))?)?$/;
const TONE = /^([RTVSX])(\d)$/;
/** Notes in brackets are pressed together, as many a notation writes them. A chord's own name there is no note. */
const GROUP = /[[(<{]([^\])>}|]*)[\])>}]/g;
const together = (text: string) =>
  text.replace(GROUP, (_, inside: string) =>
    chordOf(inside.trim()) ? ` [${inside.trim()}] ` : inside.trim().replace(/[\s,+]+/g, "+"),
  );
const wordsOf = (bar: string) => bar.split(/[\s,]+/).filter(Boolean);
/** What a word of a bar plays, for how many beats. None: it is no music. */
function played(word: string): Omit<Press, "at"> | undefined {
  const [, notes = "", long = "1", of = "1"] = WORD.exec(word) ?? [];
  const keys: number[] = [];
  const tones: Tone[] = [];
  for (const note of REST.test(notes) ? [] : notes.split("+")) {
    const [, tone, octave] = TONE.exec(note) ?? [];
    const key = noteOf(note);
    if (tone) tones.push({ of: tone as Tone["of"], octave: Number(octave) });
    else if (key === undefined) return;
    else keys.push(key);
  }
  if (!Number(long)) return;
  return { keys: [...new Set(keys)], ...(tones.length ? { tones } : {}), long: Number(long) / Number(of) };
}

/** The notes of a chord above its root, by what is written after the root's name. */
const KINDS: [name: RegExp, notes: number[]][] = [
  [/^$/, [0, 4, 7]],
  [/^(?:m|min|-)$/, [0, 3, 7]],
  [/^(?:7|9)$/, [0, 4, 7, 10]],
  [/^(?:m|min|-)[79]$/, [0, 3, 7, 10]],
  [/^(?:maj7|M7|7M|Δ)$/, [0, 4, 7, 11]],
  [/^6$/, [0, 4, 7, 9]],
  [/^m6$/, [0, 3, 7, 9]],
  [/^(?:dim7?|°7?|o7?|m7b5|m7\(b5\)|ø)$/, [0, 3, 6]],
  [/^(?:aug|\+)$/, [0, 4, 8]],
  [/^sus4?$/, [0, 5, 7]],
  [/^sus2$/, [0, 2, 7]],
];
/** `Am7`, `G7` or `F#`, as a songbook names a chord. */
export function chordOf(name: string): Chord | undefined {
  const [, letter, accidental = "", kind = ""] = /^([A-G])([#♯b♭]?)([^/\s]*)(?:\/[A-G][#♯b♭]?)?$/.exec(name) ?? [];
  const root = letter && noteOf(letter + accidental);
  const notes = KINDS.find(([written]) => written.test(kind))?.[1];
  return root && notes ? notes.map((note) => (root + note) % 12) : undefined;
}
const NAMED = /^\[(.+)\]$/;

/** Whether words after `play` are music. A button can be called “Play video”, “Play 1” or “Play S1 | E2”. */
export function isMusic(text: string): boolean {
  const led = WHERE.test(text);
  const words = wordsOf(together(text.replace(WHERE, "")).replaceAll("|", " ")).filter((word) => !NAMED.test(word));
  // A part has bars of silence too.
  if (led && words.length && words.every((word) => REST.test(word.split(":")[0] ?? "") && played(word))) return true;
  const sounds = (word: string) => {
    const { keys = [], tones } = (/\d/.test(word.split(":")[0] ?? "") && played(word)) || {};
    return !!keys.length || (led && !!tones);
  };
  const isNote = (word: string) => {
    const said = played(word);
    return !!said && !said.tones;
  };
  return words.some(sounds) && (led || words.every(isNote));
}

/** A line's bars go on again up to the last it names, which can be no more than so many. */
const MOST = 400;
/** Two sums of beats are the same one: a third is written .33. */
const SAME = 0.05;

/**
 * The bars of a line, or what is wrong with it. A bar with fewer beats than it has room for ends in silence, and one
 * with more is squeezed into its own: a slip in one never moves those after it. With just as many as two bars or three
 * have, in notes of their own lengths, it is these, written with no `|` between them.
 */
export function readBars(text: string, beats = BEATS): Bars | string {
  const [, from, to, all] = WHERE.exec(text) ?? [];
  // `||` is one line drawn twice.
  const parts = together(text.replace(WHERE, ""))
    .replace(/\|{2,}/g, "|")
    .split("|");
  if (!parts[0]?.trim()) parts.shift();
  if (parts.length && !parts.at(-1)?.trim()) parts.pop();
  const bars: Press[][] = [];
  const chords: NonNullable<Bars["chords"]> = [];
  for (const part of parts) {
    const row: Press[] = [];
    const named: { at: number; chord: Chord }[] = [];
    const words = wordsOf(part);
    let at = 0;
    for (const word of words) {
      const chord = chordOf(NAMED.exec(word)?.[1] ?? "");
      if (chord) {
        named.push({ at, chord });
        continue;
      }
      const said = played(word);
      if (!said) return `“${word}” isn't a note. ${HOW}`;
      if (said.keys.length || said.tones) row.push({ ...said, at });
      at += said.long;
    }
    const whole = Math.round(at / beats);
    const several = whole > 1 && Math.abs(at - whole * beats) < SAME && words.some((word) => word.includes(":"));
    const fits = several ? 1 : Math.min(1, beats / at);
    for (let i = 0; i < (several ? whole : 1); i++) {
      const its = ({ at }: { at: number }) => !several || Math.min(whole - 1, Math.floor((at + SAME) / beats)) === i;
      const from = (at: number) => Math.max(0, at - i * beats) * fits;
      chords.push(...named.filter(its).map(({ at, chord }) => ({ bar: bars.length, at: from(at), chord })));
      bars.push(row.filter(its).map((press) => ({ ...press, at: from(press.at), long: press.long * fits })));
    }
  }
  if (!bars.length) return HOW;
  const [own, named] = [bars.length, chords.length];
  for (let i = own; from && to && i <= Math.min(Number(to) - Number(from), MOST); i++) {
    bars.push(bars[i - own] as Press[]);
    for (const one of chords.slice(0, named)) if (one.bar === i % own) chords.push({ ...one, bar: i });
  }
  return {
    ...(from === undefined ? {} : { from: Number(from) }),
    ...(all ? { all: true } : {}),
    bars,
    ...(chords.length ? { chords } : {}),
  };
}

/** `120`, or `90 3/4` for bars of three beats. None: it is no tempo. */
export function readTempo(text: string): Tempo | undefined {
  const [, said, over] = /^=?\s*(\d{2,3}(?:\.\d+)?)\s*(?:bpm)?(?:[\s,]+(\d{1,2})\/\d{1,2})?$/i.exec(text.trim()) ?? [];
  const [tempo, beats] = [Number(said), over === undefined ? undefined : Number(over)];
  if (!isTempo(tempo) || (beats !== undefined && !isBeats(beats))) return;
  return { tempo, ...(beats === undefined ? {} : { beats }) };
}
