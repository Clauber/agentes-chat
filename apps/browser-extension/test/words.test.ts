import { expect, test } from "bun:test";

const world = globalThis as { document?: unknown };
world.document ??= { documentElement: {} };
// The words are the ones of the browser's own language.
Object.defineProperty(navigator, "language", { value: "en-US", configurable: true });
const { doing } = await import("../src/words");

test("what an agent does with an instrument is told by its bars, its tempo and the end of its part", () => {
  const told = (["5-8", "16", "all", "120 bpm", undefined] as const).map((on) => doing("play", "done", on));
  expect(told).toEqual([
    ...["Wrote bars 5-8", "Wrote bar 16", "Wrote the accompaniment"],
    ...["Changed the tempo to 120 bpm", "Stopped playing"],
  ]);
  // While it is at it, nobody knows which of them it is.
  expect(doing("play", "working")).toBe("Writing");
});
