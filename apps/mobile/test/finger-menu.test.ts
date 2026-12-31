import { describe, expect, test } from "bun:test";
import "./native";

const { menuPlace } = await import("../src/ui/finger-menu");
const { takeTouch, touchLanded, touchTold } = await import("../src/ui/touched");
const { menuOf } = await import("../src/features/shared/picker-menu");
type Ask = Parameters<typeof menuOf>[0];

describe("where a menu grows from", () => {
  const finger = { x: 180, y: 320 };
  const under = { x: 158, y: 298, width: 44, height: 44 };
  test.each([
    ["a button: itself", { x: 300, y: 90, width: 44, height: 44 }, false, { x: 300, y: 90, width: 44, height: 44 }],
    [
      "a row: the value at its end",
      { x: 16, y: 300, width: 370, height: 54 },
      false,
      { x: 266, y: 300, width: 120, height: 54 },
    ],
    ["a row held: the finger", { x: 16, y: 300, width: 370, height: 54 }, true, under],
    ["a picture: the finger", { x: 16, y: 200, width: 180, height: 180 }, false, under],
  ])("%s", (_, part, held, place) => expect(menuPlace({ part, finger, held })).toEqual(place));

  // Compose hangs its menu from the place's start, else from its end, else against the screen's very edge.
  const held = (x: number) => {
    const at = menuPlace({ part: finger as never, finger: { x, y: 320 }, held: true }, 360);
    return [at.x, at.x + at.width];
  };
  test("on Android a held thing's menu has a place to end at before the screen does", () => {
    expect(held(12)).toEqual([8, 34]);
    expect(held(180)).toEqual([158, 352]);
    expect(held(300)).toEqual([278, 322]);
  });
});

describe("the press a menu answers", () => {
  const event = (part: string, at: object) => ({ currentTarget: { part }, nativeEvent: at }) as never;
  const landing = { identifier: 1, pageX: 10, pageY: 20 };

  test("it is the innermost part under the finger, once", () => {
    touchLanded(event("its ⋯", landing));
    touchLanded(event("the row", landing));
    expect(takeTouch()).toBeNull();
    touchLanded(event("its ⋯", landing));
    touchTold(event("its ⋯", landing));
    expect(takeTouch()).toMatchObject({ part: { part: "its ⋯" }, page: { x: 10, y: 20 }, told: { held: false } });
    expect(takeTouch()).toBeNull();
  });

  test("a press no finger made has no place, not even the last one's", () => {
    touchLanded(event("a row", landing));
    touchTold(event("another", {}));
    expect(takeTouch()).toBeNull();
  });
});

describe("what a choice opens as", () => {
  const two = [
    { key: "a", label: "Every day" },
    { key: "b", label: "Every week" },
  ];
  const many = Array.from({ length: 9 }, (_, i) => ({ key: String(i), label: `At ${i}` }));
  const rows = (ask: Partial<Ask>) =>
    menuOf({ title: "Repeats", options: two, ...ask }, (lead) =>
      !lead ? {} : lead.kind === "icon" ? { icon: lead.name } : null,
    );

  test("a few short ways: a menu, the one in effect marked, each group with its words", () => {
    expect(rows({ value: "b" })?.map((r) => [r.label, r.checked])).toEqual([
      ["Every day", false],
      ["Every week", true],
    ]);
    // Actions have none in effect.
    expect(rows({})?.map((r) => r.checked)).toEqual([undefined, undefined]);
    const mine = { key: "c", label: "Claude", section: "Yours" };
    expect(
      rows({ options: [mine, { key: "d", label: "Codex", section: "The team's" }] })?.map((r) => r.heading),
    ).toEqual(["Yours", "The team's"]);
  });

  test("another kind of action starts a group of its own, with no words over it", () => {
    const page = { key: "page", label: "View profile" };
    const archive = { key: "archive", label: "Archive agent", section: "" };
    const remove = { key: "delete", label: "Delete agent" };
    expect(rows({ options: [page, archive, remove] })?.map((r) => [r.label, r.starts, r.heading])).toEqual([
      ["View profile", true, undefined],
      ["Archive agent", true, undefined],
      ["Delete agent", false, undefined],
    ]);
  });

  test.each<[string, Partial<Ask>]>([
    ["a question of its own", { question: true }],
    ["a line to read first", { note: "It changes every one after it." }],
    ["a search", { search: true }],
    ["a switch under it", { toggle: { label: "For everyone", onChange: () => {} } }],
    ["more than a menu holds", { options: many }],
    ["a person's photo", { options: [{ key: "a", label: "Ana", leading: { kind: "person", userId: "ana" } }] }],
    ["a tree", { options: [{ key: "a", label: "Reports", depth: 1 }] }],
    ["a fact at a row's end", { options: [{ key: "a", label: "Claude", value: "88%" }] }],
    [
      "a sentence under a row",
      { options: [{ key: "a", label: "Always", sub: "Asks before anything that leaves the workspace." }] },
    ],
  ])("%s: the app's sheet", (_, ask) => expect(rows(ask)).toBeNull());
});
