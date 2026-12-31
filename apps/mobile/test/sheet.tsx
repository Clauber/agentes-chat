/**
 * A spreadsheet on the phone (ADR 0196 §9, ADR 0339), drawn on a live server with the other people and agents in it, for
 * the tests that go around its cells and write in them. A file that imports it follows `render.tsx`'s rules.
 */
import { expect, test } from "bun:test";
import { initLiveDoc, type PeerState, SYSTEM } from "@agenteschat/live";
import {
  addSheet,
  parseA1Range,
  SheetEngine,
  setValues,
  sheetIds,
  sheetLocale,
  sheetName,
} from "@agenteschat/live/spreadsheet";
import * as Y from "yjs";
import { act, fireEvent } from "../../../packages/ui/node_modules/@testing-library/react";
import { caughtUp, drag, hand, openLive } from "./live";
import { animate, longPresses, pans, phone, pinches, styleOf, taps } from "./native";
import { controls, on, press, settle, words } from "./render";

const { SpreadsheetScreen } = await import("../src/features/live-files/spreadsheet/SpreadsheetScreen");
const { commitCell } = await import("../src/features/live-files/spreadsheet/edit");
const { HEADER_H, rowHeaderWidth } = await import("../src/features/live-files/spreadsheet/grid-view");
const { liveGridLayout } = await import("../src/features/live-files/spreadsheet/model");

const EN = sheetLocale("en");

/** Someone writes these rows in a sheet, a cell between spaces ("Jam 2"), "-" for an empty one. */
export function fill(doc: Y.Doc, sheet: string, rows: readonly string[]) {
  for (const [row, line] of rows.entries())
    for (const [col, text] of line.split(" ").entries())
      if (text !== "-") commitCell(doc, { sheet, row, col }, text, EN);
}

/** A file with these sheets, by name, open on the phone. `also` changes it before anyone opens it. */
export async function openSheets(
  sheets: Record<string, readonly string[]>,
  { also, ...options }: { also?: (doc: Y.Doc, ids: string[]) => void } & Parameters<typeof openLive>[2] = {},
) {
  const made = new Y.Doc();
  const [first = "", ...others] = Object.keys(sheets);
  initLiveDoc(made, "spreadsheet", { sheetName: first });
  for (const name of others) addSheet(made, name, SYSTEM);
  const ids = sheetIds(made);
  for (const [at, rows] of Object.values(sheets).entries()) fill(made, ids[at] ?? "", rows);
  also?.(made, ids);
  const update = Y.encodeStateAsUpdate(made);
  const page = await openLive("spreadsheet", (id) => <SpreadsheetScreen id={id} />, {
    init: (doc) => Y.applyUpdate(doc, update),
    ...options,
  });
  // The first frame, from which what moves is told.
  await act(async () => animate());
  return { ...page, ids };
}
export type Sheets = Awaited<ReturnType<typeof openSheets>>;

/** The file as the server holds it: its sheets with their sizes, and the cells of each as one would type them. */
export function theirs(page: Sheets): Record<string, string[]> {
  const doc = page.doc();
  const engine = new SheetEngine(doc);
  const each = sheetIds(doc).map((id) => {
    const { rowIds, colIds, rows, cols } = liveGridLayout(doc, id);
    const line = (row: string) =>
      colIds
        .slice(0, 8)
        .map((col) => engine.input(id, row, col, EN) || "-")
        .join(" ")
        .replace(/( ?-)+$/, "");
    const lines = rowIds.slice(0, 12).map(line);
    return [`${sheetName(doc, id)} ${rows}x${cols}`, lines.slice(0, lines.findLastIndex(Boolean) + 1)];
  });
  engine.destroy();
  return Object.fromEntries(each);
}
/** The cells of one of them alone. */
export const cellsOf = (page: Sheets, sheet = 0) => Object.values(theirs(page))[sheet];

type Layout = Pick<ReturnType<typeof liveGridLayout>, "rows" | "colStarts" | "rowStarts">;
const layoutOf = (page: Sheets, sheet: number) => liveGridLayout(page.doc(), page.ids[sheet] ?? "");

/** Where a cell ("B2"), a column's letter ("B") or a row's number ("2") stands on a sheet that is at its start. */
function placeOn(layout: Layout, name: string) {
  const whole = /^[A-Z]+$/.test(name) ? "col" : /^\d+$/.test(name) ? "row" : null;
  const at = parseA1Range(whole ? `${name}:${name}` : name);
  if (!at) throw new Error(`no cell is called ${name}`);
  const middle = (starts: number[], i: number) => ((starts[i] ?? 0) + (starts[i + 1] ?? 0)) / 2;
  const side = rowHeaderWidth(layout.rows);
  return {
    x: whole === "row" ? side / 2 : side + middle(layout.colStarts, at.c1),
    y: whole === "col" ? HEADER_H / 2 : HEADER_H + middle(layout.rowStarts, at.r1),
  };
}

