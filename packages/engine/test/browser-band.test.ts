import { expect, test } from "bun:test";
import { keyboardLine, noteOf, readBars } from "@agenteschat/adapters/browser-music";
import { playLine } from "../src/browser/device-band";
import { openPageNow } from "../src/browser/open-page";
import type { ToolContext } from "../src/tools/types";

const IDS = ["d4", "a1", "e5", "b2", "c3"];
/** A piano from one of these notes to the other, as its page is read. */
function piano(from = "C1", to = "B7") {
  const [low = 0, high = 0] = [noteOf(from), noteOf(to)];
  const keys = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  return `Controls:\ne1 button "Save"\n\n${keyboardLine(keys)} Play it in time.`;
}
/** What each of a request is told to play, and the notes of its example. */
const parts = (page: string, team = IDS) =>
  team.map((id) => {
    const others = team.filter((one) => one !== id).map((one) => ({ id: one, name: one, role: "" }));
    const said = playLine(page, id, { team: others });
    const [, line] = /play (all: .*?)(?:\.$|\. )/.exec(said) ?? [];
    const read = line === undefined ? undefined : readBars(line);
    if (typeof read === "string") throw new Error(read);
    const tones = read?.bars.flat().flatMap(({ tones = [] }) => tones) ?? [];
    return { said, all: read?.all, octaves: tones.map(({ octave }) => octave), notes: tones.map(({ of }) => of) };
  });

test("of those asked to play together one has the tune, and each of the others goes along in an octave of its own", () => {
  const all = parts(piano());
  const [tune, ...rest] = all.filter(({ said }) => said.includes("yours is the tune"));
  expect(rest).toEqual([]);
  expect(tune?.all).toBeUndefined();
  const others = all.filter((one) => one !== tune);
  expect(others.map(({ all }) => all)).toEqual([true, true, true, true]);
  expect(others.map(({ octaves }) => octaves[0]).sort()).toEqual([2, 3, 4, 7]);
  // Whoever wrote the request's team down for each of them, and in whatever order.
  expect(parts(piano(), [...IDS].reverse()).reverse()).toEqual(all);
});

test("two are the two hands of a pianist, and one alone has both", () => {
  const two = parts(piano(), ["a1", "b2"]);
  expect(two.map(({ all = false }) => all)).toEqual([false, true]);
  expect(two[1]?.notes).toEqual(["R", "X", "V", "X"]);
  const [alone] = parts(piano(), ["a1"]);
  expect(alone?.said).toContain("both hands");
  expect(alone?.notes).toEqual(["R", "X", "V", "X"]);
});

test("nobody is sent to an octave that the keyboard hasn't whole", () => {
  for (const { octaves } of parts(piano("C3", "B5"))) for (const at of octaves) expect([3, 4, 5]).toContain(at);
  for (const { octaves } of parts(piano("F3", "E5"))) for (const at of octaves) expect(at).toBe(4);
});

test("a request sent beside an instrument opens with the page and who plays what, and beside any other page with the page alone", async () => {
  const opens = async (content: string) =>
    await openPageNow(
      { invoke: async () => ({ type: "result", output: { content } }) as never },
      { runId: "run", agentId: "a1" } as ToolContext,
      { pages: [{ url: "https://example.com/piano", title: "Piano", tab: "a1b2c3d4" }], team: [{ id: "b2" }] },
      async () => true,
    );
  const beside = await opens(piano());
  expect(beside.indexOf("# When you play it")).toBeGreaterThan(beside.indexOf('e1 button "Save"'));
  expect(await opens('Controls:\ne1 button "Save"')).toEndWith('e1 button "Save"');
});
