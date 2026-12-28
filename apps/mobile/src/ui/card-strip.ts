import { SPACE } from "./rhythm";

/** Between two cards of a strip: the lists' 12. */
export const STRIP_GAP = SPACE[3];

/** Where each card of a strip starts, by how wide each one is: the stops of a swipe that lets go. */
export function stripStops(widths: readonly number[]): number[] {
  let x = 0;
  return widths.map((width) => {
    const at = x;
    x += width + STRIP_GAP;
    return at;
  });
}
