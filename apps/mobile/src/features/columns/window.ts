import { useMemo } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { activeWindowFold } from "@/ui/fold-room";
import { useWide, useWindowFold } from "@/ui/WindowShape";
import { type ColumnsShape, columnsOf, isOpen, keptIn, standsOf } from "./logic";
import { useColumns } from "./store";

/** How the list and the page share the window (`columnsOf`), read outside both, where the window's own sides are. */
export function useWindowColumns(): ColumnsShape {
  const wide = useWide();
  const { width, height } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const fold = activeWindowFold(useWindowFold());
  return useMemo(() => columnsOf({ wide, width, height, left, right, fold }), [wide, width, height, left, right, fold]);
}

/** Where the page open beside the list starts in the window now, for what floats over the whole app and is the page's. */
export function usePageStart(): number {
  const shape = useWindowColumns();
  const { width } = useWindowDimensions();
  return useColumns((now) => {
    if (shape.kind === "one" || !isOpen(now)) return 0;
    return standsOf(shape, width, { kept: keptIn(now.lists, shape.way), open: true, whole: now.whole }).start;
  });
}
