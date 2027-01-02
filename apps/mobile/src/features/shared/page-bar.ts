import { DUO_BAR } from "@/ui/bar-size";

/**
 * Where a page's own parts stand by the system's bar: where the page starts, the line of the small title it draws there,
 * and how much of its top the bar covers. Pure: `usePageBar` reads the measures.
 */

/** The bar's buttons are this tall, and a small title's line with them. */
const LINE = 44;

export interface PageBarLines {
  /** Where the page starts, its own large title first. */
  bar: number;
  /** How much of its top the bar covers with a title in it: what stays right under the bar starts after that. */
  covers: number;
  /** The small title's line. */
  row: { top: number; height: number };
  /** What that line holds besides: the bar's buttons, those and the clock past them, or nothing. */
  beside: "buttons" | "clock" | "nothing";
}

/**
 * From where the bar ends (`bar`, 0 where no stack has one), the window's top inset and how far the bar goes on under its
 * buttons. `sooner`: how much nearer to the page's top it starts under a bar of the app's (`useSystemBar`).
 *
 * An iPhone Duo's isn't the line right under the clock (`DUO_BAR`). Closed or on its side it keeps its buttons at the
 * window's side, and a bar with nothing else of the system's ends where it starts: the page's large title has that line,
 * then the small one. Upright, the clock is on the line too, and the top inset is as tall as the bar.
 */
export function pageBarLines(bar: number, top: number, under: number, sooner = 0): PageBarLines {
  if (!bar) return { bar: top + LINE, covers: top + LINE, row: { top, height: LINE }, beside: "buttons" };
  // No other bar ends this near the window's top, nor this soon under the inset.
  if (bar < LINE || bar - top < LINE / 2) {
    const row = { top: DUO_BAR.line - sooner, height: LINE };
    return { bar, covers: DUO_BAR.end - sooner, row, beside: bar < LINE ? "nothing" : "clock" };
  }
  return { bar, covers: bar, row: { top, height: bar - top - under }, beside: "buttons" };
}
