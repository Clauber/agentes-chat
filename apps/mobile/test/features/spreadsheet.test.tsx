import { describe, expect, test } from "bun:test";
import { SYSTEM } from "@agenteschat/live";
import { deleteRows, deleteSheet, insertRows, parseA1Range, sheetLocale } from "@agenteschat/live/spreadsheet";
import type { SharedValue } from "react-native-reanimated";
import { act, within } from "../../../../packages/ui/node_modules/@testing-library/react";
import type { GridBox, Point } from "../../src/features/live-files/spreadsheet/grid-view";
import type { SheetCamera } from "../../src/features/live-files/spreadsheet/sheet-camera";
import { asKeysGo, caughtUp, hand } from "../live";
import { animate, given, leaveMenu, screenFirst, spokenActions, tell } from "../native";
import { asked, controls, field, leave, on, phone, press, pressable, seedState, settle, type, words } from "../render";
import {
  cellsAreWritten,
  cellsOf,
  change,
  handleAt,
  hold,
  JOAO,
  me,
  openSheets,
  PRICES,
  type Sheets,
  slide,
  standsAt,
  stretch,
  tap,
  theirs,
} from "../sheet";

const { revealOnOpen } = await import("../../src/features/live-files/talk/store");
const { dataGridSource, liveGridLayout } = await import("../../src/features/live-files/spreadsheet/model");
const { idsAt } = await import("../../src/features/live-files/spreadsheet/selection");
const { axesOf, brings, comesBack } = await import("../../src/features/live-files/spreadsheet/sheet-camera");

cellsAreWritten();

/** The file as it opens, the first sheet as it is after a change, the other as it was. */
const PLAIN = { "Prices 100x26": PRICES.Prices, "Costs 100x26": [] };
const prices = (rows: string[], size = "100x26") => ({ [`Prices ${size}`]: rows, "Costs 100x26": [] });

/** The sheet in sight, by the name marked among them. */
const inSight = () => document.querySelector("[role=tab][aria-selected=true]")?.textContent;

/** João looks at one of the sheets, at those cells of it. */
function at(page: Sheets, sheet: number, ...cells: [string, string] | []) {
  const id = page.ids[sheet] ?? "";
  const [from, to] = cells.map((name) => {
    const cell = parseA1Range(name);
    return cell && idsAt(liveGridLayout(page.doc(), id), { row: cell.r1, col: cell.c1 });
  });
  const sel = from && to ? { sheet: { sheet: id, r1: from.row, c1: from.col, r2: to.row, c2: to.col } } : undefined;
  return page.here(JOAO, { mode: "viewing", at: { sheet: id }, ...(sel ? { sel } : {}) });
}

const lines = async (names: string[]) => {
  for (const name of names) await press(name);
};
/** By a hold on a cell, a column's letter or a row's number. */
const holding =
  (at: string, ...names: string[]) =>
  async (page: Sheets) => {
    await hold(page, at);
    await lines(names);
  };
/** By the ⋯ beside what the glass says of the cell. */
const inGlass =
  (at: string, ...names: string[]) =>
  async (page: Sheets) => {
    await tap(page, at);
    await press(`More actions for ${at}`);
    await lines(names);
  };
const inBar =
  (...names: string[]) =>
  () =>
    lines(["More options", ...names]);

