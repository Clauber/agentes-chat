/** Across the hours, in points from the page's side: their own column, and what stands beside it. */
export interface HoursShape {
  /** The column the hours are written in, to its end. */
  hours: number;
  /** Where their lines start, and what stands on them. */
  lines: number;
  /** The line of now, past its sun, which stands where the column ends. */
  now: number;
  sun: number;
}

const HOURS = 52;
/** From the column's end to each of them. */
const TO_SUN = 3;
const TO_LINES = 12;
const TO_NOW = 22;

/** `scale`: how much the hours' numbers grow, as far as the bars' words do. */
export function hoursShape(scale: number): HoursShape {
  const hours = Math.round(HOURS * scale);
  return { hours, sun: hours + TO_SUN, lines: hours + TO_LINES, now: hours + TO_NOW };
}

/** The sun of now, in its cells, and how far over its line it starts. */
export const SUN_CELL = 1.5;
export const SUN_UP = 8;
/** An hour's number this close to now's own gives its place to it. */
export const CLOSE = 14;
