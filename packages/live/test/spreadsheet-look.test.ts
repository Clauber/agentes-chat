import { describe, expect, test } from "bun:test";
import { contrastRatio } from "../src/colors";
import { type CellTheme, cellFill, cellInk, cellLine } from "../src/spreadsheet";

const LIGHT: CellTheme = { dark: false, cell: "#ffffff", ink: "#151514", danger: "#b42a20" };
const DARK: CellTheme = { dark: true, cell: "#000000", ink: "#f1f1f3", danger: "#f08a80" };

describe("a cell's colors as drawn", () => {
  test("a fill is the one chosen in the light theme and softer in the dark one", () => {
    expect(cellFill("#ffe699", LIGHT)).toBe("#ffe699");
    expect(cellFill("#ffe699", DARK)).toBe("#8c7f54");
    expect(cellFill("nope", DARK)).toBe("nope");
  });

  test("words keep the color they were given where it reads, and never vanish on what is behind them", () => {
    expect(cellInk({}, DARK)).toBe(DARK.ink);
    expect(cellInk({ color: "#c00000" }, LIGHT)).toBe("#c00000");
    // Black words of a white page.
    expect(cellInk({ color: "#000000" }, DARK)).toBe(DARK.ink);
    expect(cellInk({ color: "#ffffff" }, LIGHT)).toBe(LIGHT.ink);
    expect(cellInk({ fill: "#202020" }, LIGHT)).toBe("#f4f4f1");
    expect(cellInk({ color: "#fffffe", fill: "#ffffff" }, LIGHT)).toBe("#151514");
    // An error says so in red, whatever its cell asks for.
    expect(cellInk({ error: true, color: "#00aa00" }, DARK)).toBe(DARK.danger);
  });

  test("words with no color of their own read on every fill, in both themes", () => {
    for (const theme of [LIGHT, DARK])
      for (const fill of ["#ffff00", "#ffe699", "#c6efce", "#9dc3e6", "#808080", "#4472c4", "#c00000", "#000000"])
        expect(contrastRatio(cellInk({ fill }, theme), cellFill(fill, theme))).toBeGreaterThan(4);
  });

  test("a border drawn black stays in sight on the dark theme's cells", () => {
    expect(cellLine("#000000", LIGHT)).toBe("#000000");
    expect(cellLine("#000000", DARK)).toBe(DARK.ink);
    expect(cellLine("#4472c4", DARK)).toBe("#4472c4");
    expect(cellLine(undefined, LIGHT)).toBe(LIGHT.ink);
  });
});