/** The cells, which take the fingers by gestures of their own. */
function touched() {
  const cells = [...document.querySelectorAll("[data-gesture]")].find((el) => pinches.get(el)?.length);
  const [pan] = (cells && pans.get(cells)) ?? [];
  if (!cells || !pan) throw new Error("no cells to touch");
  return { cells, pan };
}

/** What a finger does on the cells: each of its gestures hears of it, as on the phone. */
async function finger(layout: Layout, name: string, how: "tap" | "hold") {
  const { cells, pan } = touched();
  const at = { ...placeOn(layout, name), numberOfPointers: 1 };
  await act(async () => {
    fireEvent.touchStart(cells);
    pan.onBegin(at);
    if (how === "tap") taps.get(cells)?.[0]?.onDeactivate({ ...at, canceled: false });
    else longPresses.get(cells)?.[0]?.onActivate(at);
    pan.onFinalize(at);
  });
  await settle();
}
export const tap = (page: Sheets, name: string, sheet = 0) => finger(layoutOf(page, sheet), name, "tap");
/** Its menu opens. */
export const hold = (page: Sheets, name: string, sheet = 0) => finger(layoutOf(page, sheet), name, "hold");
/** The same on a sheet that is only read, by its layout. */
export const tapOn = (layout: Layout, name: string) => finger(layout, name, "tap");
export const holdOn = (layout: Layout, name: string) => finger(layout, name, "hold");
type Drag = Parameters<typeof drag>;
/** A finger dragged over them, from there. */
export const slide = (from: Drag[1], by: Drag[2], how?: Drag[3]) => drag(touched().cells, from, by, how);
/** The finger drags what is chosen from the end of one cell to the middle of another. */
export async function stretch(page: Sheets, from: string, to: string, sheet = 0) {
  const { pan } = touched();
  const layout = layoutOf(page, sheet);
  const cell = parseA1Range(from);
  const start = placeOn(layout, from);
  const width = (layout.colStarts[(cell?.c1 ?? 0) + 1] ?? 0) - (layout.colStarts[cell?.c1 ?? 0] ?? 0);
  const height = (layout.rowStarts[(cell?.r1 ?? 0) + 1] ?? 0) - (layout.rowStarts[cell?.r1 ?? 0] ?? 0);
  const one = { numberOfPointers: 1, changeX: 0, changeY: 0, velocityX: 0, velocityY: 0 };
  const end = placeOn(layout, to);
  await act(async () => {
    pan.onBegin({ ...one, x: start.x + width / 2, y: start.y + height / 2 });
    pan.onActivate({ ...one, ...end });
    pan.onUpdate({ ...one, ...end });
    animate();
    pan.onDeactivate({ ...one, ...end });
    pan.onFinalize({ ...one, ...end });
  });
  await settle();
}

/** Where a part of the page stands by all that lays it out and moves it. */
function placeIn(of: Element) {
  let [x, y] = [0, 0];
  for (let part: Element | null = of; part; part = part.parentElement) {
    const { left, top, transform } = styleOf(part);
    for (const { translateX = 0, translateY = 0, scale = 1, scaleX = scale, scaleY = scale } of [
      ...(transform ?? []),
    ].reverse())
      [x, y] = [x * scaleX + translateX, y * scaleY + translateY];
    [x, y] = [x + (left ?? 0), y + (top ?? 0)];
  }
  return { x, y };
}
/** How far down the page a cell's words, or the letter of a face on one, stand. */
export const standsAt = (text: string): number => placeIn(on(touched().cells as HTMLElement).getByText(text)).y;
/** The round handle of what is chosen stands over that cell's end. It says nothing: it is known by its place. */
export function handleAt(page: Sheets, name: string, sheet = 0): boolean {
  const layout = layoutOf(page, sheet);
  const at = parseA1Range(name);
  if (!at) throw new Error(`no cell is called ${name}`);
  const { cells } = touched();
  const from = placeIn(cells);
  const end = {
    x: from.x + rowHeaderWidth(layout.rows) + (layout.colStarts[at.c2 + 1] ?? 0),
    y: from.y + HEADER_H + (layout.rowStarts[at.r2 + 1] ?? 0),
  };
  return [...cells.querySelectorAll("*")].some((part) => {
    const { width, height, opacity } = styleOf(part);
    const { x, y } = placeIn(part);
    return opacity === 1 && Math.hypot(x + width / 2 - end.x, y + height / 2 - end.y) < 2;
  });
}

