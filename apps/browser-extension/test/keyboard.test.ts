import { expect, test } from "bun:test";
import { noteName } from "@agenteschat/adapters/browser-music";
import { type Key, keysOf } from "../src/keyboard";

const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
/** White keys of these names in a row, and a black one, called whatever, wherever a piano has it. */
function piano(names: string[], black: string | undefined = "None", top = 600) {
  const whites = names.map((name, i) => ({ el: `white ${i}`, name, box: box(20 + i * 30, top, 30, 200) }));
  const blacks = names.flatMap((name, i) =>
    black !== undefined && i + 1 < names.length && !/^[EB]/.test(name)
      ? [{ el: `black ${i}`, name: black, box: box(20 + i * 30 + 20, top, 20, 120) }]
      : [],
  );
  // As a page has them: a key, the black one after it, and the next.
  return whites.flatMap((white, i) => [white, ...blacks.filter(({ el }) => el === `black ${i}`)]);
}
const octaves = (n: number) => Array.from({ length: n }, () => [..."CDEFGAB"]).flat();
function found(all: Key<string>[]) {
  const keys = keysOf(all, (el) => all.find((one) => one.el === el)?.box ?? box(0, 0, 0, 0));
  return keys && [...keys].map(([note, el]) => `${noteName(note)}=${el}`);
}
const ends = (all: Key<string>[]) => {
  const keys = found(all);
  return keys && [keys.length, keys[0], keys.at(-1)];
};

test("the keys of a piano are told by their letters and where they stand, with the middle octave as the fourth", () => {
  expect(ends(piano(octaves(7)))).toEqual([84, "C1=white 0", "B7=white 48"]);
  expect(ends(piano(octaves(3)))).toEqual([36, "C3=white 0", "B5=white 20"]);
  expect(ends(piano(["A", "B", ...octaves(7), "C"]))).toEqual([88, "A0=white 0", "C8=white 51"]);
  expect(found(piano(octaves(1)))?.slice(0, 6)).toEqual([
    "C4=white 0",
    "C#4=black 0",
    "D4=white 1",
    "D#4=black 1",
    "E4=white 2",
    "F4=white 3",
  ]);
});

test("the octave a key's name says is its own", () => {
  const named = octaves(2).map((letter, i) => `${letter}${i < 7 ? 2 : 3}`);
  expect(ends(piano(named, "sharp"))).toEqual([24, "C2=white 0", "B3=white 13"]);
  expect(ends(piano(named.map((name) => `Key ${name}`)))).toEqual([24, "C2=white 0", "B3=white 13"]);
});

test("letters that are no keys are left alone", () => {
  const row = (names: string[], width: number, height: number) =>
    names.map((name, i) => ({ el: name, name, box: box(i * width, 10, width, height) }));
  // The index of a list, the keys to choose for a song, a hall's seats and a piano's words in no order.
  for (const all of [
    row([..."ABCDEFGHIJ"], 20, 40),
    row(octaves(1), 60, 32),
    row(["A1", "A2", "A3", "A4", "A5", "A6", "A7"], 20, 40),
    row([..."CEGCEGC"], 20, 100),
    [],
  ])
    expect(found(all)).toBeUndefined();
});
