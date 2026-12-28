import { expect, test } from "bun:test";
import { isMusic, keyboardIn, keyboardLine, noteName, noteOf, readBars, readTempo } from "../src/browser-music";

/** The bars as their notes, each with its beat and how long it lasts. */
function bars(text: string, beats?: number) {
  const line = readBars(text, beats);
  if (typeof line === "string") throw new Error(line);
  const beat = (n: number) => Math.round(n * 1000) / 1000;
  return line.bars.map((bar) =>
    bar.map(({ keys, at, long }) => `${keys.map(noteName).join("+")} @${beat(at)} ${beat(long)}`).join(", "),
  );
}

test("a note is a key of a piano, however its accidental is written", () => {
  expect(["C4", "A0", "C8", "F#4", "Gb4", "e♭3", "Cb4", "D"].map(noteOf)).toEqual([60, 21, 108, 66, 66, 51, 59, 62]);
  expect(["H4", "C44", "Dó", "", "60"].map(noteOf)).toEqual(Array(5).fill(undefined));
  expect([60, 66, 21, 23].map(noteName)).toEqual(["C4", "F#4", "A0", "B0"]);
});

test("notes follow each other in their bar, alone, together or as silence", () => {
  expect(bars("1: E5 E5 E5:2 | E5 G5 C5:1.5 D5:.5 | - C4+E4+G4 -:1.5 C4:1/2")).toEqual([
    "E5 @0 1, E5 @1 1, E5 @2 2",
    "E5 @0 1, G5 @1 1, C5 @2 1.5, D5 @3.5 0.5",
    "C4+E4+G4 @1 1, C4 @3.5 0.5",
  ]);
  expect(bars("| [C4 E4 G4]:2 (D4,F4):2 |")).toEqual(["C4+E4+G4 @0 2, D4+F4 @2 2"]);
});

test("a line says the bar it begins at, and one drawn twice between two bars is no bar", () => {
  const from = (text: string) => {
    const line = readBars(text);
    return typeof line === "string" ? line : [line.from, line.bars.length];
  };
  expect(from("5: C4 | D4 || E4 |")).toEqual([5, 3]);
  expect(from("bars 9-12: C4 | - | | E4")).toEqual([9, 4]);
  expect(from("C4 D4")).toEqual([undefined, 1]);
});

test("a slip in counting stays in its own bar", () => {
  expect(bars("C4 D4 | C4 D4 E4:3 | C4")).toEqual([
    "C4 @0 1, D4 @1 1",
    "C4 @0 0.8, D4 @0.8 0.8, E4 @1.6 2.4",
    "C4 @0 1",
  ]);
  expect(bars("C4 D4 E4 F4", 3)).toEqual(["C4 @0 0.75, D4 @0.75 0.75, E4 @1.5 0.75, F4 @2.25 0.75"]);
});

test("whole bars with nothing drawn between them are as many bars, and a row of even notes is one", () => {
  expect(bars("C4:2 D4:2 E4:4 | F4")).toEqual(["C4 @0 2, D4 @2 2", "E4 @0 4", "F4 @0 1"]);
  expect(bars("G4:.33 G4:.33 G4:.34 C5:2 E5:3", 3)).toEqual([
    "G4 @0 0.33, G4 @0.33 0.33, G4 @0.66 0.34, C5 @1 2",
    "E5 @0 3",
  ]);
  expect(bars("C4 D4 E4 F4 G4 A4 B4 C5")[0]).toStartWith("C4 @0 0.5, D4 @0.5 0.5");
  // The second begins in the middle of a note.
  expect(bars("C4:2 E4:3 G4:3")).toEqual(["C4 @0 2, E4 @2 3", "G4 @1 3"]);
});

test("a line that names more bars than it writes goes on again up to the last", () => {
  expect(bars("5-9: C4 | D4")).toEqual(["C4 @0 1", "D4 @0 1", "C4 @0 1", "D4 @0 1", "C4 @0 1"]);
  expect(bars("1-2: C4 | D4 | E4").length).toBe(3);
  expect(bars("1-9999: C4").length).toBeLessThan(500);
});

