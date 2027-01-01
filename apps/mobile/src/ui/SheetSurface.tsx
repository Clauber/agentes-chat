import { type ReactNode, useState } from "react";
import { goBack } from "./navigation";
import { useRouteSheetEdges, useRouteSheetTop } from "./Sheet";
import { useTrayEdges } from "./SheetHead";
import { TrayAlone } from "./TrayBody";
import { createTray } from "./tray";

const leave = () => goBack();

/**
 * What the content of a route sheet with a layout of its own sits in (`Sheet.Screen` in the app's layouts,
 * `useRouteSheetOptions`): gestures' own root in the sheet's window, the sheet's colors, filling the sheet's height. The
 * head it says (`SheetTitle`) is pinned over it by the sheet, as every sheet's, and so is its foot. A content with its
 * own scroll view tells the sheet about it (`useRouteSheetScrollable`).
 */
export function SheetSurface({ children, fit = false }: { children: ReactNode; fit?: boolean }) {
  const [tray] = useState(createTray);
  useRouteSheetEdges(useTrayEdges(tray, leave));
  useRouteSheetTop(tray);
  return (
    <TrayAlone tray={tray} onClose={leave} fill={!fit}>
      {children}
    </TrayAlone>
  );
}
