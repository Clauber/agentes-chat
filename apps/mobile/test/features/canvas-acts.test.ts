import { describe, expect, test } from "bun:test";
import type { ShapeView } from "@agenteschat/live/canvas";
import {
  chosenSays,
  fieldOf,
  painted,
  paintOf,
  planeActs,
  thingActs,
  toneOf,
  tonesFor,
} from "../../src/features/live-files/canvas/acts";
import { canvasOf } from "../canvas-made";
import { translator } from "./fixtures";

const t = await translator("en");
const all = { count: 9, several: false, edits: true, asks: true };

const { view, thing } = canvasOf(
  {
    tents: { type: "note", text: "Tents by Friday", color: "pink" },
    blank: { type: "note" },
    fair: { type: "frame", name: "Fair" },
    unnamed: { type: "frame" },
    way: { type: "arrow", from: { x: 0, y: 0 }, to: { x: 90, y: 0 }, label: "then" },
    line: { type: "arrow", from: { x: 0, y: 0 }, to: { x: 90, y: 0 }, heads: { start: "none", end: "none" } },
    black: { type: "arrow", from: { x: 0, y: 0 }, to: { x: 90, y: 0 }, stroke: "#151514" },
    star: { type: "shape", kind: "star", text: "New", fill: "#FDF0B0" },
    photo: { type: "image", asset: "a", nw: 100, nh: 100 },
    turned: { type: "image", asset: "a", nw: 100, nh: 100, rot: 12 },
    fixed: { type: "note", text: "Rules", locked: true },
    days: { type: "note", text: "Friday\nSaturday" },
    failed: { type: "pending", request: "r1", index: 0, status: "failed" },
    page: { type: "html", artifact: "f1" },
    title: { type: "text", text: "Kits" },
    button: { type: "shape", text: "Buy" },
  },
  { "Kits page": ["title", "button"] },
);
const things = (...names: string[]) => names.map(thing);

describe("what may be done to what is on a canvas", () => {
  const acts = (names: string[], over: Partial<typeof all> = {}) => thingActs(things(...names), { ...all, ...over });

  test("what is one's own to change is written in, copied, put over or under the others", () => {
    expect(acts(["tents"])).toEqual([
      ["ask"],
      ["write", "copy", "duplicate", "several"],
      ["front", "back"],
      ["delete"],
    ]);
    expect(acts(["fair"])[1]).toEqual(["name", "duplicate", "several"]);
    expect(acts(["way"])[1]).toEqual(["label", "duplicate", "several"]);
    expect(acts(["photo"])).toEqual([
      ["ask", "variations"],
      ["crop", "duplicate", "several"],
      ["front", "back"],
      ["delete"],
    ]);
  });

  test("no menu has more than eight, so that each of them opens under the finger", () => {
    const most = view.list.flatMap((shape) => [[shape], [shape, thing("photo")]]);
    for (const shapes of most) expect(thingActs(shapes, all).flat().length).toBeLessThanOrEqual(8);
  });

  test("who only reads copies its words, opens its file and asks about it", () => {
    const reads = { edits: false };
    expect(acts(["tents"], reads)).toEqual([["ask"], ["copy", "several"]]);
    expect(acts(["page"], reads)).toEqual([["ask"], ["open", "several"]]);
    expect(acts(["photo"], { edits: false, asks: false })).toEqual([]);
    expect(planeActs({ edits: false, empty: true })).toEqual([["comment"]]);
  });

  test("what is locked is let go first, a turned picture isn't cut, a failed one is asked for again", () => {
    expect(acts(["fixed"]).flat()).not.toContain("front");
    expect(acts(["fixed"]).at(-1)).toEqual(["unlock", "delete"]);
    expect(acts(["turned"]).flat()).not.toContain("crop");
    expect(acts(["failed"])[1]).toEqual(["retry", "several"]);
  });
});

test("the glass says what is chosen and what it says, and what one may write where it says nothing yet", () => {
  const says = (names: string[], edits = true) => {
    const { over, shown, empty } = chosenSays(t, things(...names), view, edits) ?? {};
    return [over, empty ? `(${shown})` : shown];
  };
  expect(says(["tents"])).toEqual(["Note", "Tents by Friday"]);
  expect(says(["star"])).toEqual(["Star", "New"]);
  expect(says(["days"])).toEqual(["Note", "Friday Saturday"]);
  expect(says(["way"])).toEqual(["Arrow", "then"]);
  expect(says(["line"])).toEqual(["Line", "(Add a label)"]);
  expect(says(["unnamed"])).toEqual(["Frame", "(Frame name)"]);
  // Who only reads isn't told to write.
  expect(says(["blank"], false)).toEqual([null, "Note"]);
  expect(says(["tents", "photo"])).toEqual([null, "2 items"]);
  // An agent's screen goes by its name.
  expect(says(["title", "button"])).toEqual(["2 items", "Kits page"]);
  expect(chosenSays(t, [], view, true)).toBeNull();
});

test("who hears the place one writes in is told whose words they are", () => {
  const field = (name: string, as: "write" | "name" | "label") => t(fieldOf(thing(name), as));
  expect([field("tents", "write"), field("title", "write"), field("star", "write")]).toEqual([
    "Note text",
    "Text",
    "Shape label",
  ]);
  expect([field("fair", "name"), field("way", "label")]).toEqual(["Frame name", "Arrow label"]);
});

test("a note takes a paper, a form a fill, a line its ink, and a mix of them none", () => {
  const gets = (names: string[], tone: string | null) => {
    const shapes = things(...names);
    return [paintOf(shapes), toneOf(shapes[0] as ShapeView), painted(shapes[0] as ShapeView, tone)];
  };
  expect(gets(["tents", "blank"], "blue")).toEqual(["note", "pink", { color: "blue" }]);
  expect(gets(["star"], null)).toEqual(["fill", "#fdf0b0", { fill: null }]);
  expect(gets(["way"], "#e5484d")).toEqual(["line", null, { stroke: "#e5484d" }]);
  expect(paintOf(things("tents", "star"))).toBeNull();
  expect(paintOf(things("photo"))).toBeNull();
});

test("the colour a thing has is among those offered, black being the one a line comes with", () => {
  const offers = (...names: string[]) => tonesFor(things(...names)).map(({ tone }) => tone);
  for (const name of ["tents", "blank", "fair", "way", "black", "star", "button"])
    expect(offers(name)).toContain(toneOf(thing(name)));
  expect(toneOf(thing("black"))).toBeNull();
  // A form may have nothing in it, a section always has a ground.
  expect(offers("star")).toContain("none");
  expect(offers("star", "fair")).not.toContain("none");
  expect(offers("tents", "star")).toEqual([]);
  // Each has a name of its own for who hears it.
  const names = tonesFor(things("star")).map(({ name, among }) => [t(name), among && t(among)].join());
  expect(new Set(names).size).toBe(names.length);
});
