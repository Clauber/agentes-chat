import { expect, test } from "bun:test";
import { wordsAt } from "../../src/features/live-files/shared/laid-words";

/** How many pixels a point is on the Android phones there are, how large words are, and the zooms one looks at them. */
const PHONES = [1.5, 2, 2.625, 2.8125, 3, 3.5];
const SIZES = [14, 16, 18, 24, 40, 96];
const ZOOMS = [0.02, 0.133, 0.1875, 0.339, 0.809, 1, 1.37, 4];

test("on Android words are as wide against their box at any zoom, though a letter is a whole number of pixels", () => {
  for (const pixels of PHONES)
    for (const size of SIZES)
      for (const zoom of ZOOMS) {
        const at = wordsAt(size, zoom, "android", pixels);
        // What the system makes of the size it is told, against that size as the box is laid out.
        const letters = Math.ceil(Math.fround(Math.fround(size * at) * pixels));
        expect(letters / (size * at * pixels)).toBeCloseTo(1, 2);
      }
  // An iPhone takes any size: nothing is drawn at another than its own.
  expect(wordsAt(16, 0.133, "ios", 3)).toBe(0.133);
});
