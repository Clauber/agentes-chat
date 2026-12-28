import { describe, expect, test } from "bun:test";
import { listRowAccessories } from "../src/ui/list-row";
import { shiftOf } from "../src/ui/reorder";

describe("lists on each system", () => {
  test("only full-title links move their faces above the words, keeping each system's marks", () => {
    for (const os of ["android", "ios"] as const) {
      for (const fullWidth of [false, true]) {
        const link = { fullWidth, titleLines: 0, chevron: true, divider: true };
        // The air between two faces parts the rows: a hairline comes back only at the iPhone's largest text.
        const marks = { showChevron: os === "ios", showDivider: os === "ios" && fullWidth };
        expect(listRowAccessories(os, link)).toEqual({ ...marks, separate: fullWidth });
        expect(listRowAccessories(os, { ...link, titleLines: 1 })).toEqual({ ...marks, separate: false });
        expect(listRowAccessories(os, { ...link, chevron: false, divider: false })).toEqual({
          separate: false,
          showChevron: false,
          showDivider: false,
        });
      }
    }
  });

  test("while a row is dragged, the ones it passed step into its place, each place taken once", () => {
    const slots = (count: number, from: number, to: number) =>
      Array.from({ length: count }, (_, i) => (i === from ? to : i + shiftOf(i, from, to, 1)));
    expect(slots(4, -1, -1)).toEqual([0, 1, 2, 3]);
    expect(slots(4, 1, 1)).toEqual([0, 1, 2, 3]);
    expect(slots(4, 0, 2)).toEqual([2, 0, 1, 3]);
    expect(slots(4, 3, 1)).toEqual([0, 2, 3, 1]);
  });
});
