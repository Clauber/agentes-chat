import { describe, expect, test } from "bun:test";
import { listRowAccessories } from "../src/ui/list-row";

describe("lists on each system", () => {
  test("a chevron is the iPhone's alone, and a hairline parts its rows only at the largest text", () => {
    const link = { fullWidth: false, chevron: true, divider: true };
    expect(listRowAccessories("ios", link)).toEqual({ showChevron: true, showDivider: false });
    expect(listRowAccessories("ios", { ...link, fullWidth: true })).toEqual({ showChevron: true, showDivider: true });
    for (const fullWidth of [false, true])
      expect(listRowAccessories("android", { ...link, fullWidth })).toEqual({ showChevron: false, showDivider: false });
  });
});
