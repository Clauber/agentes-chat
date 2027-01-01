import type { Href } from "expo-router";
import { type Fold, foldInside } from "@/ui/window-shape";

/**
 * A large window in columns (ADR 0212): the app's places, which a phone shows whole, and what is opened from them, which
 * a phone pushes over them, side by side for as long as something is open. A divider between the two is the person's to
 * drag: the list wider or narrower, put away, or the page closed. Pure, so it is tested without a phone.
 */

/** The list's column: the least its names and its bar read in, the most it takes, its share until it is given a width. */
const LIST = { least: 284, usual: 380, most: 470, share: 0.42 } as const;
/**
 * The page's least width for a list that is always a column. Under this the window parts only as something opens: an
 * iPhone Duo's does however it is held, and a small tablet's upright.
 */
const PAGE_MIN = 560;
/** What a list made wider leaves the page, about a phone's own width. */
const PAGE_KEEPS = 368;
/** The least either side keeps when the device folded like a book divides the window between them. */
const FOLDED = { list: 280, page: 320 } as const;

/** How the two share the window, in its own points. */
export interface Parted {
  /**
   * `beside`: room for both, always: with nothing open the list is a column already, and what the place has to show
   * stands where the page comes. `parts`: the place has the whole window until something is opened in it.
   */
  kind: "beside" | "parts";
  way: Way;
  /** The list's width until it is given one, and the least and the most it may have. */
  list: number;
  least: number;
  most: number;
  /** Between the two: a fold's, or none. */
  gap: number;
}
/** How the window stands. The list keeps a width of its own in each. */
export type Way = "upright" | "side";
export type ColumnsShape = /** A phone's window: one thing at a time. */ { kind: "one" } | Parted;
export type ColumnsKind = ColumnsShape["kind"];

/** The window as the columns read it: its size class and size, its side insets and the fold that divides it now. */
export interface ColumnsWindow {
  wide: boolean;
  width: number;
  height: number;
  left: number;
  right: number;
  fold: Fold | null;
}

export function columnsOf({ wide, width, height, left, right, fold }: ColumnsWindow): ColumnsShape {
  if (!wide) return { kind: "one" };
  const way = width > height ? "side" : "upright";
  if (foldInside(width, fold)) {
    const page = width - fold.x - fold.width - right;
    if (fold.x - left >= FOLDED.list && page >= FOLDED.page)
      return { kind: "beside", way, list: fold.x, least: fold.x, most: fold.x, gap: fold.width };
  }
  const room = width - left - right;
  const most = between(LIST.least, room - PAGE_KEEPS, LIST.most);
  const list = between(LIST.least, Math.round(room * LIST.share), Math.min(LIST.usual, most));
  const kind = room - list >= PAGE_MIN ? "beside" : "parts";
  return { kind, way, list: left + list, least: left + LIST.least, most: left + most, gap: 0 };
}

function between(least: number, x: number, most: number): number {
  "worklet";
  return Math.max(least, Math.min(most, x));
}

/** Whether the divider is the person's to drag: at a fold it stands there. */
export const drags = (shape: ColumnsShape): shape is Parted => shape.kind !== "one" && shape.least < shape.most;

/** What the person made of the list beside a page: how wide it is, null until it was given one, and whether it is away. */
export interface ListKept {
  size: number | null;
  away: boolean;
}
export type ListsKept = Readonly<Partial<Record<Way, ListKept>>>;
const NOT_GIVEN: ListKept = { size: null, away: false };
export const keptIn = (kept: ListsKept, way: Way): ListKept => kept[way] ?? NOT_GIVEN;

/** How wide the list is beside a page. */
export const listWidth = ({ least, list, most }: Parted, size: number | null): number =>
  between(least, size ?? list, most);

/**
 * Where the page starts and how wide the list is, in a window that wide. Put away (`kept.away`) the page has the whole
 * window, over the list as on a phone, and so does one shown `whole`. The page's side is its own before there is one:
 * what opens next slides in there.
 */
export function standsOf(
  shape: ColumnsShape,
  width: number,
  { kept, open, whole }: { kept: ListKept; open: boolean; whole: boolean },
): { start: number; list: number } {
  if (shape.kind === "one") return { start: 0, list: 0 };
  const away = kept.away && drags(shape);
  const column = listWidth(shape, kept.size);
  return {
    start: whole || away ? 0 : column + shape.gap,
    list: shape.kind === "parts" && (!open || away) ? width : column,
  };
}

/** Past the list's most, how much sooner than halfway what is left the page closes. */
const EARLY = 40;

/** What letting go of the divider at `x` comes to: a list that wide, one put away (0) or the page closed (null). */
export function landsAt({ least, most }: Pick<Parted, "least" | "most">, width: number, x: number): number | null {
  "worklet";
  if (x > (most + width) / 2 - EARLY) return null;
  return x < least / 2 ? 0 : Math.round(between(least, x, most));
}

/** What takes the whole window while it is in front, with a way out of its own and no bar of the system's (`Over`). */
const WHOLE: ReadonlySet<string> = new Set(["images", "slides-show/[id]", "usage-recap"]);
export const takesWindow = (route: string | undefined): boolean => route !== undefined && WHOLE.has(route);
/** The same of an address: it opens over what is there, and takes no page's place. */
export const opensWhole = (href: string): boolean => isScreenOf([...WHOLE], href);

