import { describe, expect, test } from "bun:test";
import { pageBarLines } from "../../src/features/shared/page-bar";
import { barGuessed, iphoneBar } from "../../src/ui/bar-size";

/** What each screen tells of its bar: where it ends, the window's top inset, how far it goes on under its buttons. */
const SCREENS: Record<string, [bar: number, top: number, under: number]> = {
  "an iPhone": [116, 62, 10],
  "an iPhone before iOS 26": [91, 47, 0],
  "an Android phone": [88, 24, 0],
  "a preview, which has no bar": [0, 62, 10],
  "an iPhone Duo closed or on its side": [24, 0, 10],
  "an iPhone Duo upright": [82, 82, 10],
};
const middle = ({ row }: ReturnType<typeof pageBarLines>) => row.top + row.height / 2;

describe("a page's own small title in the bar", () => {
  for (const [screen, told] of Object.entries(SCREENS)) {
    test(`${screen}: whole, in what the bar covers`, () => {
      const { covers, row } = pageBarLines(...told);
      expect(row.top).toBeGreaterThanOrEqual(0);
      expect(row.height).toBeGreaterThanOrEqual(44);
      expect(row.top + row.height).toBeLessThanOrEqual(covers);
    });
  }

  test("under the clock, or on an iPhone Duo upright beside it, on the line of the bar's buttons", () => {
    expect(middle(pageBarLines(116, 62, 10))).toBe(62 + 22);
    // The buttons of that one stand from 26 to 70 in any way it is held.
    expect(middle(pageBarLines(82, 82, 10))).toBe(48);
    expect(middle(pageBarLines(24, 0, 10))).toBe(48);
  });

  test("a page starts under the bar, and on its line where an iPhone Duo has nothing else there", () => {
    expect(pageBarLines(116, 62, 10).bar).toBe(116);
    const duo = pageBarLines(24, 0, 10);
    expect(duo.bar).toBeLessThan(duo.row.top);
  });

  test("under a bar of the app's, a closed iPhone Duo's page goes up whole with the line of its bar", () => {
    const sooner = 14;
    const was = pageBarLines(24, 0, 10);
    const now = pageBarLines(24 - sooner, 10, 10, sooner);
    expect([now.row.top - now.bar, now.covers - now.bar]).toEqual([was.row.top - was.bar, was.covers - was.bar]);
  });
});

describe("a page as it opens, before the system has told where its bar ends", () => {
  /** What the stack guesses first, then what the system says, under that top inset, in a window this wide. */
  const TOLD: [string, { inset: number; side: number; titled: boolean; guess: number; said: number }][] = [
    ["an iPhone", { inset: 62, side: 402, titled: false, guess: 116, said: 116 }],
    ["an iPhone with a home button, its clock hidden", { inset: 0, side: 375, titled: false, guess: 54, said: 54 }],
    ["an iPhone Duo closed, its title the page's", { inset: 0, side: 466, titled: false, guess: 54, said: 24 }],
    ["an iPhone Duo closed, its title the system's", { inset: 0, side: 466, titled: true, guess: 54, said: 82 }],
    ["an iPhone Duo on its side, the list put away", { inset: 0, side: 669, titled: false, guess: 32, said: 24 }],
    ["an iPhone Duo upright", { inset: 82, side: 669, titled: false, guess: 136, said: 82 }],
  ];
  test.each(TOLD)("%s: it is where it will be, and never moves", (_, { inset, side, titled, guess, said }) => {
    expect(iphoneBar(guess, inset, titled, side)).toBe(said);
    expect(iphoneBar(said, inset, titled, side)).toBe(said);
  });

  test("an iPhone that doesn't fold is never taken for a Duo: in a call it has no top inset either, nor lying down", () => {
    for (const side of [402, 440]) for (const guess of [54, 32]) expect(iphoneBar(guess, 0, false, side)).toBe(guess);
  });

  test.each([
    ["an iPhone", false, 54, true],
    ["an iPhone lying down", false, 32, true],
    ["an iPhone, told under a bar of the app's", false, 64, false],
    ["a closed iPhone Duo, told under one", false, 10, false],
    ["an iPad", true, 50, true],
    ["an iPad, told under one", true, 64, false],
  ])("what the stack takes the bar for isn't what it was told: %s", (_, pad, said, guessed) => {
    expect([barGuessed(said, 0, pad), barGuessed(said + 32, 32, pad)]).toEqual([guessed, guessed]);
  });

  test("where no stack has a bar there is none, on an iPhone Duo upright too", () => {
    expect(iphoneBar(0, 82, false, 669)).toBe(0);
  });
});
