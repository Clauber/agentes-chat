import { expect, test } from "bun:test";
import { now, tell } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { openDeck, wordsStay } = await import("../slides");
const { press } = await import("../render");

/** Words several people write where the system moves the caret by itself its own way (`slides.tsx`). */
wordsStay();

test("a field opened from a menu has the keyboard up once the menu's own window is gone", async () => {
  await openDeck([{ title: "The plan" }], { at: 0 });
  await press("Add");
  await press("Text");
  expect([document.activeElement?.tagName, now.keyboard]).toEqual(["TEXTAREA", false]);
  tell("app focus");
  expect(now.keyboard).toBe(true);
});
