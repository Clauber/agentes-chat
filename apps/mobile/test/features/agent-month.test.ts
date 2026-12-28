import { expect, test } from "bun:test";
import { calendarBox, calendarCells } from "../../src/features/agents/page/month";
import type { CellRun } from "../../src/features/browser/trail-pixels";

const TONES = { none: "#eeeeee", ahead: "#f8f8f8", ink: "#111111" };
/** A month of 30 days that begins on a Tuesday, on its 10th day. */
const MONTH = { days: 30, today: 10, first: 2, color: "indigo" as const, dark: false, tones: TONES };

/** The color of every cell of a day's square, by its place in the month's page. */
function dayOf(runs: CellRun[], day: number) {
  const at = MONTH.first + day - 1;
  const [x0, y0] = [(at % 7) * 13, Math.floor(at / 7) * 13];
  const seen = new Map<string, number>();
  for (const { color, cells } of runs)
    for (let i = 0; i < cells.length; i += 2) {
      const [x, y] = [cells[i] ?? 0, cells[i + 1] ?? 0];
      if (x >= x0 && x < x0 + 11 && y >= y0 && y < y0 + 11) seen.set(color, (seen.get(color) ?? 0) + 1);
    }
  return seen;
}

test("a day with nothing done is empty, one where all of it failed too, and the days to come are fainter", () => {
  const runs = calendarCells({
    ...MONTH,
    perDay: [
      { day: 2, runs: 4, failed: 0 },
      { day: 3, runs: 3, failed: 3 },
    ],
  });
  const [none, failed, ahead] = [1, 3, 11].map((day) => [...dayOf(runs, day).keys()]);
  expect([none, failed, ahead]).toEqual([[TONES.none], [TONES.none], [TONES.ahead]]);
  expect([...dayOf(runs, 2).keys()]).not.toContain(TONES.none);
});

test("the more a day did, the deeper its square, and the least still shows", () => {
  const runs = calendarCells({
    ...MONTH,
    perDay: [
      { day: 4, runs: 20, failed: 0 },
      { day: 5, runs: 10, failed: 0 },
      { day: 6, runs: 1, failed: 0 },
    ],
  });
  const busiest = [...dayOf(runs, 4)].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const deep = [4, 5, 6].map((day) => dayOf(runs, day).get(busiest) ?? 0);
  expect(deep[0]).toBeGreaterThan((deep[1] ?? 0) * 1.5);
  expect(deep[1]).toBeGreaterThan(deep[2] ?? 0);
  expect(dayOf(runs, 6).has(TONES.none)).toBe(false);
});

test("today alone has a line around it", () => {
  const runs = calendarCells({ ...MONTH, perDay: [] });
  const lined = Array.from({ length: MONTH.days }, (_, i) => i + 1).filter((day) => dayOf(runs, day).has(TONES.ink));
  expect(lined).toEqual([MONTH.today]);
});

test("a month that touches six weeks has room for all six", () => {
  // Thirty-one days from a Saturday, against twenty-eight from a Sunday.
  const [long, short] = [calendarBox(31, 6), calendarBox(28, 0)];
  expect([long.height, short.height]).toEqual([6 * 11 + 5 * 2, 4 * 11 + 3 * 2]);
  expect(long.width).toBe(7 * 11 + 6 * 2);
});
