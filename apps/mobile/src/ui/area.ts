import { createContext, useContext, useLayoutEffect, useMemo } from "react";
import { Dimensions, Platform, useWindowDimensions } from "react-native";
import { type SharedValue, useDerivedValue, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { barSides, clockAtSide, clockOnBar } from "./bar-size";
import { PAGE_X } from "./page";
import { readableSide } from "./readable";

const OS = Platform.OS === "android" ? "android" : "ios";
export const isPad = () => Platform.OS === "ios" && Platform.isPad;

/** A column of a large window (ADR 0212, `features/columns`). */
export interface Area {
  width: number;
  /** As wide as it gets while it is there (the list, whole until something is opened beside it). */
  most?: number;
  /** As wide as it is on each frame, as it opens, closes and goes with a finger: `width` is where that ends. */
  now?: SharedValue<number>;
}

/**
 * The part of the window a screen lays out in: a column of a large one, or null where it has the whole window, as on a
 * phone. What a screen sizes by its width reads `useContentWidth`, never the window's.
 */
export const AreaContext = createContext<Area | null>(null);

/** Apart from its width, which every row of the list would be drawn again for. */
export const ListContext = createContext(false);

/**
 * The least the list is wide until it has come to rest, as it opens, closes and goes with a finger. Apart too: only what
 * stands in the system's own bar reads it (`useBarRun`).
 */
export const TightContext = createContext<number | null>(null);

/** Whether the screen is in the list's column: what it opens comes beside it, and covers nothing of it. */
export const useInList = (): boolean => useContext(ListContext);

/**
 * How wide the screen's part of the window is, what the system keeps at its sides included (the iPhone Duo's clock and
 * the bar's buttons, on its right). What a screen holds lays out in `useContentWidth`.
 */
export function useAreaWidth(): number {
  const area = useContext(AreaContext);
  const { width } = useWindowDimensions();
  return area ? area.width : width;
}

/** The same width on the UI thread, on its way too: for what is placed by a number and goes with the middle of it. */
export function useAreaNow(): SharedValue<number> {
  const width = useAreaWidth();
  const still = useSharedValue(width);
  useLayoutEffect(() => still.set(width), [still, width]);
  return useContext(AreaContext)?.now ?? still;
}

/**
 * As wide as the screen's part of the window ever gets: what a sky that runs from side to side is drawn by, so one that
 * opens and closes under a finger is not drawn again on the way.
 */
export function useGroundWidth(): number {
  const area = useContext(AreaContext);
  const { width } = useWindowDimensions();
  return area ? (area.most ?? area.width) : width;
}

/** The width the screen lays out in: its column's inside one, the window's elsewhere, clear of the system's sides. */
export function useContentWidth(): number {
  const { left, right } = useSafeAreaInsets();
  return useAreaWidth() - left - right;
}

/** What the clock takes of the end of the bar over the screen (`clockOnBar`): over a list beside a page there is none. */
export function useClockOnBar(): number {
  const { top } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const part = useAreaWidth();
  return useInList() && part < width ? 0 : clockOnBar(OS, top);
}

/**
 * Whether the window's own buttons stand at the start of the bar over the screen: an iPad's that is smaller than its
 * screen (iPadOS 26), over the places or a page with the whole window.
 */
function useWindowButtons(): boolean {
  const part = useContext(AreaContext);
  const inList = useInList();
  const { width, height } = useWindowDimensions();
  const screen = Dimensions.get("screen");
  const windowed = width < screen.width || height < screen.height;
  return (part === null || inList) && isPad() && windowed && Number.parseInt(String(Platform.Version), 10) >= 26;
}

/**
 * Where the system's bar over the screen starts and ends for what is put in it, from the screen's own start: over what
 * the list holds or past the window's own buttons, and before what it keeps at its end (`kept`, `barSides`). The system
 * lays it out again on every frame, and what it has no room for, were it for one, goes into a "…" of its own: it has to
 * fit at its narrowest (`width`).
 */
export function useBarRun(): { width: number; from: number; to: number; kept: number } {
  const { left, right } = useSafeAreaInsets();
  const part = useAreaWidth();
  const tight = Math.min(part, useContext(TightContext) ?? part);
  const clock = useClockOnBar();
  const buttons = useWindowButtons();
  const run = (width: number, clock: number) => {
    const { start, end } = barSides(OS, { width, right, clock, pad: isPad(), buttons });
    return { width, from: Math.max(PAGE_X, start), to: width - left - right - clock - end, kept: end };
  };
  const whole = run(part, clock);
  const narrow = run(tight, 0);
  return whole.to < narrow.to ? whole : narrow;
}

/** What the system keeps on each side of that bar (`barSides`), on the UI thread: it goes with the bar's own width. */
export function useBarSides(): SharedValue<{ start: number; end: number }> {
  const { right } = useSafeAreaInsets();
  const clock = useClockOnBar();
  const now = useAreaNow();
  const pad = isPad();
  const buttons = useWindowButtons();
  return useDerivedValue(
    () => barSides(OS, { width: now.get(), right, clock, pad, buttons }),
    [right, clock, pad, buttons],
  );
}

/**
 * What that bar keeps before what stands in it where its buttons are under the clock, past the screen's end (an iPhone
 * Duo closed or on its side): after it, it keeps nothing. 0 where they stand on its line.
 */
export function useBarAside(): number {
  const insets = useSafeAreaInsets();
  const width = useAreaWidth();
  if (insets.right === 0 || !clockAtSide(OS, insets)) return 0;
  return barSides(OS, { width, right: insets.right, clock: 0, pad: isPad(), buttons: false }).start;
}

/**
 * For a page whose ground runs from side to side (a sky): every pushed screen is laid out clear of the system's sides
 * (`useSideInsets`), so what holds the ground takes `out`, over them again, and what is in it takes `in`.
 */
export function useBleed() {
  const { left, right } = useSafeAreaInsets();
  return useMemo(
    () => ({ out: { marginLeft: -left, marginRight: -right }, in: { paddingLeft: left, paddingRight: right } }),
    [left, right],
  );
}

/** The margin each side of a screen's content gets on a large screen (`readableSide` of its width): 0 on a phone. */
export function useReadableSide(): number {
  return readableSide(useContentWidth());
}
