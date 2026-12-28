import { describe, expect, test } from "bun:test";
import { contrastRatio } from "../src/lib/nav";
import { appColors, pageColors, sheetColors } from "../src/ui/palette";

describe("a screen's paper and a sheet's", () => {
  test("a soft card stands off the page and what is in it off the card, on a screen and in a sheet", () => {
    const flat: string[] = [];
    for (const scheme of ["light", "dark"] as const)
      for (const [place, make] of [
        ["screen", pageColors],
        ["sheet", sheetColors],
      ] as const) {
        const c = make(appColors(scheme), scheme);
        for (const [what, on, behind] of [
          ["a card on the page", c.raised, c.bg],
          ["a well in a card", c.sunken, c.raised],
          ["a plate on a card", c.lift, c.raised],
          ["a bubble on the page", c.bubble, c.bg],
        ] as const)
          if (contrastRatio(on, behind) < 1.05) flat.push(`${scheme} ${place}: ${what}`);
      }
    expect(flat).toEqual([]);
  });

  test("in dark a sheet stands a step above the screen behind it", () => {
    const screen = pageColors(appColors("dark"), "dark");
    const sheet = sheetColors(screen, "dark");
    expect(contrastRatio(sheet.bg, screen.bg)).toBeGreaterThan(1.1);
    expect(contrastRatio(sheet.bg, screen.raised)).toBeGreaterThan(1.05);
    // Android's opaque round buttons don't vanish into it.
    expect(contrastRatio(sheet.glassSolid, sheet.bg)).toBeGreaterThan(1.1);
  });
});
