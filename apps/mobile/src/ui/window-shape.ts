/**
 * A large window's shape (ADR 0212): how wide one is, and the fold that may divide it. Pure (no React Native import), so
 * it is unit-tested; `WindowShape.tsx` reads both from the system.
 */

/**
 * The window width, in points, from which it is laid out in columns when no size class is known: the shortest side of a
 * large screen (`LARGE_SCREEN` in lib/orientation.ts), so every phone screen, the iPhone Duo's outer one included, stays
 * one.
 */
export const WIDE_MIN = 600;

/** An active vertical division region (the iPhone Duo folded like a book), in the window's points. */
export interface Fold {
  x: number;
  width: number;
}

/**
 * What modules/duo-layout's `DuoRegionsView` reports (`onRegions`): whether the window is regular width, and the first
 * division region taller than wide that crosses the view, in its own points, active or not (null: none).
 */
export interface DuoRegions {
  wide: boolean;
  fold: { x: number; y: number; width: number; height: number; active: boolean } | null;
}

/** Whether the window splits at this fold: one strictly inside the width (at an edge or past it, it divides nothing). */
export function foldInside(width: number, fold: Fold | null): fold is Fold {
  return fold !== null && fold.width >= 0 && fold.x > 0 && fold.x + fold.width < width;
}
