import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { type NativeSyntheticEvent, Platform, StyleSheet, type ViewStyle } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { clockAtSide } from "./bar-size";
import { SHEET_GAP, SHEET_TOP, SHEET_X } from "./rhythm";
import { os } from "./Text";
import { Paper } from "./theme";
import type { Tray } from "./tray";
import { useWide } from "./WindowShape";

/** What sits on a sheet is on its paper: its content, and the head pinned over it outside the content. */
export const OnSheet = ({ children }: { children: ReactNode }) => <Paper sheet>{children}</Paper>;

/**
 * A sheet's content: gestures need their own root in the sheet's window, and it reads the sheet's colors. `fill` for a
 * sheet of fixed heights, whose content fills them; otherwise it is as tall as what it holds. `side`: how much of its
 * right side it keeps clear of (`useSheetSide`). The root always gets a style: left without one, it takes `flex: 1`,
 * which in a sheet sized to its content is no height at all, and the sheet came up empty.
 */
export function SheetContent({
  children,
  fill = false,
  side = 0,
}: {
  children: ReactNode;
  fill?: boolean;
  side?: number;
}) {
  return (
    <GestureHandlerRootView style={[fill ? styles.fill : styles.fit, { paddingRight: side }]}>
      <OnSheet>{children}</OnSheet>
    </GestureHandlerRootView>
  );
}

/** A list's end over a sheet's bottom edge, when the sheet is as tall as it is told and the list scrolls under it. */
const LIST_END = 24;

/**
 * The body of every sheet's content (a screen's sheets, their pages, the sheets that are routes): `SHEET_X` at the
 * sides, `top` (the grabber's room, `SHEET_TOP`, unless a head already took it), and `SHEET_GAP` between its blocks.
 * At its foot, what stands last keeps from the edge what the sides do: the home indicator's room is TrueSheet's own
 * (`insetAdjustment` and `contentInsetAdjustment`, both automatic), and nearly all of it.
 */
export function useSheetBody(top: number = SHEET_TOP, fill = false): ViewStyle {
  const { bottom } = useSafeAreaInsets();
  const foot = fill ? LIST_END : Platform.OS === "android" ? 16 : bottom > 0 ? 4 : SHEET_X;
  return { paddingHorizontal: SHEET_X, paddingTop: top, paddingBottom: foot, gap: SHEET_GAP };
}

/**
 * What the system keeps at the window's right side where it has its clock and its camera there and a sheet runs from
 * side to side under them (an iPhone Duo closed, ADR 0212); 0 everywhere else: on a large window a sheet stands at the
 * middle, clear of both sides.
 */
function useClockSide(): number {
  const insets = useSafeAreaInsets();
  const wide = useWide();
  return !wide && clockAtSide(os, insets) ? insets.right : 0;
}

/**
 * How much of a sheet's right side what it holds keeps clear of: nothing on a sheet that ends under the clock, whose
 * whole width is its own, and the clock's side on one that goes up beside it, where the system blurs what is under its
 * clock and its camera, the × first.
 */
export function useSheetSide(tray: Pick<Tray, "subscribe" | "tall">): number {
  const side = useClockSide();
  const tall = useSyncExternalStore(tray.subscribe, tray.tall, tray.tall);
  return tall ? side : 0;
}

/**
 * Tells a sheet's tray where its top stands, for `<TrueSheet>`: where it will rest as it starts to come, before anyone
 * sees it, and each place it goes to with a finger or the keyboard. Nothing where no clock is at the window's side.
 */
export function useSheetTop(tray: Pick<Tray, "stands">) {
  const heard = useClockSide() > 0;
  return useMemo(() => {
    if (!heard) return null;
    const stands = (e: NativeSyntheticEvent<{ position: number }>) => tray.stands(e.nativeEvent.position);
    return { onWillPresent: stands, onPositionChange: stands };
  }, [heard, tray]);
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  fit: { alignSelf: "stretch" },
});
