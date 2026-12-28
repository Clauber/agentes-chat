import type { LiveSelection } from "@agenteschat/client";
import { colName, errorKey, numbersBy } from "@agenteschat/live/spreadsheet";
import type { TFunction } from "i18next";
import type { IconName } from "@/ui";
import { actGroups } from "../logic";
import type { ChosenWords } from "../shared/ChosenGlass";
import { boxLabel, cellLabel } from "./edit";
import type { GridBox } from "./grid-view";
import { type GridLayout, type GridSheetTab, type GridSource, selectionStats } from "./model";
import { type GridSelection, isOneCell } from "./selection";

/**
 * What may be done to what is chosen on a sheet, on the phone (ADR 0196, ADR 0339), in the groups its menu shows, and
 * what the glass says of it. Pure: the screen draws it and the tests read it.
 */

export type CellAct =
  | "ask"
  | "copy"
  | "paste"
  | "clear"
  /** These open the ones under them. */
  | "lines"
  | "sort"
  | "rowsAbove"
  | "rowsBelow"
  | "colsLeft"
  | "colsRight"
  | "deleteRows"
  | "deleteCols"
  | "sortUp"
  | "sortDown";

export const CELL_ICONS = {
  copy: "copy",
  paste: "paste",
  clear: "x",
  lines: "grid",
  sort: "updown",
  rowsAbove: "up",
  rowsBelow: "down",
  colsLeft: "left",
  colsRight: "right",
  deleteRows: "trash",
  deleteCols: "trash",
  sortUp: "up",
  sortDown: "down",
} as const satisfies Record<Exclude<CellAct, "ask">, IconName>;

type Shape = Pick<GridLayout, "rows" | "cols" | "merges">;

/** What is chosen whole: rows by their numbers, columns by their letters, all of it by the corner, or cells. */
function reachOf(layout: Shape, chosen: GridSelection): "cells" | "rows" | "cols" | "all" {
  const { box } = chosen;
  if (isOneCell(layout, chosen)) return "cells";
  const down = box.r1 === 0 && box.r2 === layout.rows - 1;
  const across = box.c1 === 0 && box.c2 === layout.cols - 1;
  if (down && across) return "all";
  return down ? "cols" : across ? "rows" : "cells";
}

/** `edits`: this person may change the file. `asks`: there is an agent they may ask about it. */
export function cellActs(
  layout: Shape,
  chosen: GridSelection,
  { edits, asks }: { edits: boolean; asks: boolean },
): CellAct[][] {
  const reach = reachOf(layout, chosen);
  const more: Record<typeof reach, (CellAct | false)[][]> = {
    cells: [["lines", "sort"]],
    cols: [["colsLeft", "colsRight", "sort"], ["deleteCols"]],
    rows: [["rowsAbove", "rowsBelow"], ["deleteRows"]],
    all: [],
  };
  return actGroups<CellAct>([
    [asks && "ask"],
    ["copy", edits && "paste", edits && "clear"],
    ...(edits ? more[reach] : []),
  ]);
}

/** What "Rows and columns" and "Sort" open. */
export const UNDER = {
  lines: [
    ["rowsAbove", "rowsBelow"],
    ["colsLeft", "colsRight"],
    ["deleteRows", "deleteCols"],
  ],
  sort: [["sortUp", "sortDown"]],
} as const satisfies Partial<Record<CellAct, readonly (readonly CellAct[])[]>>;

/** What is chosen, by name: "C3", "B2:B9", "Column C", "Row 3". */
export function placeName(t: TFunction, layout: Shape, chosen: GridSelection): string {
  const { row, col, box } = chosen;
  if (isOneCell(layout, chosen)) return cellLabel(row, col);
  const reach = reachOf(layout, chosen);
  if (reach === "cols" && box.c1 === box.c2) return t("mobile.live.sheet.col", { name: colName(box.c1) });
  if (reach === "rows" && box.r1 === box.r2) return t("mobile.live.sheet.row", { n: box.r1 + 1 });
  return boxLabel(box, layout);
}

/** Cells of a sheet as what words to the file's agent are about ("Costs!B2:B9", ADR 0199). */
export function aboutCells({ id, name }: GridSheetTab, layout: Shape, box: GridBox): LiveSelection {
  const range = boxLabel(box, layout);
  return { label: `${name}!${range}`, sheet: id, range };
}

/** What the glass says of what is chosen, its numbers written as the person's language does (`tag`). */
export function chosenWords(t: TFunction, tag: string, source: GridSource, chosen: GridSelection): ChosenWords {
  const { layout } = source;
  const name = placeName(t, layout, chosen);
  const says = (...words: (string | null)[]) => words.filter(Boolean).join(" · ");
  if (isOneCell(layout, chosen)) {
    const [view] = source.cells(chosen.box);
    const input = source.input(chosen.row, chosen.col);
    const wrong = view?.error && t(errorKey(view.error.code, view.error.circular) as "live.sheet.errors.ref");
    return {
      over: says(name, wrong || (input.startsWith("=") ? input : null)),
      shown: view?.text || t("mobile.live.sheet.empty"),
      empty: !view?.text,
    };
  }
  const stats = selectionStats(source, chosen.box);
  if (!stats) return { over: null, shown: name, empty: false };
  const n = new Intl.NumberFormat(tag, { maximumFractionDigits: 2 });
  const count = t("live.sheet.status.count", { value: n.format(stats.count) });
  if (stats.average === null) return { over: name, shown: count, empty: false };
  return {
    over: says(name, t("live.sheet.status.average", { value: n.format(stats.average) }), count),
    shown: t("live.sheet.status.sum", { value: n.format(stats.sum) }),
    empty: false,
  };
}

/** The numbers by a cell, by their address ("C2:C8"): what a sum there starts with. */
export function toSum({ layout, value }: Pick<GridSource, "layout" | "value">, row: number, col: number) {
  const by = numbersBy({ ...layout, value }, row, col);
  return by && boxLabel(by, layout);
}

/** Whether a number is what one writes in a cell: it holds one, not worked out, or it is empty under one. */
export function takesNumber(source: Pick<GridSource, "value" | "input">, row: number, col: number): boolean {
  const input = source.input(row, col);
  if (input.startsWith("=")) return false;
  return typeof source.value(input || row === 0 ? row : row - 1, col) === "number";
}