/** Someone else changes the file. */
export const change = (page: Sheets, how: (doc: Y.Doc, sheet: string) => void, sheet = 0) =>
  act(() => page.server.edit(page.id, (doc: Y.Doc) => how(doc, page.ids[sheet] ?? "")));
/** What the phone says of where I am, as the others in the file hear it. */
export const me = (page: Sheets) =>
  [...page.server.file(page.id).peers.values()]
    .map(({ state }) => state as PeerState | null)
    .find((state) => state?.user.id === "u-walter");
export const JOAO = { kind: "person", id: "u-joao" } as const;

/** The first sheet of a file, and an empty one beside it. */
export const PRICES = { Prices: ["Jam 2", "Tea 4", "Fig 3"], Costs: [] };

/**
 * Writing in one cell after another with the keyboard up, by its keys, the app's own and the cells one taps. Each system's
 * field puts its caret somewhere else by itself as its words change (`MarkedInput`, native.tsx), so both run these.
 */
export function cellsAreWritten() {
  test("one writes from cell to cell with the keyboard up: Return goes on to the one under it, a tap to any other", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "B1");
    await tap(page, "B1");
    expect(hand.shown).toBe("2|");
    await hand.type("5");
    await hand.return();
    expect(hand.shown).toBe("4|");
    await hand.choose(0);
    await hand.type("1");
    await tap(page, "A3");
    expect(hand.shown).toBe("Fig|");
    await hand.type("s");
    // On the cell one writes in, a tap changes nothing.
    await hand.choose(1);
    await tap(page, "A3");
    expect(hand.shown).toBe("F|igs");
    expect(phone).toMatchObject({ letGo: 0, unheard: 0, ahead: 0 });
    await press("Done");
    await caughtUp(300);
    expect(cellsOf(page)).toEqual(["Jam 25", "Tea 14", "Figs 3"]);
    expect(controls()).toContain("A3, Figs");
    expect(document.activeElement).toBe(document.body);
  });

  test("going through cells with nothing typed changes none of them, not even a number's last digits", async () => {
    // As an agent works them out: written again as it is shown, it would lose some.
    const also = (doc: Y.Doc, [sheet = ""]: string[]) =>
      setValues(doc, { sheet, row: 1, col: 0 }, [[0.1 + 0.2], [0.7 + 0.1]], EN, SYSTEM);
    const page = await openSheets(PRICES, { also });
    let changes = 0;
    page.doc().on("update", () => void changes++);
    await tap(page, "A1");
    await tap(page, "A1");
    await hand.return();
    expect(hand.shown).toBe("0.3|");
    await tap(page, "A3");
    await hand.return();
    await press("Done");
    await caughtUp();
    expect(changes).toBe(0);
  });

  test("a formula starts with the sum of the numbers over it, and takes the address of what one taps", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "B4");
    await tap(page, "B4");
    await press("Type SUM");
    expect(hand.shown).toBe("=SUM(B1:B3|)");
    await tap(page, "B2");
    expect(hand.shown).toBe("=SUM(B2|)");
    await press("Type ,");
    await tap(page, "C");
    expect(hand.shown).toBe("=SUM(B2,C:C|)");
    await tap(page, "B3");
    // Its own address would have it add itself up.
    await tap(page, "B4");
    expect(hand.shown).toBe("=SUM(B2,B3|)");
    await hand.choose(12);
    // The last one of a formula one is done with is closed by itself.
    await hand.delete();
    expect(hand.shown).toBe("=SUM(B2,B3|");
    await press("Done");
    await caughtUp();
    expect(cellsOf(page)).toEqual([...PRICES.Prices, "- =SUM(B2,B3)"]);
    expect(controls()).toContain("B4 · =SUM(B2,B3), 7");
  });

  test("a formula that can't be read stays where it is with its reason, and goes in once it can", async () => {
    const page = await openSheets(PRICES);
    await tap(page, "C1");
    await tap(page, "C1");
    await hand.type('=B1"');
    await press("Done");
    expect(words()).toContain("A quote isn't closed");
    // Nothing one touches takes it away from under one's fingers.
    await tap(page, "A2");
    await tap(page, "2");
    await press("Costs");
    await press("More options");
    await press("New sheet");
    expect(hand.shown).toBe('=B1"|');
    await caughtUp();
    expect(Object.keys(theirs(page))).toHaveLength(2);
    await hand.delete();
    expect(words()).not.toContain("A quote isn't closed");
    await tap(page, "C2");
    expect(hand.shown).toBe("|");
    await caughtUp();
    expect(cellsOf(page)).toEqual(["Jam 2 =B1", "Tea 4", "Fig 3"]);
  });
}
