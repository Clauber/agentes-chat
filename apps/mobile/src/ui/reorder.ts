/*
 * A reorder list's math. What takes `heights` alone reads them in the order the rows stand in, from the top. It runs on
 * the UI thread during a drag, but for `laidOut`.
 */

/** Where a dragged row lands: how many rows' middles it passed, up or down (rows of any height). */
export function reorderTarget(heights: readonly number[], from: number, dy: number): number {
  "worklet";
  let to = from;
  if (dy > 0) {
    let moved = dy;
    for (let i = from + 1; i < heights.length; i++) {
      const h = heights[i] ?? 0;
      if (moved < h / 2) break;
      moved -= h;
      to = i;
    }
  } else {
    let moved = -dy;
    for (let i = from - 1; i >= 0; i--) {
      const h = heights[i] ?? 0;
      if (moved < h / 2) break;
      moved -= h;
      to = i;
    }
  }
  return to;
}

/** How far a dragged row goes with the finger: never past the first place it may take, nor past the last. */
export function heldWithin(heights: readonly number[], from: number, dy: number): number {
  "worklet";
  let above = 0;
  let under = 0;
  for (let i = 0; i < heights.length; i++) {
    if (i < from) above += heights[i] ?? 0;
    else if (i > from) under += heights[i] ?? 0;
  }
  return Math.min(under, Math.max(-above, dy));
}

/** The rows with the one at `from` taken to `to`. */
export function movedTo(order: readonly string[], from: number, to: number): readonly string[] {
  "worklet";
  const row = order[from];
  if (row === undefined || from === to) return order;
  const rest = order.filter((_, i) => i !== from);
  return [...rest.slice(0, to), row, ...rest.slice(to)];
}

/** How far each row stands from where it is laid out, the rows read in `order` and laid out in the order of `laid`. */
export function offsetsOf(
  order: readonly string[],
  laid: readonly string[],
  heights: Readonly<Record<string, number>>,
): Record<string, number> {
  "worklet";
  const off: Record<string, number> = {};
  let at = 0;
  for (const row of order) {
    off[row] = at;
    at += heights[row] ?? 0;
  }
  at = 0;
  for (const row of laid) {
    off[row] = (off[row] ?? at) - at;
    at += heights[row] ?? 0;
  }
  return off;
}

export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  "worklet";
  return a.length === b.length && a.every((row, i) => row === b[i]);
}

/** The order rows are laid out in (`laid`), the one they read in, and how many times all of them started again. */
export interface Laid {
  laid: readonly string[];
  read: readonly string[];
  era: number;
}

/**
 * How rows that now read as `order` are laid out: as they were, and only moved to where each reads. The screen may show
 * a new layout some frames before the moves that made up for the old one are let go of, with every row out of place
 * meanwhile. Rows that came or went are laid out anew, and with a screen reader on so is every new order: it reads
 * them as they are laid out. If any stood away from its place then, they all start again (`era`).
 */
export function laidOut(was: Laid, order: readonly string[], reader: boolean): Laid {
  const kept = !reader && was.laid.length === order.length && was.laid.every((row) => order.includes(row));
  const laid = kept ? was.laid : order;
  const still = sameOrder(laid, was.laid) || sameOrder(was.laid, was.read);
  return { laid, read: order, era: still ? was.era : was.era + 1 };
}
