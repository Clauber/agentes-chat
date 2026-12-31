/** A live file's words in the font they keep (ADR 0220 §8): a file is shown once with it, not once more as it comes. */
import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";

await import("../native");
/** The font files on their way to the phone, each until a test lets it come or fail. */
let onTheirWay: { file: string; comes: () => void; fails: () => void }[] = [];
mock.module("expo-font", () => ({
  loadAsync: (fonts: Record<string, { uri: string }>) =>
    new Promise<void>((comes, fails) => {
      const file = Object.values(fonts)[0]?.uri.split("/").at(-1) ?? "";
      onTheirWay.push({ file, comes, fails: () => fails(new Error("no network")) });
    }),
}));
const { openCanvas } = await import("../canvas");
const { caughtUp } = await import("../live");
const { openDeck } = await import("../slides");
const { words } = await import("../render");

const offline = globalThis.fetch;
/** A server with the regular and the bold file of every family. */
const fonts = async (input: string | URL | Request) => {
  const [, family] = /fonts\/([\w-]+)\/static/.exec(String(input)) ?? [];
  return Response.json({ files: { "400": `/${family}-400.ttf`, "700": `/${family}-700.ttf` } });
};
beforeEach(() => {
  onTheirWay = [];
  globalThis.fetch = Object.assign(fonts, { preconnect: () => {} });
});
afterAll(() => {
  globalThis.fetch = offline;
});
const come = (how: "comes" | "fails" = "comes") =>
  act(async () => {
    for (const file of onTheirWay.splice(0)) file[how]();
  });

const note = (font: string) => ({ type: "note", text: "Buy flour", style: { font } }) as const;

test("a canvas shows once its font is here", async () => {
  await openCanvas({ note: note("inter") });
  expect(onTheirWay.map(({ file }) => file)).toEqual(["inter-400.ttf"]);
  expect(words()).not.toContain("Buy flour");
  await come();
  expect(words()).toContain("Buy flour");
});

test("one that takes long is waited for only a moment", async () => {
  await openCanvas({ note: note("geist") });
  expect(words()).not.toContain("Buy flour");
  await caughtUp(700);
  expect(words()).toContain("Buy flour");
});

test("one that didn't get here holds nothing back, and is asked for again by the words themselves", async () => {
  await openCanvas({ note: note("outfit") });
  await come("fails");
  expect(words()).toContain("Buy flour");
  expect(onTheirWay.map(({ file }) => file)).toEqual(["outfit-400.ttf"]);
});

test("so does a presentation", async () => {
  await openDeck([{ title: "Kits for December", body: "Boxes and ribbons" }]);
  expect(onTheirWay.length).toBeGreaterThan(0);
  expect(words()).not.toContain("Kits for December");
  await come();
  expect(words()).toContain("Kits for December");
});
