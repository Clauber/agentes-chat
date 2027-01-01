import { createContext, type ReactNode, useContext } from "react";
import { besideClock } from "./bar-size";

/**
 * A tray (ADR 0339): one sheet, whose pages take each other's place. What opens from inside it is its next page, with
 * a way back before its title, never a second sheet over it. Its head stands still over what scrolls, and is told from
 * inside the page (`SheetTitle`), so a page names itself wherever it is shown.
 */

/** What leads a page: what it is about, whose or what it is, and what can be done from there. */
export interface TrayHead {
  title?: string | undefined;
  /** A quieter line under it. */
  subtitle?: string | undefined;
  /** A face or a logo before it, 44 tall, or a file's own small page. */
  leading?: ReactNode;
  /** Who it is from, at a name's size: the page leads with a title of its own under it (a request, an email). */
  from?: boolean | undefined;
  /** Why, behind an ⓘ ("About <title>"). */
  hint?: string | undefined;
  /** Round buttons at the end, before the ×. */
  trailing?: ReactNode;
  /** What stays with the head under the title: the search field over the list it filters. */
  under?: ReactNode;
  /** What a screen reader says for the title and its line, when it is more than their words. */
  label?: string | undefined;
  /** The ×, instead of closing the tray. */
  onClose?: (() => void) | undefined;
  /** The ‹, instead of the tray's own page before. */
  onBack?: (() => void) | undefined;
}

/** Where a page says something the sheet draws for it (its head, its foot), and the sheet hears it. */
export interface Slot<T> {
  get: () => T | null;
  /** As its owner has it now, or nothing: only the owner that said it last takes it away. */
  set: (owner: string, value: T | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createSlot<T>(): Slot<T> {
  let now: { owner: string; value: T } | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => now?.value ?? null,
    set(owner, value) {
      if (value === null && now?.owner !== owner) return;
      now = value === null ? null : { owner, value };
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** What a page has the sheet pin for it: its head over what scrolls, its last word (one or two buttons) under it. */
export interface TraySlots {
  head: Slot<TrayHead>;
  foot: Slot<ReactNode>;
}

const createSlots = (): TraySlots => ({ head: createSlot(), foot: createSlot() });

/** A page over the first one. */
export interface TrayPage {
  key: string;
  content: ReactNode;
  slots: TraySlots;
}

/** What a page with something not saved does as it would go: it asks, and `go` takes it. */
export type TrayHold = (go: () => void) => void;

/** The page a tray opens on, by the name its holds go by. */
export const FIRST_PAGE = "first";

export interface Tray {
  /** The first page's. */
  slots: TraySlots;
  /** The pages over the first, the one in view last. */
  pages: () => readonly TrayPage[];
  /** `gone`: once, when that page is left, whichever way. */
  push: (content: ReactNode, gone?: () => void) => void;
  /** The page before, once the one in view lets go. False on the first one: there is nothing to go back to. */
  back: () => boolean;
  /** `page` has something not saved: what would take it away asks first. Returns what lets go of it. */
  hold: (page: string, ask: TrayHold) => () => void;
  held: () => boolean;
  /** Runs `go`, which takes the whole tray away, once every page that holds something let go. */
  leave: (go: () => void) => void;
  /** Where the sheet's top stands, told as it opens and as it moves (`useSheetTop`). */
  stands: (top: number) => void;
  /**
   * It went up beside a clock at the window's side (`besideClock`), and what it holds keeps clear of that side until it
   * is gone: let down again by a finger, or by the keyboard, nothing in it is laid out once more.
   */
  tall: () => boolean;
  /** The first page again (the sheet starts over, or is gone from the screen). */
  clear: () => void;
  subscribe: (listener: () => void) => () => void;
}

let made = 0;

export function createTray(): Tray {
  let pages: readonly TrayPage[] = [];
  let holds: readonly { page: string; ask: TrayHold }[] = [];
  let tall = false;
  const leaves = new Map<string, () => void>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const l of listeners) l();
  };
  const drop = (hold: (typeof holds)[number]) => {
    if (!holds.includes(hold)) return;
    holds = holds.filter((h) => h !== hold);
    tell();
  };
  /** Runs `go` once `page` (every page, with none) let go of what it holds, the last to hold asked first. */
  const letGo = (go: () => void, page?: string): void => {
    const hold = holds.findLast((h) => page === undefined || h.page === page);
    if (hold)
      hold.ask(() => {
        drop(hold);
        letGo(go, page);
      });
    else go();
  };
  const keep = (next: readonly TrayPage[]) => {
    const left = pages.slice(next.length);
    pages = next;
    tell();
    for (const page of left.reverse()) {
      const gone = leaves.get(page.key);
      leaves.delete(page.key);
      gone?.();
    }
  };
  return {
    slots: createSlots(),
    pages: () => pages,
    push(content, gone) {
      const key = `page-${++made}`;
      if (gone) leaves.set(key, gone);
      keep([...pages, { key, content, slots: createSlots() }]);
    },
    back() {
      const top = pages.at(-1);
      if (!top) return false;
      letGo(() => {
        if (pages.at(-1) === top) keep(pages.slice(0, -1));
      }, top.key);
      return true;
    },
    hold(page, ask) {
      const hold = { page, ask };
      holds = [...holds, hold];
      tell();
      return () => drop(hold);
    },
    held: () => holds.length > 0,
    leave: (go) => letGo(go),
    stands(top) {
      // 0 is one the system hasn't laid out yet: a sheet never comes to the window's very top.
      if (tall || top <= 0 || !besideClock(top)) return;
      tall = true;
      tell();
    },
    tall: () => tall,
    clear() {
      const was = tall;
      tall = false;
      if (pages.length > 0) keep([]);
      else if (was) tell();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The trays on the screen, the one in front last. */
const up: { tray: Tray; leaving: () => boolean }[] = [];

/** A tray is up. Returns what takes it off. `leaving`: it was told to close, and takes no more pages. */
export function trayUp(tray: Tray, leaving: () => boolean): () => void {
  const one = { tray, leaving };
  up.push(one);
  return () => {
    const at = up.indexOf(one);
    if (at >= 0) up.splice(at, 1);
  };
}

/** The tray in front, for what opens from anywhere (a choice, a menu of actions) to be its next page. */
export const trayInFront = (): Tray | null => up.findLast((one) => !one.leaving())?.tray ?? null;

/** The page's own slots: none outside a sheet, where a head and a foot are drawn where they are written. */
export const TraySlotsContext = createContext<TraySlots | null>(null);

/** The ways out of the sheet something stands in, its × and its ‹, and on to its next page. */
export interface SheetWay {
  close?: (() => void) | undefined;
  back?: (() => void) | undefined;
  /** `gone`: once, when that page is left, whichever way. */
  push?: ((content: ReactNode, gone?: () => void) => void) | undefined;
  /** This page begins scrolled to `y`, or goes there at once: a long list opens where what is chosen stands. */
  startAt?: ((y: number) => void) | undefined;
  /** This page has something not saved: what would take it away asks first. Returns what lets go of it. */
  hold?: ((ask: TrayHold) => () => void) | undefined;
}

export const SheetWayContext = createContext<SheetWay>({});

export const useSheetWay = (): SheetWay => useContext(SheetWayContext);