describe("what is done to its cells and its sheets reaches everyone, and Undo takes it back", () => {
  test.each([
    ["Paste", holding("A1", "Paste"), prices(["Bread 2", "Tea 4", "Fig 3"])],
    ["Clear", inGlass("A1", "Clear"), prices(["- 2", "Tea 4", "Fig 3"])],
    [
      "Insert a row above",
      inGlass("A1", "Rows and columns", "Insert a row above"),
      prices(["", "Jam 2", "Tea 4", "Fig 3"], "101x26"),
    ],
    ["Insert a row below", holding("1", "Insert a row below"), prices(["Jam 2", "", "Tea 4", "Fig 3"], "101x26")],
    [
      "Insert a column to the left",
      holding("B", "Insert a column to the left"),
      prices(["Jam - 2", "Tea - 4", "Fig - 3"], "100x27"),
    ],
    [
      "Insert a column to the right",
      inGlass("B2", "Rows and columns", "Insert a column to the right"),
      prices(["Jam 2", "Tea 4", "Fig 3"], "100x27"),
    ],
    ["Sort A to Z", holding("A1", "Sort", "Sort A to Z"), prices(["Fig 3", "Jam 2", "Tea 4"])],
    ["Sort Z to A", holding("B", "Sort", "Sort Z to A"), prices(["Tea 4", "Fig 3", "Jam 2"])],
    ["Delete the row", holding("2", "Delete the row"), prices(["Jam 2", "Fig 3"], "99x26")],
    ["Delete the column", inGlass("A1", "Rows and columns", "Delete the column"), prices(["2", "4", "3"], "100x25")],
    ["New sheet", inBar("New sheet"), { ...PLAIN, "Sheet 3 100x26": [] }],
    [
      "Duplicate sheet",
      inBar("Duplicate sheet"),
      { "Prices 100x26": PRICES.Prices, "Prices (copy) 100x26": PRICES.Prices, "Costs 100x26": [] },
    ],
    ["Delete sheet", inBar("Delete sheet", "Delete sheet"), { "Costs 100x26": [] }],
  ])("%s", async (_name, does, after) => {
    const page = await openSheets(PRICES);
    phone.copied.push("Bread");
    await does(page);
    await caughtUp();
    expect(theirs(page)).toEqual(after);
    await inBar("Undo")();
    await caughtUp();
    expect(theirs(page)).toEqual(PLAIN);
  });
});

describe("what is chosen on it", () => {
  test("a cell copied over several fills them, each with its own row's formula", async () => {
    const page = await openSheets({ Prices: ["2 =A1*10", "4", "3"], Costs: [] });
    await holding("B1", "Copy")(page);
    expect(phone.copied).toEqual(["20"]);
    await tap(page, "B2");
    await stretch(page, "B2", "B3");
    await press("More actions for B2:B3");
    await press("Paste");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["2 =A1*10", "4 =A2*10", "3 =A3*10"]);
    expect(words()).toContain("Sum 70");
  });

  test("sorting takes each row whole, by a column's letter too, between the columns' names and their total", async () => {
    const total = "Total =SUM(B2:B4)";
    const page = await openSheets({ Prices: ["Item Price", ...PRICES.Prices, total], Costs: [] });
    await holding("B", "Sort", "Sort Z to A")(page);
    await caughtUp();
    expect(cellsOf(page)).toEqual(["Item Price", "Tea 4", "Fig 3", "Jam 2", total]);
    await holding("A2", "Sort", "Sort A to Z")(page);
    await caughtUp();
    expect(cellsOf(page)).toEqual(["Item Price", "Fig 3", "Jam 2", "Tea 4", total]);
  });

  test("several come to a sum, an average and a count, and a tap on the page's head lets them go", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "B1");
    await stretch(page, "B1", "B3");
    expect(words()).toContain("B1:B3 · Average 3 · Count 3");
    expect(words()).toContain("Sum 9");
    // Writing is one cell's.
    expect(controls()).not.toContain("Edit");
    await tap(page, "2");
    expect(words()).toContain("Row 2 · Average 4 · Count 2");
    await press(on().getAllByText("December menu")[0] as HTMLElement);
    expect(controls()).toEqual(["Share", "More options", "Prices", "Costs", "Ask Ada for a change"]);
  });

  test("it stays on its cells whatever others put in before them, and so does what one is about to do", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A2");
    change(page, (doc, sheet) => insertRows(doc, sheet, 0, 1, SYSTEM));
    await caughtUp();
    expect(controls()).toContain("A3, Tea");
    await press("More actions for A3");
    change(page, (doc, sheet) => insertRows(doc, sheet, 0, 1, SYSTEM));
    await caughtUp();
    await press("Clear");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["", "", "Jam 2", "- 4", "Fig 3"]);
  });
});

