import type { Href } from "expo-router";
import { useSyncExternalStore } from "react";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import {
  type ColumnsNow,
  type ColumnsShape,
  hrefWords,
  isScreenOf,
  keptIn,
  type ListKept,
  listInSight,
  pageAddress,
  readLists,
} from "./logic";

let now: ColumnsNow = {
  kind: "one",
  way: "upright",
  page: null,
  pushed: [],
  whole: false,
  leaving: null,
  taken: false,
  lists: {},
};
let read = false;
const listeners = new Set<() => void>();

function set(next: Partial<ColumnsNow>) {
  const keys = Object.keys(next) as (keyof ColumnsNow)[];
  if (keys.every((key) => Object.is(now[key], next[key]))) return;
  now = { ...now, ...next };
  for (const hear of [...listeners]) hear();
}

/** Where the finger last came down, on the list or on the page: what opens next is that side's. */
let finger: "list" | "page" = "page";
/** Who asked to be told as the finger comes down on the page (`onPage`). */
const pageHeard = new Set<() => void>();
/** The main stack, as far as whoever opens something from the list asks. */
interface MainStack {
  isFocused(): boolean;
  getState(): { key: string; routeNames: readonly string[] } | undefined;
  dispatch(action: { type: string; payload: object; source?: string; target?: string }): void;
}
let stack: MainStack | null = null;

/** What the window's columns are now (`Columns`), for what opens a page, draws a row or puts the list away. */
export const columns = {
  get: () => now,
  subscribe(hear: () => void) {
    listeners.add(hear);
    return () => void listeners.delete(hear);
  },
  /** The window's own, told by `Columns`. */
  window(shape: ColumnsShape) {
    if (!read) {
      read = true;
      set({ lists: readLists(readValueSync(STORED.listColumn)) });
    }
    set(shape.kind === "one" ? { kind: "one" } : { kind: shape.kind, way: shape.way });
  },
  /** What the stack holds over the places, told by `Columns` before the frame that shows it. */
  opened({ page, pushed, whole }: Pick<ColumnsNow, "page" | "pushed" | "whole">) {
    const samePage = page?.key === now.page?.key && page?.address === now.page?.address;
    const samePushed = pushed.length === now.pushed.length && pushed.every((key, i) => key === now.pushed[i]);
    const leaving = now.leaving === page?.key ? now.leaving : null;
    const taken = now.taken && leaving !== null;
    set({ page: samePage ? now.page : page, pushed: samePushed ? now.pushed : pushed, whole, leaving, taken });
  },
  stands(on: MainStack) {
    stack = on;
    return () => {
      if (stack === on) stack = null;
    };
  },
  /**
   * That screen starts to go, or stays after all (a swipe let go of, which comes back): the places come back as the page
   * leaves. One that something opened over goes nowhere, and one opened from a picture goes back to it.
   */
  leaves(key: string, goes: boolean) {
    if (!goes) {
      if (now.leaving === key) set({ leaving: null });
    } else if (now.page?.key === key && now.pushed.length === 1) set({ leaving: key });
  },
  /** The divider takes the page away, to where nothing of it is in sight. */
  takesAway: () => set({ leaving: now.page?.key ?? null, taken: true }),
  /** It stays after all, and comes back beside the list. */
  stays: () => set({ leaving: null, taken: false }),
  /** What the person makes of the list beside the page, in a window that stands like this one. */
  keep(list: Partial<ListKept>) {
    if (now.kind === "one") return;
    set({ lists: { ...now.lists, [now.way]: { ...keptIn(now.lists, now.way), ...list } } });
    void writeValue(STORED.listColumn, JSON.stringify(now.lists));
  },
  touched(side: "list" | "page") {
    finger = side;
    if (side === "page") for (const hear of [...pageHeard]) hear();
  },
  /** Told as the finger comes down on the page: what was opened in the list for a moment (its menu, "New") is over. */
  onPage(hear: () => void) {
    pageHeard.add(hear);
    return () => void pageHeard.delete(hear);
  },
  /** Whether what opens now was asked for in the list, with a page beside it or under it to open in. */
  fromList: () => now.kind !== "one" && finger === "list",
  /**
   * Whether that address opens in the page's place: one of the stack's own screens, with nothing standing over it. A
   * sheet comes over the page, and closes before what it opens.
   */
  takes: (href: string) => stack?.isFocused() === true && isScreenOf(stack.getState()?.routeNames ?? [], href),
  /**
   * Takes those screens of the stack away, each by its own key, the ones over the others first. One that is gone by then
   * takes nothing else with it, where a step counted from the screen in front takes the one under it, the places too.
   */
  drops(keys: readonly string[]) {
    // The router reads the screen's key only with the stack's own beside it.
    const target = stack?.getState()?.key;
    if (target === undefined) return;
    for (const source of [...keys].reverse()) stack?.dispatch({ type: "POP", payload: { count: 1 }, source, target });
  },
};

/** Which side hears a press: the one a finger landed on, or TalkBack's, which no finger makes. */
export const heard = (side: "list" | "page") => {
  const touched = () => columns.touched(side);
  return { onTouchStart: touched, onClickCapture: touched };
};

/** What of the columns a part reads: drawn again only as that changes. */
export function useColumns<T>(select: (now: ColumnsNow) => T): T {
  const get = () => select(now);
  return useSyncExternalStore(columns.subscribe, get, get);
}

/** Whether the list is in sight. */
export const useListInSight = () => useColumns(listInSight);

/**
 * Whether the page has the list in sight beside it: what that one shows isn't said again there. Never on a phone. What
 * is shown whole over the two changes nothing of them.
 */
export const useBesideList = () => useColumns((n) => n.kind !== "one" && listInSight({ ...n, whole: false }));

/** Whether the page open beside the list is what `href` opens: its row stays lit. Never on a phone. */
export const useOpenBeside = (href: Href | null): boolean =>
  useColumns((n) => n.page !== null && n.kind !== "one" && isAt(n.page.address, href));
const isAt = (address: string, href: Href | null) => href !== null && address === pageAddress(hrefWords(href));

/** The address of the page open beside the list; null with none, and on a phone. */
export const useOpenPage = (): string | null =>
  useColumns((n) => (n.kind === "one" ? null : (n.page?.address ?? null)));

/** The conversation open beside the list, by its channel. */
export const useOpenChat = (): string | null => /^\/chat\/([^/?]+)/.exec(useOpenPage() ?? "")?.[1] ?? null;
