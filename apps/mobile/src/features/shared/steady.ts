import { useState } from "react";
import type { ViewProps } from "react-native";

/**
 * Props for what a search narrows, in a sheet as tall as its content: it keeps the height it opened at, so the sheet
 * doesn't jump at each letter. `on` false: none.
 */
export function useSteadyHeight(on: boolean): Pick<ViewProps, "style" | "onLayout"> {
  const [height, setHeight] = useState(0);
  if (!on) return {};
  return height ? { style: { minHeight: height } } : { onLayout: (e) => setHeight(e.nativeEvent.layout.height) };
}