describe("a finger that goes over it", () => {
  test("a finger that rests before it lifts leaves it there, and one that doesn't throws it on", async () => {
    const page = await openSheets(PRICES);
    const up = { x: 0, y: -84 };
    await slide({ x: 200, y: 300 }, up, { speed: { x: 0, y: -1000 }, rests: 150 });
    await tap(page, "A1");
    expect(controls()).toContain("A3, Fig");
    await slide({ x: 200, y: 300 }, up, { speed: { x: 0, y: -1000 } });
    await tap(page, "A1");
    // 84 points and some 500 more: rows of 42.
    expect(controls()).toContain("A17, Empty");
  });

  test("from an iPhone's very edge it goes back, and up and down it takes the sheet along as from anywhere", async () => {
    const page = await openSheets(PRICES);
    expect(await slide({ x: 3, y: 300 }, { x: 180, y: 10 })).toBe(false);
    expect(await slide({ x: 3, y: 300 }, { x: 10, y: -84 })).toBe(true);
    await tap(page, "A1");
    expect(controls()).toContain("A3, Fig");
    expect(await slide({ x: 40, y: 300 }, { x: 180, y: 10 })).toBe(true);
  });
});

describe("rows others put in", () => {
  /** How far each moves as two rows come in there: first on the screen, then as the UI thread hears of them too. */
  async function moves(page: Sheets, at: number, ...what: string[]) {
    const was = what.map(standsAt);
    const by = () => what.map((one, i) => standsAt(one) - (was[i] ?? 0));
    const hears = screenFirst();
    change(page, (doc, sheet) => insertRows(doc, sheet, at, 2, SYSTEM));
    await caughtUp();
    const drawn = by();
    await act(async () => {
      hears();
      animate();
    });
    return { drawn, after: by() };
  }

  test("over what one reads never move it, nor whoever is on it, not for a frame", async () => {
    const page = await openSheets({ Prices: Array.from({ length: 60 }, (_, i) => `Item${i} ${i}`), Costs: [] });
    await at(page, 0, "A14", "A14");
    await slide({ x: 200, y: 600 }, { x: 0, y: -400 });
    await act(async () => animate());
    expect(await moves(page, 3, "Item12", "J")).toEqual({ drawn: [0, 0], after: [0, 0] });
    // In sight they show, and what is under them goes down.
    expect(await moves(page, 15, "Item12", "Item14")).toEqual({ drawn: [0, 84], after: [0, 84] });
  });

  test("take what is chosen under them along whole, its round handle in the very same frame", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A3");
    expect(handleAt(page, "A3")).toBe(true);
    const hears = screenFirst();
    change(page, (doc, sheet) => insertRows(doc, sheet, 0, 2, SYSTEM));
    await caughtUp();
    expect([handleAt(page, "A3"), handleAt(page, "A5")]).toEqual([false, true]);
    await act(async () => hears());
    expect(handleAt(page, "A5")).toBe(true);
  });

  test("at the sheet's start show, but never move the cell one writes in from under one's eyes", async () => {
    const page = await openSheets(PRICES);
    expect(await moves(page, 0, "Fig")).toEqual({ drawn: [84], after: [84] });
    await tap(page, "A4");
    await press("Edit");
    expect(await moves(page, 0, "Fig")).toEqual({ drawn: [0], after: [0] });
    expect(words()).toContain("A6");
  });
});

describe("the camera of a sheet", () => {
  /** One that stands at `y`, under a page of `lead` points, with a cell being written or not. `went`: where it was sent. */
  function cameraAt(y: number, { lead = 0, writes = null }: { lead?: number; writes?: GridBox | null } = {}) {
    const went: number[] = [];
    const at = <T,>(value: T, set?: (next: T) => void) =>
      ({ get: () => value, set: set ?? (() => {}) }) as SharedValue<T>;
    const { layout } = dataGridSource({ name: "", rows: 100, cols: 9, cells: [] }, sheetLocale("en"), "rows");
    const none = { x: 0, y: 0 };
    const camera: SheetCamera = {
      ...{ x: at(0), y: at(y, (to) => void went.push(to)), s: at(1), laid: at(1), axes: at(axesOf(layout)) },
      ...{
        size: at({ width: 390, height: 600 }),
        lead: at(lead),
        foot: at(0),
        drop: at(0),
        rest: at<Point | null>(null),
      },
      ...{ moved: at(0), held: at(writes), shift: none, shifted: at(none) },
    };
    return { camera, went };
  }
  const CELL = { r1: 2, c1: 0, r2: 2, c2: 0 };

  test("isn't stopped on its way to a cell by the end of the touch that chose it, and comes back from past its end", () => {
    const inside = cameraAt(300);
    comesBack(inside.camera);
    expect(inside.went).toEqual([]);
    const past = cameraAt(-60);
    comesBack(past.camera);
    expect(past.went).toHaveLength(1);
  });

  test("leaves the page over the letters where it is for a cell in sight, and takes it away for one being written", () => {
    const seen = cameraAt(-140, { lead: 140 });
    brings(seen.camera, CELL);
    expect(seen.went).toEqual([]);
    const written = cameraAt(-140, { lead: 140, writes: CELL });
    brings(written.camera, CELL);
    expect(written.went).toEqual([0]);
  });
});

