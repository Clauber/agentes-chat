import { type LiveRoom, nextFrame, useLiveDocVersion, useLiveSelector } from "@agenteschat/client";
import type { SheetEngine, SheetLocale } from "@agenteschat/live/spreadsheet";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type * as Y from "yjs";
import { useLatest } from "../../shared/parts";
import {
  type GridSheetTab,
  type GridSource,
  type LiveLayout,
  liveGridLayout,
  liveGridSource,
  liveSheetTabs,
} from "./model";
import { choiceNow, type GridSelection, type PinnedChoice, pinChoice } from "./selection";

/** A sheet of the file as it stands in it now. */
export interface OpenSheet {
  doc: Y.Doc;
  engine: SheetEngine;
  id: string;
  layout: LiveLayout;
  source: GridSource;
}

export interface SheetCells {
  /** The file's sheets, in order. */
  tabs: readonly GridSheetTab[];
  /** The one in sight, null until the file is here. */
  sheet: OpenSheet | null;
  /** What is chosen on it. */
  chosen: GridSelection | null;
  /** Another sheet comes in sight, with what was chosen there. */
  open: (id: string) => void;
  /** Chooses on the sheet in sight, or on another one as `on` says it stands. */
  choose: (chosen: GridSelection | null, on?: LiveLayout) => void;
}

const NONE: readonly GridSheetTab[] = [];
const sameTabs = (a: GridSheetTab[], b: GridSheetTab[]) =>
  a.length === b.length && a.every((tab, i) => tab.id === b[i]?.id && tab.name === b[i]?.name);

/**
 * A live spreadsheet as the phone shows it (ADR 0196): its sheets, the cells of the one in sight worked out by the
 * file's own engine in the person's language, and what they chose on each, which stays on its rows and columns whatever
 * others put in before them.
 */
export function useSheetCells(room: LiveRoom | null, locale: SheetLocale): SheetCells {
  const engine = useMemo(() => room?.engine() ?? null, [room]);
  // TEXT and VALUE in the person's language, TODAY and NOW kept current.
  useEffect(() => engine?.setLocale(locale), [engine, locale]);
  useEffect(() => {
    if (!engine) return;
    const timer = setInterval(() => engine.tick(), 60_000);
    return () => clearInterval(timer);
  }, [engine]);

  const doc = room?.doc ?? null;
  const tabs = useLiveSelector(room, liveSheetTabs, sameTabs) ?? NONE;
  const [picked, open] = useState<string | null>(null);
  const id = tabs.some((tab) => tab.id === picked) ? picked : (tabs[0]?.id ?? null);
  const shape = useSheetShape(doc);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the shape is read again when it changed (`shape`).
  const layout = useMemo(() => (doc && id ? liveGridLayout(doc, id) : null), [doc, id, shape]);
  const version = useLiveDocVersion(room, nextFrame);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cells are read again after every change (`version`).
  const sheet = useMemo(
    () =>
      doc && engine && id && layout
        ? { doc, engine, id, layout, source: liveGridSource(doc, engine, id, layout, locale) }
        : null,
    [doc, engine, id, layout, locale, version],
  );

  const [pins, setPins] = useState<Readonly<Record<string, PinnedChoice | null>>>({});
  const pinned = id ? pins[id] : null;
  const chosen = useMemo(() => (layout && pinned ? choiceNow(layout, pinned) : null), [layout, pinned]);
  // A row of it that was taken out gives way to the one in its place by then, and it is that one from here on.
  if (id && layout && pinned && chosen !== pinned.chosen)
    setPins((all) => ({ ...all, [id]: chosen && pinChoice(layout, chosen) }));
  const choose = useLatest((next: GridSelection | null, on: LiveLayout | null = layout) => {
    if (on) setPins((all) => ({ ...all, [on.key]: next && pinChoice(on, next) }));
  });
  return { tabs, sheet, chosen, open, choose };
}

/** Goes up whenever a sheet's shape changes (rows, columns, sizes, merges, frozen panes, sheets): not for its cells. */
function useSheetShape(doc: Y.Doc | null): number {
  const [n, setN] = useState(0);
  // Heard from the very commit that drew it: nothing changes in between.
  useLayoutEffect(() => {
    if (!doc) return;
    const sheets = doc.getMap("sheets");
    const order = doc.getArray("sheetOrder");
    const bump = () => setN((v) => v + 1);
    const deep = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      // A cell's value or look leaves the shape as it is.
      if (events.some((e) => e.path[1] !== "cells")) bump();
    };
    sheets.observeDeep(deep);
    order.observe(bump);
    return () => {
      sheets.unobserveDeep(deep);
      order.unobserve(bump);
    };
  }, [doc]);
  return n;
}
