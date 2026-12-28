import { LOCAL } from "@agenteschat/live";
import {
  type ClipCell,
  clearRange,
  copyRange,
  deleteCols,
  deleteRows,
  insertCols,
  insertRows,
  pasteCells,
  type SheetAround,
  SheetError,
  type SheetLocale,
  sheetName,
  sortArea,
  sortRange,
} from "@agenteschat/live/spreadsheet";
import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { copyText, successHaptic, useLatest } from "../../shared/parts";
import { pickAct } from "../shared/pick-act";
import type { FileDock } from "../talk/FileDock";
import { aboutCells, CELL_ICONS, type CellAct, cellActs, placeName, UNDER } from "./cell-acts";
import type { GridBox } from "./grid-view";
import { type LiveLayout, liveGridLayout } from "./model";
import { choiceNow, type GridSelection, pinChoice } from "./selection";
import { useSheetAttempt } from "./useSheetAttempt";
import type { OpenSheet } from "./useSheetCells";

/** What was copied last in this app: its cells keep their formulas, which go where they are pasted as copies do. */
let copied: { tsv: string; cells: ClipCell[][]; source: { sheet: string; r1: number; c1: number } } | null = null;

/**
 * What a person does to the cells they chose on the phone (ADR 0196), as a menu at the finger. What it does goes by
 * where those cells are by then: others may have put rows in before them while the menu was open. `onMade`: cells of
 * theirs are there, to be chosen and brought in sight.
 */
