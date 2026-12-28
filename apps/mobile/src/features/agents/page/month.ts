import { type AgentColorName, gradientOf, mixHex } from "@agenteschat/ui/agent/engine";
import { bayer, CellGrid, type CellRun } from "../../browser/trail-pixels";
import type { MonthDay } from "../month-pixels";

/*
 * An agent's month as a page of a calendar: a square a day, in the agent's color, deeper the more it did that day. As
 * cell lists a Skia canvas replays. Pure TypeScript, so it runs in `bun test`.
 */

/** Points per cell. */
export const CALENDAR_CELL = 2;
const DAYS = 7;
const SQUARE = 11;
const STEP = SQUARE + 2;
/** How many cells a square's first rows stand in from its sides: round corners. */
const CORNER = [2, 1];

export interface CalendarTones {
  /** A day with nothing done, and one still to come. */
  none: string;
  ahead: string;
  /** The line around today. */
  ink: string;
}

/** The page's box for a month of `days` whose first falls on `first` (0: Sunday), in cells. */
export const calendarBox = (days: number, first: number) => ({
  width: DAYS * STEP - (STEP - SQUARE),
  height: Math.ceil((first + days) / DAYS) * STEP - (STEP - SQUARE),
});

export function calendarCells({
  days,
  today,
  first,
  perDay,
  color,
  dark,
  tones,
}: {
  days: number;
  today: number;
  first: number;
  perDay: readonly MonthDay[];
  color: AgentColorName;
  dark: boolean;
  tones: CalendarTones;
}): CellRun[] {
  const [light, deep] = gradientOf(color);
  const under = dark ? mixHex(deep, "#0c0d12", 0.45) : mixHex(light, "#ffffff", 0.45);
  const over = dark ? light : deep;
  const done = new Map(perDay.map((d) => [d.day, d.runs - d.failed]));
  const most = Math.max(1, ...done.values());
  const out = new CellGrid();
  for (let day = 1; day <= days; day++) {
    const at = first + day - 1;
    const x0 = (at % DAYS) * STEP;
    const y0 = Math.floor(at / DAYS) * STEP;
    const share = (done.get(day) ?? 0) / most;
    for (let y = 0; y < SQUARE; y++) {
      const fromEdge = Math.min(y, SQUARE - 1 - y);
      const inset = CORNER[fromEdge] ?? 0;
      // The least day still shows, and each square thins toward its top.
      const depth = share * 1.05 - 0.16 * (1 - y / SQUARE) + 0.04;
      for (let x = inset; x < SQUARE - inset; x++) {
        const edge = fromEdge === 0 || x === inset || x === SQUARE - 1 - inset;
        const fill = day > today ? tones.ahead : share <= 0 ? tones.none : depth > bayer(x, y) ? over : under;
        out.put(x0 + x, y0 + y, day === today && edge ? tones.ink : fill);
      }
    }
  }
  return out.runs();
}
