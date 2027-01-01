import { requireNativeView, requireOptionalNativeModule } from "expo";
import { type ComponentType, createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AreaContext, useReadableSide } from "./area";
import {
  activeWindowFold,
  type FoldRoom,
  foldRoom,
  footSides,
  NO_FOLD,
  roomInPage,
  sameWindowFold,
  type WindowFold,
  windowFoldOf,
} from "./fold-room";
import { type DuoRegions, WIDE_MIN } from "./window-shape";

type RegionsEvent = { nativeEvent: DuoRegions };

interface RegionsViewProps extends ViewProps {
  onRegions?: (event: RegionsEvent) => void;
}

/**
 * modules/duo-layout's view (ADR 0212), transparent and untouchable: it reports the window's size class and where the
 * iPhone Duo's fold crosses it. Only on iOS, in a build that has the module; elsewhere nothing renders and the window's
 * width decides.
 */
const RegionsView: ComponentType<RegionsViewProps> | null =
  Platform.OS === "ios" && requireOptionalNativeModule("DuoLayout") !== null
    ? requireNativeView<RegionsViewProps>("DuoLayout")
    : null;

/** The window's size class as the native view reports it; null before it does, or where there is none. */
const WideContext = createContext<boolean | null>(null);

/**
 * Whether the window is regular width, laid out in columns (ADR 0212): the iPhone Duo's inner display, a large screen.
 * The system's size class once `DuoProvider` has it; before that, and on Android, the window's width (`WIDE_MIN`).
 */
export function useWide(): boolean {
  const wide = useContext(WideContext);
  const { width } = useWindowDimensions();
  return wide ?? width >= WIDE_MIN;
}

/** The window's fold as the native view filling the root reports it; none where there is no module. */
const FoldContext = createContext<WindowFold>(NO_FOLD);

/**
 * The iPhone Duo's fold across the whole window, in its points (ADR 0212): where it is, whether it divides the window
 * now (`active`: the device folded like a book) and whether there is one at all (`hasFold`, active or not: for a
 * decision that should not change as the device bends). No fold on a phone, on Android, in a build without the module
 * and before it reports. A control floating over a whole screen reads `useFoldRoom`.
 */
export function useWindowFold(): WindowFold {
  return useContext(FoldContext);
}

/**
 * The side of the window a control floating over a whole screen keeps to while the fold divides it (ADR 0212):
 * `foldRoom` of the window's active fold, as insets from its edges. Null when nothing has to move: no active fold, or a
 * screen in one of the window's columns, which already keep to one side of it.
 */
export function useFoldRoom(): FoldRoom | null {
  const windowFold = useWindowFold();
  const inColumn = useContext(AreaContext) !== null;
  const { width } = useWindowDimensions();
  const fold = inColumn ? null : activeWindowFold(windowFold);
  return useMemo(() => foldRoom(width, fold), [width, fold]);
}

/** `useFoldRoom` for what stands in a page, as insets from the page's own sides (`roomInPage`). */
export function usePageFoldRoom(): FoldRoom | null {
  const room = useFoldRoom();
  const { left, right } = useSafeAreaInsets();
  return useMemo(() => room && roomInPage(room, { left, right }), [room, left, right]);
}

/** Where what floats at the page's foot stands, `side` in (`footSides`). */
export const useFootSides = (side: number) => footSides(side, useReadableSide(), usePageFoldRoom());

/**
 * Reads the window's size class (`useWide`) and its fold (`useWindowFold`) once for the whole app, through a hidden
 * native view filling the root: the fold comes in the window's points. Mounted once, in `AppProviders`.
 */
export function DuoProvider({ children }: { children: ReactNode }) {
  const [wide, setWide] = useState<boolean | null>(null);
  const [windowFold, setWindowFold] = useState<WindowFold>(NO_FOLD);
  const onRegions = useCallback((event: RegionsEvent) => {
    setWide(event.nativeEvent.wide);
    // A report that changed only the size class keeps the fold as it was: nothing that reads it redraws.
    const next = windowFoldOf(event.nativeEvent.fold);
    setWindowFold((was) => (sameWindowFold(was, next) ? was : next));
  }, []);
  return (
    <>
      {RegionsView ? <RegionsView pointerEvents="none" style={StyleSheet.absoluteFill} onRegions={onRegions} /> : null}
      <WideContext.Provider value={wide}>
        <FoldContext.Provider value={windowFold}>{children}</FoldContext.Provider>
      </WideContext.Provider>
    </>
  );
}