test("who goes along with a tune writes notes of a chord without knowing which it is", () => {
  expect(readBars("all: R2:2 X4+C6 -")).toEqual({
    all: true,
    bars: [
      [
        { keys: [], tones: [{ of: "R", octave: 2 }], at: 0, long: 2 },
        { keys: [84], tones: [{ of: "X", octave: 4 }], at: 2, long: 1 },
      ],
    ],
  });
  expect(readBars(": C4")).toMatchObject({ bars: [[{ keys: [60] }]] });
  expect(readBars(": C4")).not.toHaveProperty("from");
});

test("a chord's name before the notes of a bar is no note, and brackets around notes still press them together", () => {
  /** `A+C+E @0.2`: the notes of each chord, its root first, by its bar and beat. */
  const chords = (text: string) => {
    const line = readBars(text);
    const all = typeof line === "string" ? [] : (line.chords ?? []);
    return all.map(({ bar, at, chord }) => `${chord.map((n) => noteName(n).slice(0, -2)).join("+")} @${bar}.${at}`);
  };
  expect(chords("1: [Am] C5:2 [G7] B4:2 | [Bb] D5 | [F#m7] A4 | [C/E] G4")).toEqual([
    ...["A+C+E @0.0", "G+B+D+F @0.2"],
    ...["A#+D+F @1.0", "F#+A+C#+E @2.0", "C+E+G @3.0"],
  ]);
  expect(chords("1-3: [C] C4 | [F] F4")).toEqual(["C+E+G @0.0", "F+A+C @1.0", "C+E+G @2.0"]);
  expect(bars("1: [C] [C4 E4 G4]:2 [D4]")).toEqual(["C4+E4+G4 @0 2, D4 @2 1"]);
});

test("what can't be read is told by the word that stands in the way", () => {
  expect(readBars("1: C4 H4 | D4")).toStartWith("“H4” isn't a note.");
  expect(readBars("1: C4:x")).toStartWith("“C4:x” isn't a note.");
  expect(readBars("1: C4:0")).toStartWith("“C4:0” isn't a note.");
  expect(typeof readBars("1: |")).toBe("string");
});

test("music is told from the name of a button", () => {
  const music = [
    ...["1: C4 D4", "C4", "C4 E4 - G4:2", "C4 | D", "bar 3: C4 H4", "[C4 E4 G4]", "3: -:4", "3: - | -"],
    ...[": C4 E4", "5-8: C4", "all: R2:2 V2:2", "all: - X4", "3: [Am] C5:4"],
  ];
  for (const text of music) expect(isMusic(text)).toBe(true);
  const names = [
    ...["", "video", "1", "1: Introduction", "a", "Season 1 | Episode 2", "A4 paper guide", "- -"],
    ...["all", "all: videos", "S1 | E2", "R2 D2", "X4"],
  ];
  for (const text of names) expect(isMusic(text)).toBe(false);
});

test("a tempo is beats a minute, with the beats of a bar when they aren't four", () => {
  expect(["200", "90 3/4", "120 bpm", "= 96", "72.5"].map(readTempo)).toEqual([
    { tempo: 200 },
    { tempo: 90, beats: 3 },
    { tempo: 120 },
    { tempo: 96 },
    { tempo: 72.5 },
  ]);
  expect(["", "fast", "5", "900", "120 0/4", "100%"].map(readTempo)).toEqual(Array(6).fill(undefined));
});

test("a page's keyboard is found again in what an agent reads of that page", () => {
  const page = (line: string) => `Controls:\ne1 button "Save"\n\n${line} Play it in time.`;
  expect(keyboardIn(page(keyboardLine([48, 49, 50, 83])))).toEqual({ low: 48, high: 83 });
  expect(keyboardIn(page(keyboardLine([22, 24, 106])))).toEqual({ low: 22, high: 106 });
  expect(keyboardIn("Text:\nInstruments: how to choose one")).toBeUndefined();
});