describe("writing in a cell", () => {
  test("what one typed and never confirmed goes in as one leaves the page, and the × leaves the cell as it was", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A1");
    await press("Edit");
    await hand.type("s");
    await press("Leave it as it was");
    await caughtUp();
    expect(cellsOf(page)).toEqual(PRICES.Prices);
    await press("A1, Jam");
    await hand.type("s");
    act(leave);
    await caughtUp();
    expect(cellsOf(page)).toEqual(["Jams 2", "Tea 4", "Fig 3"]);
  });

  test("the keyboard goes first, and the sheet changes once the glass is on its way down with it", async () => {
    const page = await openSheets(PRICES);
    const sees = () => ({ writes: controls().includes("Done"), cells: cellsOf(page) });
    await tap(page, "A1");
    await press("Edit");
    await hand.type("s");
    expect(await asKeysGo(() => press("Done"), sees)).toEqual({ writes: true, cells: PRICES.Prices });
    expect(sees()).toEqual({ writes: false, cells: ["Jams 2", "Tea 4", "Fig 3"] });
    // By a touch elsewhere on it too, which is then answered.
    await press("Edit");
    await hand.type("!");
    expect(await asKeysGo(() => tap(page, "B"), sees)).toMatchObject({ writes: true });
    expect(sees()).toEqual({ writes: false, cells: ["Jams! 2", "Tea 4", "Fig 3"] });
    expect(controls()).toContain("More actions for Column B");
  });

  test("rows others put in over it leave one writing in the same cell", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A2");
    await press("Edit");
    change(page, (doc, sheet) => insertRows(doc, sheet, 0, 2, SYSTEM));
    await caughtUp();
    expect(hand.shown).toBe("Tea|");
    expect(words()).toContain("A4");
    await hand.type("s");
    await press("Done");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["", "", "Jam 2", "Teas 4", "Fig 3"]);
  });

  test("a row that comes in as one confirms, before it is drawn, sends no words to another cell", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A2");
    await press("Edit");
    await hand.type("s");
    const writes = document.activeElement;
    await act(async () => {
      page.server.edit(page.id, (doc) => insertRows(doc, page.ids[0] ?? "", 0, 1, SYSTEM));
      await page.server.settle();
      if (writes) given.get(writes)?.onSubmitEditing({ nativeEvent: {} });
    });
    expect(hand.shown).toBe("Fig|");
    await press("Done");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["", "Jam 2", "Teas 4", "Fig 3"]);
  });

  test("the row of the cell one writes in taken out by someone else ends it, and it is said", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "A2");
    await press("Edit");
    await hand.type("s");
    change(page, (doc, sheet) => deleteRows(doc, sheet, 1, 1, SYSTEM));
    await caughtUp();
    expect(controls()).not.toContain("Done");
    expect(words()).toContain("Someone just deleted that");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["Jam 2", "Fig 3"]);
  });

  test("what one goes on to from it, but for another cell, writes what was typed and ends it", async () => {
    const page = await openSheets(PRICES);
    const typed = async (at: string, text: string) => {
      await tap(page, at);
      await press("Edit");
      await hand.type(text);
    };
    const ended = async (at: string, words: string) => {
      expect(controls()).not.toContain("Done");
      await caughtUp();
      const { r1 = 0, c1 = 0 } = parseA1Range(at) ?? {};
      expect(cellsOf(page)?.[r1]?.split(" ")[c1]).toBe(words);
    };
    // Its column by its letter, another cell's menu, the names of the sheets and what the bar does with them.
    await typed("A1", "s");
    await tap(page, "B");
    await ended("A1", "Jams");
    expect(controls()).toContain("More actions for Column B");
    await typed("A2", "s");
    await hold(page, "A1");
    await ended("A2", "Teas");
    await press("Clear");
    await typed("A3", "s");
    await press("Costs", { hold: 500 });
    await ended("A3", "Figs");
    await act(async () => leaveMenu());
    await typed("B1", "0");
    await press("Costs");
    await ended("B1", "20");
    await press("Prices");
    await typed("B2", "0");
    await inBar("New sheet")();
    await ended("B2", "40");
    expect(theirs(page)).toEqual({ ...prices(["- 20", "Teas 40", "Figs 3"]), "Sheet 3 100x26": [] });
  });
});

