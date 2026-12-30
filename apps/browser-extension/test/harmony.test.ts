import { expect, test } from "bun:test";
import { type Chord, noteName, readBars } from "@agenteschat/adapters/browser-music";
import { chordsUnder } from "../src/harmony";

/** `G7`: a chord as a songbook names it. */
const nameOf = ([root = 0, third = 0, , seventh]: Chord) =>
  `${noteName(root).slice(0, -2)}${(third - root + 12) % 12 === 3 ? "m" : ""}${seventh === undefined ? "" : "7"}`;
/** What is heard under a tune, a bar after another: `C/G7` where it changes in the middle of one. */
function heard(text: string, beats = 4) {
  const line = readBars(text, beats);
  if (typeof line === "string") throw new Error(line);
  const chords = chordsUnder(new Map(line.bars.map((bar, i) => [i + 1, bar])), beats);
  return [...chords.values()].map((bar) => [...new Set(bar.map(({ chord }) => nameOf(chord)))].join("/")).join(" ");
}

test("the chords under a tune are the ones a songbook has for it", () => {
  const jingle =
    "E5 E5 E5:2 | E5 E5 E5:2 | E5 G5 C5:1.5 D5:.5 | E5:4 | F5 F5 F5:1.5 F5:.5 | F5 E5 E5 E5:.5 E5:.5 | G5 G5 F5 D5 | C5:4";
  expect(heard(jingle)).toBe("C C C C F C G7 C");
  const silent =
    "G5:1.5 A5:.5 G5 | E5:3 | G5:1.5 A5:.5 G5 | E5:3 | D6:2 D6 | B5:3 | C6:2 C6 | G5:3 | A5:2 A5 | C6:1.5 B5:.5 A5 | G5:1.5 A5:.5 G5 | E5:3";
  expect(heard(silent, 3)).toBe("C C C C G7 G7 C C F F C C");
  const twinkle = "C5 C5 G5 G5 | A5 A5 G5:2 | F5 F5 E5 E5 | D5 D5 C5:2";
  expect(heard(twinkle)).toBe("C F/C F/C G7/C");
});

test("a tune in a minor key, or in another one, is heard in its own", () => {
  const sleeves =
    "-:2 A4 | C5:2 D5 | E5:1.5 F5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:1.5 B4:.5 A4 | G#4:1.5 F#4:.5 G#4 | A4:3";
  expect(heard(sleeves, 3)).toBe("Am Am Am G G Am E7 Am");
  const tree = "-:2 C5 | F5:.75 F5:.25 F5 G5 | A5:.75 A5:.25 A5:1.5 A5:.5 | G5:.5 A5:.5 A#5 E5 | G5 F5 -";
  expect(heard(tree, 3)).toStartWith("F F F C7");
});

test("a bar in which nothing sounds has the chord of those around it", () => {
  expect(heard("-:4 | E5 E5 E5:2 | -:4 | -:4 | C5:4")).toBe("C C C C C");
});
