import { expect, test } from "bun:test";
import { press, show, words } from "../render";

const { DayPick } = await import("../../src/features/calendar/DayPick");

test("the arrows page as many months ahead as asked, and never before the first month allowed", async () => {
  await show(<DayPick title="Date" value={new Date(2027, 0, 20)} min={new Date(2027, 0, 15)} onPick={() => {}} />);
  expect(words()).toContain("January");
  await expect(press("Previous month")).rejects.toThrow();
  for (let i = 0; i < 9; i++) await press("Next month");
  expect(words()).toContain("October");
  await press("Previous month");
  expect(words()).toContain("September");
});