describe("its sheets, by name", () => {
  test("each comes back with what was chosen on it", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "B2");
    await press("Costs");
    expect(controls()).toContain("Ask Ada for a change");
    await press("Prices");
    expect(controls()).toContain("B2, 4");
  });

  test("a hold on one's name offers what may be done to it, and a name already taken is refused in words", async () => {
    const page = await openSheets(PRICES);
    await press("Costs", { hold: 500 });
    expect(controls()).toEqual(["Rename", "Duplicate", "Delete"]);
    await press("Rename");
    const name = async (typed: string) => {
      await type("Rename sheet", typed);
      await press("Save");
      await caughtUp();
    };
    await name("Prices");
    expect(words()).toContain("There's already a sheet with that name");
    expect(field("Rename sheet").value).toBe("Prices");
    await name("Rent");
    expect(Object.keys(theirs(page))).toEqual(["Prices 100x26", "Rent 100x26"]);
    expect(pressable("Save")).toBeNull();
  });

  test("a copy comes in sight, a second one too, and once it is deleted the one beside it does", async () => {
    const page = await openSheets(PRICES);
    await inBar("Duplicate sheet")();
    await press("Prices");
    await inBar("Duplicate sheet")();
    await caughtUp();
    expect(Object.keys(theirs(page))).toHaveLength(4);
    expect(inSight()).toBe("Prices (copy) (2)");
    await inBar("Delete sheet", "Delete sheet")();
    await caughtUp();
    expect(Object.keys(theirs(page))).toEqual(["Prices 100x26", "Prices (copy) 100x26", "Costs 100x26"]);
    expect(inSight()).toBe("Prices (copy)");
  });

  test("the one in sight taken out by someone else gives way to another, and what was typed there is let go of", async () => {
    const page = await openSheets(PRICES);
    await press("Costs");
    await tap(page, "A1", 1);
    await press("Edit");
    await hand.type("Rent");
    change(page, (doc, sheet) => deleteSheet(doc, sheet, SYSTEM), 1);
    await caughtUp();
    expect(controls()).toEqual(["Share", "More options", "Ask Ada for a change"]);
    expect(words()).toContain("Jam");
    expect(words()).toContain("Someone just deleted that");
    expect(theirs(page)).toEqual({ "Prices 100x26": PRICES.Prices });
  });
});

