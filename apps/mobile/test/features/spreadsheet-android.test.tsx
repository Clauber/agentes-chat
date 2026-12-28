import { expect, test } from "bun:test";

// Before anything of the app loads: some of it asks once which phone it is on.
await import("../native");
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { cellsAreWritten, openSheets, PRICES, tap } = await import("../sheet");
const { on } = await import("../render");

/** Words the app changes as one writes them, where the system moves the caret by itself its own way (`sheet.tsx`). */
cellsAreWritten();

test("a finger that takes the end of a cell, at the screen's side, isn't on its way back", async () => {
  const page = await openSheets(PRICES);
  await tap(page, "B2");
  expect(on().queryAllByTestId("edge-grip")).toHaveLength(1);
});
