import { SPACE } from "@/ui/rhythm";

/**
 * The calendar's still head, in points: a line with the month's name, the letters of the week, the week, and what the
 * day has with no hour of its own. The hours go under it. Pure, so a test can read it.
 */

/** The number's plate, the marks under it, and a week's row: both of them with the air under. */
export const DAY = 38;
export const MARK = 5;
export const MARK_GAP = 3;
export const WEEK_ROW = DAY + SPACE[1] + MARK + SPACE[1] + 1;
/** The most weeks a month takes. */
export const MONTH_ROWS = 6;

/** The title's line, and what stands over and under it. */
const TITLE = 40;
const TITLE_LINE = 34;
const OVER_TITLE = 6;
const UNDER_TITLE = 10;
const LETTER_LINE = 16;

/** What the day has with no hour, a row each, and the most of them that show. */
export const LANE_ROW = 30;
export const LANE_GAP = SPACE[1];
export const LANE_ROWS = 2;
/** Over how many points what goes under the head's foot is lost in the page's color. */
export const FOOT_FADE = 14;

export interface HeadShape {
  bar: number;
  /** Where the title's line starts, and how tall it is. */
  title: number;
  titleLine: number;
  /** The letters, the week under them, and that week's foot. */
  letters: number;
  week: number;
  foot: number;
  /** A row of what has no hour. */
  laneRow: number;
  /** Where midnight stands in what scrolls: the same whatever the day has over it, so nothing in the hours ever jumps. */
  midnight: number;
}

/** `scale`: how much the letters grow, as far as the bars' do. */
export function headShape(bar: number, scale: number): HeadShape {
  const title = bar + OVER_TITLE;
  const titleLine = Math.max(TITLE, Math.ceil(TITLE_LINE * scale));
  const letters = title + titleLine + UNDER_TITLE;
  const week = letters + Math.ceil(LETTER_LINE * scale) + SPACE[1];
  const foot = week + WEEK_ROW;
  const laneRow = Math.ceil(LANE_ROW * scale);
  return {
    bar,
    title,
    titleLine,
    letters,
    week,
    foot,
    laneRow,
    midnight: foot + LANE_ROWS * (laneRow + LANE_GAP) + FOOT_FADE,
  };
}

/** How much the head's foot comes down for so many rows of what has no hour. */
export const laneTall = (shape: HeadShape, rows: number) => rows * (shape.laneRow + LANE_GAP);

/** The light's own size, in its cells of `LIGHT_CELL` points. */
export const LIGHT_CELL = 3;
/** Under the bar's foot where it comes up, and how high it goes over that. */
const LIGHT_FROM = 44;
const LIGHT_UP = 40;
/** What parts it from the words at each end of its way. */
export const LIGHT_AIR = SPACE[3];

/**
 * Where the sun (`rises` 6) or the moon (18) is at an hour of the day, from 0 where it comes up to 1 where it goes down;
 * less or more while it is under the world.
 */
export const lightWay = (hour: number, rises: number) => {
  "worklet";
  return ((((hour - rises) % 24) + 24) % 24) / 12;
};

/** How far under the bar's foot it stands there. */
export const lightUnder = (way: number) => {
  "worklet";
  return LIGHT_FROM - Math.sin(Math.PI * Math.min(1, Math.max(0, way))) * LIGHT_UP;
};