describe("with others in it", () => {
  test("they hear which sheet one looks at, what is chosen there, and that one writes", async () => {
    const page = await openSheets(PRICES);
    const [prices, costs] = page.ids;
    const cell = (name: string) => {
      const one = parseA1Range(name);
      const ids = one && idsAt(liveGridLayout(page.doc(), prices ?? ""), { row: one.r1, col: one.c1 });
      return ids ?? { row: "", col: "" };
    };
    const [from, to] = [cell("A1"), cell("B2")];
    await tap(page, "A1");
    await stretch(page, "A1", "B2");
    await caughtUp();
    expect(me(page)).toMatchObject({
      mode: "viewing",
      at: { sheet: prices },
      sel: { sheet: { sheet: prices, r1: from.row, c1: from.col, r2: to.row, c2: to.col } },
    });
    await tap(page, "A1");
    await press("Edit");
    await caughtUp();
    expect(me(page)).toMatchObject({ mode: "editing", sel: { sheet: { r2: from.row, c2: from.col, editing: true } } });
    await press("Costs");
    await caughtUp();
    expect(me(page)).toMatchObject({ mode: "viewing", at: { sheet: costs } });
    expect(me(page)?.sel).toBeUndefined();
  });

  test("whoever one follows takes one to their sheet and their cells, until one goes on by oneself", async () => {
    const page = await openSheets(PRICES);
    await at(page, 1, "C2", "C4");
    const follows = async () => {
      await press("João is here, Follow");
      await caughtUp();
      expect(words()).toContain("Following João");
    };
    await follows();
    expect(inSight()).toBe("Costs");
    await at(page, 0);
    expect(inSight()).toBe("Prices");
    await tap(page, "A1");
    expect(words()).not.toContain("Following João");
    await at(page, 1);
    expect(inSight()).toBe("Prices");
    await follows();
    await press("Prices");
    expect(words()).not.toContain("Following João");
  });

  test("a message about some cells brings them, chosen, once the page has slid in", async () => {
    const page = await openSheets(PRICES);
    await act(async () => revealOnOpen(page.id, { label: "Costs!B2:C3", sheet: page.ids[1] ?? "", range: "B2:C3" }));
    await caughtUp(1000);
    expect(inSight()).toBe("Costs");
    expect(controls()).toContain("More actions for B2:C3");
  });

  test.each([
    ["what is chosen", { label: "Prices!B1:B3", sheet: 0, range: "B1:B3" }],
    ["the sheet in sight", { label: "Costs", sheet: 1 }],
  ])("the agent is asked about %s", async (_what, { sheet, ...about }) => {
    const state = seedState();
    const talk = { channelId: "talk", rootId: "root", count: 0, lastAt: null, participants: [], working: false };
    const page = await openSheets(PRICES, { state, file: { conversation: talk } });
    if (sheet) await press("Costs");
    else {
      await tap(page, "B1");
      await stretch(page, "B1", "B3");
    }
    await press("Ask Ada for a change");
    await type("Ask Ada for a change", "In euros");
    await press("Send");
    const [, , post] = asked(state, "chat.post")[0] ?? [];
    expect(post).toMatchObject({
      liveRef: { artifactId: page.id, selection: { ...about, sheet: page.ids[sheet] ?? "" } },
    });
  });
});

describe("for who only reads it", () => {
  test("nothing in it can be changed, and all of a cell's words can be read", async () => {
    const page = await openSheets({ Prices: ["Jam =2+3", "Tea 4"], Costs: [] }, { mode: "view" });
    expect(words()).toContain("Read-only");
    await tap(page, "B1");
    await tap(page, "B1");
    // A second tap writes in nothing.
    expect(controls()).not.toContain("Done");
    expect(controls()).not.toContain("Edit");
    await press("B1 · =2+3, 5");
    expect(within(document.querySelector("[role=dialog]") as HTMLElement).getByText("=2+3")).toBeTruthy();
    await press("Close");
    await hold(page, "A1");
    expect(controls()).toEqual(["Ask Ada", "Copy"]);
    await press("Copy");
    expect(phone.copied).toEqual(["Jam"]);
    await press("Costs", { hold: 500 });
    expect(controls()).not.toContain("Rename");
    await press("More options");
    expect(controls()).not.toContain("New sheet");
  });
});

test("a screen reader goes through its cells as one value, writes in one and opens its menu", async () => {
  const page = await openSheets(PRICES);
  const cells = () => document.querySelector("[role=slider]");
  expect(cells()).toBeNull();
  await act(async () => tell("screenReaderChanged", true));
  const does = async (action: string) => {
    const el = cells();
    await act(async () => el && spokenActions.get(el)?.run(action));
    await settle();
    return cells()?.getAttribute("aria-valuetext");
  };
  await does("increment");
  await does("Next column");
  expect(await does("increment")).toBe("B2, 4");
  await does("decrement");
  expect(await does("Previous column")).toBe("A1, Jam");
  // An iPhone's reader says by itself only what the swipe up or down changes.
  expect(phone.said).toEqual(["B1, 2", "A1, Jam"]);
  await does("activate");
  await hand.type("s");
  await press("Done");
  await caughtUp();
  expect(cellsOf(page)).toEqual(["Jams 2", "Tea 4", "Fig 3"]);
  await does("More options");
  expect(controls()).toContain("Clear");
  await act(async () => tell("screenReaderChanged", false));
});