/** What the columns hold now (`columns`, the store). */
export interface ColumnsNow {
  kind: ColumnsKind;
  way: Way;
  /** The page right over the places, by its address (`routeAddress`) and its key in the stack; null: nothing open. */
  page: { address: string; key: string } | null;
  /** All that is open over the places, by its keys: that page, what was opened over it and a picture it came from. */
  pushed: readonly string[];
  /** The screen in front takes the whole window (a picture, a presentation): neither the list nor the page is in sight. */
  whole: boolean;
  /** The page on its way out, by its key: the places are coming back under it. */
  leaving: string | null;
  /** The divider took the page away: it goes with it, with no slide of the system's. */
  taken: boolean;
  /** What the person made of the list, each way the window stands; kept on this phone. */
  lists: ListsKept;
}

/** Whether a page is open, and not on its way out. */
export const isOpen = ({ page, leaving }: Pick<ColumnsNow, "page" | "leaving">): boolean =>
  page !== null && page.key !== leaving;

/** Whether the list is in sight: always with nothing open, else unless it was put away or something is shown whole. */
export const listInSight = (now: ColumnsNow): boolean =>
  now.kind === "one" || (!now.whole && (!isOpen(now) || !keptIn(now.lists, now.way).away));

/** The lists as this phone kept them; anything else it finds there is none. */
export function readLists(kept: string | null): ListsKept {
  const list = (from: unknown): ListKept | undefined => {
    const { size, away } = (from ?? {}) as Record<string, unknown>;
    if (size !== null && !(typeof size === "number" && size > 0)) return undefined;
    return { size, away: away === true };
  };
  try {
    const { upright, side } = JSON.parse(kept ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries({ upright: list(upright), side: list(side) }).filter(([, of]) => of));
  } catch {
    return {};
  }
}

/**
 * Whether a device with that screen can ever hold two columns. An ordinary iPhone, much taller than it is wide, never
 * does: its stack is drawn with no view of ours around it. An iPhone Duo's two displays are closer to a square, an iPad's
 * window is as wide as it is made, and an Android phone may open into a large one.
 */
export const canPart = (iphone: boolean, { width, height }: { width: number; height: number }): boolean =>
  !iphone || Math.max(width, height) < 1.7 * Math.min(width, height);

/** An address in words, whichever way it was given: a route's own name with its params in it. */
export function hrefWords(href: Href): string {
  if (typeof href === "string") return href;
  const params = new URLSearchParams();
  let path = href.pathname;
  for (const [name, value] of Object.entries(href.params ?? {})) {
    if (value === undefined || value === null) continue;
    const words = encodeURIComponent(String(value));
    if (path.includes(`[${name}]`)) path = path.replace(`[${name}]`, words);
    else params.append(name, String(value));
  }
  return params.size > 0 ? `${path}?${params}` : path;
}

/** The params of a page's address that say how it opens, never which page it is. */
const HOW = new Set(["still", "m", "end", "handoff"]);

/** An address without what only says how it opens (`HOW`), its params in order: two of one page are the same words. */
export function pageAddress(href: string): string {
  const [path = "", query = ""] = (href.split("#")[0] ?? "").split("?");
  const params = query
    .split("&")
    .filter((pair) => pair && !HOW.has(pair.split("=")[0] ?? ""))
    .sort();
  const clean = path.replace(/\/\([^/]*\)/g, "").replace(/\/index$/, "") || "/";
  return params.length > 0 ? `${clean}?${params.join("&")}` : clean;
}

/** Whether an address asks for more than its page: a message shown in it, its end, a request taken over. */
export const asksMore = (href: string): boolean =>
  (href.split("?")[1] ?? "").split("&").some((pair) => /^(m|end|handoff)=/.test(pair));

const steps = (path: string) => path.split("/").filter(Boolean);
/** Whether an address is one of a stack's own screens, by its routes' names (`chat/[channelId]`). */
export function isScreenOf(routeNames: readonly string[], href: string): boolean {
  const asked = steps(pageAddress(href).split("?")[0] ?? "");
  return routeNames.some((name) => {
    const route = steps(name.replace(/(^|\/)index$/, ""));
    return route.length === asked.length && route.every((step, i) => step.startsWith("[") || step === asked[i]);
  });
}

/** The address of a route of the main stack, as `pageAddress` writes it: `chat/[channelId]` is `/chat/<its id>`. */
export function routeAddress(route: { name: string; params?: object | undefined }): string {
  const params = { ...(route.params as Record<string, unknown> | undefined) };
  const path = route.name.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, (_, name: string) => {
    const value = params[name];
    delete params[name];
    return Array.isArray(value) ? value.join("/") : String(value ?? "");
  });
  const query = Object.entries(params)
    .filter(([, value]) => typeof value === "string")
    .map(([name, value]) => `${name}=${value}`);
  return pageAddress(`/${path}${query.length > 0 ? `?${query.join("&")}` : ""}`);
}
