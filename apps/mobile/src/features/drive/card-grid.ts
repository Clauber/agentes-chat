import { PAGE_X, useFontScale } from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { cardColumns } from "./logic";

/** Folders and files as cards side by side, from the page's margin to the other: how wide each one is. */
export function useCardGrid(gap: number = SPACE[2]): { width: number; gap: number } {
  const across = useContentWidth() - 2 * (useReadableSide() + PAGE_X);
  const columns = cardColumns(across, gap, useFontScale());
  return { width: Math.floor((across - gap * (columns - 1)) / columns), gap };
}
