import { PAGE_X, STRIP_GAP, useFontScale } from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/area";
import { SPACE } from "@/ui/rhythm";
import { type CardOf, cardColumns } from "./logic";

const GAPS = { file: STRIP_GAP, folder: SPACE[2] } as const;

/**
 * Folders or files as cards side by side, from the page's margin to the other (`across`): how wide each one is. Their
 * row is given that width too. Left to what holds it, which widens and narrows as a page beside it goes and comes (ADR
 * 0212), they would change rows all the way.
 */
export function useCardGrid(of: CardOf): { width: number; gap: number; across: number } {
  const gap = GAPS[of];
  const across = useContentWidth() - 2 * (useReadableSide() + PAGE_X);
  const columns = cardColumns(of, across, gap, useFontScale());
  return { width: Math.floor((across - gap * (columns - 1)) / columns), gap, across };
}