export function useCellActs({
  sheet,
  locale,
  edits,
  talk,
  onMade,
}: {
  sheet: OpenSheet | null;
  locale: SheetLocale;
  edits: boolean;
  talk: FileDock;
  onMade: (chosen: GridSelection, on: LiveLayout) => void;
}): (chosen: GridSelection) => void {
  const { t } = useTranslation();
  const toast = useToast();
  const attempt = useSheetAttempt();

  const run = (act: CellAct, { doc, engine, id }: OpenSheet, now: () => { layout: LiveLayout; on: GridSelection }) => {
    const made = (box: GridBox, { row, col } = { row: box.r1, col: box.c1 }) =>
      onMade({ row, col, box }, liveGridLayout(doc, id));
    /** As many rows (or columns) as are chosen go in before the one at `at`, and are the chosen ones. */
    const rowsIn = (at: (box: GridBox) => number) => {
      const { layout, on } = now();
      const r1 = at(on.box);
      const n = on.box.r2 - on.box.r1 + 1;
      insertRows(doc, id, r1, n, LOCAL);
      made({ r1, c1: 0, r2: r1 + n - 1, c2: layout.cols - 1 }, { row: r1, col: on.col });
    };
    const colsIn = (at: (box: GridBox) => number) => {
      const { layout, on } = now();
      const c1 = at(on.box);
      const n = on.box.c2 - on.box.c1 + 1;
      insertCols(doc, id, c1, n, LOCAL);
      made({ r1: 0, c1, r2: layout.rows - 1, c2: c1 + n - 1 }, { row: on.row, col: c1 });
    };
    const sort = (desc: boolean) => {
      const { layout, on } = now();
      const around: SheetAround = {
        ...layout,
        value: (row, col) => engine.valueAt(id, row, col),
        reads: (row, col) => engine.readsAt(id, row, col),
      };
      const { area, header } = sortArea(around, on.box, on.row, on.col);
      sortRange(doc, { sheet: id, ...area }, on.col, desc, engine, LOCAL, { header });
    };
    switch (act) {
      case "ask": {
        const { layout, on } = now();
        talk.write(aboutCells({ id, name: sheetName(doc, id) }, layout, on.box));
        return;
      }
      case "copy": {
        const { r1, c1, r2, c2 } = now().on.box;
        const { tsv, cells } = copyRange(doc, { sheet: id, r1, c1, r2, c2 }, engine, locale);
        copied = { tsv, cells, source: { sheet: id, r1, c1 } };
        void copyText(tsv, { confirm: () => toast({ title: t("mobile.live.sheet.copied"), icon: "copy" }) }).then(
          (went) => {
            if (went) successHaptic();
            else toast({ title: t("mobile.app.failed"), icon: "x" });
          },
        );
        return;
      }
      case "paste":
        void Clipboard.getStringAsync()
          .catch(() => "")
          .then((text) => {
            if (!text) return;
            attempt(() => {
              const { box } = now().on;
              // What this app copied keeps its formulas, anything else is read as typed.
              const clip = copied?.tsv === text ? copied : { tsv: text };
              const at = { sheet: id, row: box.r1, col: box.c1 };
              const { r1, c1, r2, c2 } = pasteCells(doc, at, clip, locale, LOCAL, { into: { sheet: id, ...box } });
              made({ r1, c1, r2, c2 });
            });
          });
        return;
      case "clear":
        clearRange(doc, { sheet: id, ...now().on.box }, "contents", LOCAL);
        return;
      case "rowsAbove":
        rowsIn((box) => box.r1);
        return;
      case "rowsBelow":
        rowsIn((box) => box.r2 + 1);
        return;
      case "colsLeft":
        colsIn((box) => box.c1);
        return;
      case "colsRight":
        colsIn((box) => box.c2 + 1);
        return;
      case "deleteRows": {
        const { r1, r2 } = now().on.box;
        deleteRows(doc, id, r1, r2 - r1 + 1, LOCAL);
        return;
      }
      case "deleteCols": {
        const { c1, c2 } = now().on.box;
        deleteCols(doc, id, c1, c2 - c1 + 1, LOCAL);
        return;
      }
      case "sortUp":
      case "sortDown":
        sort(act === "sortDown");
    }
  };

  const open = async (on: GridSelection, sheet: OpenSheet) => {
    const { doc, id, layout } = sheet;
    const held = pinChoice(layout, on);
    const rows = { count: on.box.r2 - on.box.r1 + 1 };
    const cols = { count: on.box.c2 - on.box.c1 + 1 };
    const pick = (acts: readonly (readonly CellAct[])[]) =>
      pickAct<CellAct>({
        title: placeName(t, layout, on),
        acts,
        words: {
          ask: talk.label ?? "",
          copy: t("mobile.live.sheet.menu.copy"),
          paste: t("mobile.live.sheet.menu.paste"),
          clear: t("mobile.live.sheet.menu.clear"),
          lines: t("mobile.live.sheet.menu.rowsCols"),
          sort: t("mobile.live.sheet.menu.sort"),
          rowsAbove: t("mobile.live.sheet.menu.rowsAbove", rows),
          rowsBelow: t("mobile.live.sheet.menu.rowsBelow", rows),
          colsLeft: t("mobile.live.sheet.menu.colsLeft", cols),
          colsRight: t("mobile.live.sheet.menu.colsRight", cols),
          deleteRows: t("mobile.live.sheet.menu.deleteRows", rows),
          deleteCols: t("mobile.live.sheet.menu.deleteCols", cols),
          sortUp: t("mobile.live.sheet.menu.sortUp"),
          sortDown: t("mobile.live.sheet.menu.sortDown"),
        },
        icons: CELL_ICONS,
        agentId: talk.agent?.id,
      });
    const first = await pick(cellActs(layout, on, { edits, asks: talk.label !== null }));
    const act = first === "lines" || first === "sort" ? await pick(UNDER[first]) : first;
    if (!act) return;
    attempt(() =>
      run(act, sheet, () => {
        const now = liveGridLayout(doc, id);
        const chosen = choiceNow(now, held);
        if (!chosen) throw new SheetError("no_sheet", "The sheet is gone");
        return { layout: now, on: chosen };
      }),
    );
  };
  return useLatest((on: GridSelection) => {
    if (sheet) void open(on, sheet);
  });
}
