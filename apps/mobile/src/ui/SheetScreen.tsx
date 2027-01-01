import { useTrueSheetNavigation } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, type ScrollViewInstance, StyleSheet } from "react-native";
import { goBack } from "./navigation";
import { useRouteSheetEdges, useRouteSheetScrollable, useRouteSheetTop } from "./Sheet";
import { useTrayEdges } from "./SheetHead";
import { TrayBody } from "./TrayBody";
import { createTray, TraySlotsContext } from "./tray";

export interface SheetScreenProps {
  children?: ReactNode;
  /** For a sheet sized to its content (`"auto"`): the sheet ends where the content does on every screen size. */
  fit?: boolean;
}

/**
 * The content of a route sheet (`useRouteSheetOptions`): the system draws the sheet, its grabber, the drag to dismiss
 * and the dimmed screen behind. This is the scrolling body, the sheet's own scroll view (dragging at its top edge moves
 * the sheet, the keyboard insets it), filling a sheet of fixed heights, or sized to its rows with `fit`. As `Sheet`'s:
 * its head is pinned over it, its lists lie straight on the sheet, and what opens from it is its next page
 * (`TrayBody`). Opened from inside a sheet it is that sheet's next page: there is no second one to fill.
 */
export function SheetScreen(props: SheetScreenProps) {
  return useContext(TraySlotsContext) ? props.children : <RouteSheet {...props} />;
}

function RouteSheet({ children, fit = false }: SheetScreenProps) {
  const [tray] = useState(createTray);
  const leaving = useRef(false);
  const leave = () =>
    tray.leave(() => {
      // Once: a second one, with this sheet already on its way, would take what opened after it.
      if (leaving.current) return;
      leaving.current = true;
      goBack();
    });
  useRouteSheetEdges(useTrayEdges(tray, leave));
  useRouteSheetTop(tray);
  const scroll = useRef<ScrollViewInstance>(null);
  useRouteSheetScrollable(scroll);
  const navigation = useTrueSheetNavigation();
  const held = useSyncExternalStore(tray.subscribe, tray.held, tray.held);
  useLayoutEffect(() => {
    navigation.setOptions({ dismissible: !held });
  }, [navigation, held]);
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => navigation.addListener("sheetDismissAttempt", () => latest.current()), [navigation]);
  useEffect(() => {
    const goes = navigation.addListener("sheetWillDismiss", () => {
      leaving.current = true;
    });
    const gone = navigation.addListener("sheetDidDismiss", tray.clear);
    return () => {
      goes();
      gone();
    };
  }, [navigation, tray]);
  // Android can settle at the height of the skeleton if the data arrives during the opening animation.
  // Remove a single physical pixel from the scroll view's margin once presented to measure the final rows.
  // An extra child here would also add SHEET_GAP and make the whole sheet jump.
  const [measureAgain, setMeasureAgain] = useState(Platform.OS === "android" && fit);
  useLayoutEffect(() => {
    if (measureAgain) return navigation.addListener("sheetDidPresent", () => setMeasureAgain(false));
  }, [navigation, measureAgain]);
  return (
    <TrayBody
      tray={tray}
      onClose={leave}
      leaving={() => leaving.current}
      scroll={scroll}
      fill={!fit}
      scrollStyle={measureAgain ? styles.opening : undefined}
    >
      {children}
    </TrayBody>
  );
}

const styles = StyleSheet.create({
  opening: { marginBottom: StyleSheet.hairlineWidth },
});
