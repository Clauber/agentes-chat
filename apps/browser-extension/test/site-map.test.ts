import { expect, test } from "bun:test";
import { controlKey, counted, learn, mapLines, ofInterface, type SiteMap, wayTo } from "../src/site-map";

const button = (label: string) => controlKey("button", label);
const steps = (row: string, many: number) => Array.from({ length: many }, (_, i) => button(`${row}, step ${i + 1}`));
/** Clicks as agents made them: what each showed. */
const from = (...clicks: [by: string, opens: string[]][]) =>
  clicks.reduce<SiteMap>((map, [by, opens]) => learn(map, { by, opens: counted(opens) }), {});

test("the way to a control goes through what opens it, one step at a time", () => {
  const map = from(
    [button("Notes"), [button("Bell"), ...steps("C5", 32)]],
    [button("Studio"), [button("Notes"), button("Swing")]],
  );
  const start = new Set([button("Studio"), button("Play")]);
  expect(wayTo(map, start, "C5, step 9")).toBe(button("Studio"));
  expect(wayTo(map, new Set([...start, button("Notes")]), "C5, step 9")).toBe(button("Notes"));
  expect(wayTo(map, start, "swing")).toBe(button("Studio"));
  // The row ends at 32, and nobody has seen a trumpet.
  expect(wayTo(map, start, "C5, step 33")).toBeUndefined();
  expect(wayTo(map, start, "Trumpet")).toBeUndefined();
});

test("of several that open the same, which one is the agent's to say", () => {
  const map = from([button("Clip one"), [button("Mute")]], [button("Clip two"), [button("Mute")]]);
  expect(wayTo(map, new Set([button("Clip one"), button("Clip two")]), "Mute")).toBeUndefined();
  expect(wayTo(map, new Set([button("Clip two")]), "Mute")).toBe(button("Clip two"));
});

test("two that open each other end the search", () => {
  const map = from([button("Back"), [button("Next")]], [button("Next"), [button("Back")]]);
  expect(wayTo(map, new Set([button("Play")]), "Next")).toBeUndefined();
});

test("an agent is told once what the page's controls hold, and never what is on the page already", () => {
  const map = from([button("Notes"), [button("Bell"), button("Play"), ...steps("C5", 32)]]);
  const present = new Set([button("Notes"), button("Play")]);
  const told = new Set<string>();
  expect(mapLines(map, present, told)).toEqual(['button "Notes" opens: button "Bell", "C5, step {1-32}"']);
  expect(mapLines(map, present, told)).toEqual([]);
});

test("a page's own names for what a control is take nothing from what is known of it", () => {
  const share = controlKey('button "menu', "Share");
  const map = from([share, [controlKey("menuitem button", "Copy link")]]);
  expect(mapLines(map, new Set([share]), new Set())).toEqual([
    'button menu "Share" opens: menuitem button "Copy link"',
  ]);
  expect(wayTo(map, new Set([share]), "Copy link")).toBe(share);
});

test("one of a row of items that was clicked tells what the others open", () => {
  const map = from([button("Select clip ondas.mp4"), [button("Trim")]]);
  const row = new Set(["praia", "rua"].map((clip) => button(`Select clip ${clip}.mp4`)));
  expect(mapLines(map, row, new Set())).toEqual(['button "Select clip …" opens: button "Trim"']);
});

test("what comes with a click that may add something is told, and never clicked for an agent", () => {
  const panel = [controlKey("text", "Title text"), button("Font")];
  const unsure = learn({}, { by: button("Add title"), opens: panel, adds: true });
  const present = new Set([button("Add title")]);
  expect(mapLines(unsure, present, new Set())).toEqual(['button "Add title" brings: text "Title text"; button "Font"']);
  expect(wayTo(unsure, present, "Font")).toBeUndefined();
  // Once the page says that it only shows it, that holds, whatever one click more looked like.
  const sure = learn(unsure, { by: button("Add title"), opens: panel });
  expect(wayTo(sure, present, "Font")).toBe(button("Add title"));
  expect(wayTo(learn(sure, { by: button("Add title"), opens: panel, adds: true }), present, "Font")).toBeDefined();
});

test("a table's rows, addresses and somebody's own words stay out of the map", () => {
  expect(counted(Array.from({ length: 742 }, (_, i) => button(`View ${i}`)))).toEqual([]);
  expect(counted([...steps("Kick", 16), button("Mute")])).toEqual([button("Kick, step {1-16}"), button("Mute")]);
  expect(ofInterface("button", "Mute")).toBe(true);
  expect(ofInterface("link", "Mute")).toBe(false);
  expect(ofInterface("button", "Write to ada@example.com")).toBe(false);
  expect(ofInterface("button", "Order 20481")).toBe(false);
});
