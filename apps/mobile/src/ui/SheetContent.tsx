import type { ReactNode } from "react";
import { Platform, StyleSheet, type ViewStyle } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SHEET_GAP, SHEET_TOP, SHEET_X } from "./rhythm";
import { Paper } from "./theme";

/** What sits on a sheet is on its paper: its content, and the head pinned over it outside the content. */
export const OnSheet = ({ children }: { children: ReactNode }) => <Paper sheet>{children}</Paper>;

/**
 * A sheet's content: gestures need their own root in the sheet's window, and it reads the sheet's colors. `fill` for a
 * sheet of fixed heights, whose content fills them; otherwise it is as tall as what it holds. The root always gets a
 * style: left without one, it takes `flex: 1`, which in a sheet sized to its content is no height at all, and the
 * sheet came up empty.
 */
export function SheetContent({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  return (
    <GestureHandlerRootView style={fill ? styles.fill : styles.fit}>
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  fit: { alignSelf: "stretch" },
});
