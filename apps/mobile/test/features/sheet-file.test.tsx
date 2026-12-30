import { expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { type SheetData, sheetLocale, type WorkbookData } from "@agenteschat/live/spreadsheet";
import { within } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fileOf, openFile, type Server, upload } from "../file";
import { controls, on, phone, press, pressable, settle, words } from "../render";
import { holdOn, tapOn } from "../sheet";

const { dataGridSource } = await import("../../src/features/live-files/spreadsheet/model");

/** Prices with their sum, and a sheet of notes, as the server reads them out of an Excel file. */
const BOOK: WorkbookData = {
  sheets: [
    {
      name: "Prices",
      rows: 40,
      cols: 4,
      cells: [
        { r: 0, c: 0, v: "Jam" },
        { r: 0, c: 1, v: 2.5 },
        { r: 1, c: 0, v: "Tea" },
        { r: 1, c: 1, v: 4 },
        { r: 2, c: 1, v: 6.5, f: "SUM(B1:B2)" },
      ],
    },
    { name: "Notes", rows: 4, cols: 2, cells: [{ r: 0, c: 0, v: "Ask for the fig" }] },
  ],
};
const EN = sheetLocale("en");
const layoutOf = (sheet: number) => dataGridSource(BOOK.sheets[sheet] as SheetData, EN, String(sheet)).layout;
const [prices, notes] = [layoutOf(0), layoutOf(1)];
const EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const server = (api: Server) => {
  api.live.officePreview = async () => ({ kind: "workbook", workbook: BOOK }) as never;
};

test("what one taps in a sheet is said at the page's foot and copied, whole columns and rows by a hold too", async () => {
  await openFile(fileOf(upload("prices.xlsx", EXCEL)), { server });
  expect(controls()).toContain("Edit as spreadsheet");
  await tapOn(prices, "B3");
  // What is in one's hands takes the place of what the page is for.
  expect(controls()).toContain("B3 · =SUM(B1:B2), 6.5");
  expect(controls()).not.toContain("Edit as spreadsheet");
  await press("Copy");
  await tapOn(prices, "B");
  await press("Copy");
  await holdOn(prices, "1");
  await press("Copy");
  expect(phone.copied).toEqual(["6.5", "2.5\n4\n6.5", "Jam\t2.5"]);
  // A tap on the title lets go of them.
  await press(on().getAllByRole("heading", { name: "prices.xlsx" })[0] as HTMLElement);
  expect(controls()).toContain("Edit as spreadsheet");
});

test("a cell's words are read whole, with the formula they come from", async () => {
  await openFile(fileOf(upload("prices.xlsx", EXCEL)), { server });
  await tapOn(prices, "B3");
  await press(/^B3/);
  expect(within(on().getByRole("dialog")).getByText("=SUM(B1:B2)")).toBeTruthy();
  await press("Close");
  await tapOn(prices, "C1");
  // An empty one has none to read, nor to copy.
  expect(pressable(/^C1/)).toBeNull();
  expect(pressable("Copy")).toBeNull();
});

test("a workbook's sheets keep each what was chosen on it", async () => {
  await openFile(fileOf(upload("prices.xlsx", EXCEL)), { server });
  await tapOn(prices, "A2");
  await press("Notes");
  expect(words()).toContain("Ask for the fig");
  expect(controls()).toContain("Edit as spreadsheet");
  await tapOn(notes, "A1");
  expect(controls()).toContain("A1, Ask for the fig");
  await press("Prices");
  expect(controls()).toContain("A2, Tea");
});

test("one whose copy can't be edited here is still read, chosen in and copied", async () => {
  await openFile(fileOf(upload("prices.xlsx", EXCEL)), { server, mayAdd: false });
  expect(pressable("Edit as spreadsheet")).toBeNull();
  await tapOn(prices, "A2");
  await press("Copy");
  expect(phone.copied).toEqual(["Tea"]);
});

test("one that didn't come is tried again", async () => {
  let answers = false;
  await openFile(fileOf(upload("prices.xlsx", EXCEL)), {
    server: (api) => {
      server(api);
      const { officePreview } = api.live;
      api.live.officePreview = async (...which) => {
        if (!answers) throw new ApiError(500, "internal", "down");
        return officePreview(...which);
      };
    },
  });
  expect(words()).not.toContain("Jam");
  answers = true;
  await press("Try again");
  await settle(12);
  expect(words()).toContain("Jam");
});

test("more than a phone copies at once isn't, and it says so", async () => {
  const log = { name: "Log", rows: 60_000, cols: 1, cells: [0, 59_999].map((r) => ({ r, c: 0, v: r })) };
  await openFile(fileOf(upload("log.csv", "text/csv")), {
    server: (api) => {
      api.live.officePreview = async () => ({ kind: "workbook", workbook: { sheets: [log] } }) as never;
    },
  });
  await tapOn(dataGridSource(log, EN, "0").layout, "A");
  await press("Copy");
  expect(phone.copied).toEqual([]);
  expect(words()).toContain("That didn't work");
});
