import { describe, expect, test } from "bun:test";
import type { CalendarEvent, CalendarProposal } from "@agenteschat/client";
import { addDays, type CalItem } from "@agenteschat/client/lib/calendar";
import { itemKind } from "@agenteschat/client/lib/calendar-kind";
import {
  calendarSpan,
  clockOf,
  comesNext,
  dayAt,
  dayBlocks,
  dayIndex,
  dayInWeek,
  dayKinds,
  dayLane,
  dayOfYmd,
  eventTimes,
  HOUR,
  joinOf,
  minutesOf,
  monthTitle,
  monthWeeks,
  newEventFields,
  offersLodi,
  opensAt,
  ownRange,
  readRange,
  shortDate,
  weekDays,
  weekInMonth,
  weekOf,
  whereText,
} from "../../src/features/calendar/logic";
import { translator } from "./fixtures";

// The phone's Calendar (a day's hours, its week and its month): pure rules, on a Friday with sample items.
const t = await translator("en");
const FRIDAY = new Date(2026, 10, 27);
const SUNDAY = new Date(2026, 10, 29);
const at = (day: number, h: number, m = 0, month = 10) => new Date(2026, month, day, h, m);

const item = (over: Partial<CalItem> & Pick<CalItem, "key" | "kind" | "start" | "end">): CalItem => ({
  source: "person",
  title: over.key,
  allDay: false,
  recurring: false,
  people: [],
  ...over,
});
const MEET = "https://meet.google.com/abc-defg-hij";
const meeting = item({ key: "review", kind: "event", start: at(27, 14), end: at(27, 15), location: MEET });
const standup = item({ key: "standup", kind: "event", start: at(27, 9, 30), end: at(27, 10) });
const due = item({
  key: "due-128",
  kind: "deadline",
  source: "deadline",
  start: at(27, 0),
  end: at(28, 0),
  allDay: true,
  owner: { type: "agent", id: "a-iris" },
});
const reminder = item({
  key: "remind",
  kind: "reminder",
  source: "reminder",
  start: at(27, 18),
  end: at(27, 18, 30),
  agentId: "a-iris",
});
const monday = item({
  key: "planning",
  kind: "event",
  start: at(30, 10),
  end: at(30, 10, 45),
  call: true,
  channelId: "c-launch",
});
// Runs past midnight into the 10th.
const night = item({ key: "night", kind: "event", start: at(9, 23, 0, 11), end: at(10, 1, 0, 11) });
// An all-day event over three days of the next month.
const trip = item({
  key: "trip",
  kind: "event",
  start: at(2, 0, 0, 11),
  end: at(5, 0, 0, 11),
  allDay: true,
});
const items = [meeting, standup, due, reminder, monday, trip];
const proposal: CalendarProposal = {
  id: "p1",
  agentId: "a-theo",
  title: "Summer campaign",
  start: at(27, 16, 30).toISOString(),
  end: at(27, 17).toISOString(),
  participants: [],
  note: null,
  status: "pending",
};
const dismissed: CalendarProposal = {
  ...proposal,
  id: "p2",
  start: at(29, 10).toISOString(),
  end: at(29, 11).toISOString(),
  status: "dismissed",
};
const proposals = [proposal, dismissed];

describe("the month and its weeks", () => {
  test("a month's grid: its weeks from Sunday, the days outside it blank, four to six weeks", () => {
    // November 2026 starts on a Sunday: five weeks, the last with the 29th and the 30th.
    const november = monthWeeks(new Date(2026, 10, 1));
    expect(november).toHaveLength(5);
    expect(november[0]?.[0]).toEqual(new Date(2026, 10, 1));
    expect(november[4]?.map((d) => d?.getDate() ?? null)).toEqual([29, 30, null, null, null, null, null]);
    // February 2026: 28 days from a Sunday, four weeks; August 2026: 31 days from a Saturday, six.
    expect(monthWeeks(new Date(2026, 1, 1))).toHaveLength(4);
    const august = monthWeeks(new Date(2026, 7, 1));
    expect(august).toHaveLength(6);
    expect(august[0]?.filter(Boolean)).toHaveLength(1);
  });

  test("every day stands at its own place in the span, whatever its clocks do, and is found back there", () => {
    const span = calendarSpan(FRIDAY);
    const at = dayIndex(span, FRIDAY);
    expect(dayAt(span, at)).toEqual(FRIDAY);
    expect(weekDays(span, weekOf(at)).map((d) => d.getDate())).toEqual([22, 23, 24, 25, 26, 27, 28]);
    // Half a year on, past any change of the clocks.
    const later = new Date(2027, 4, 20);
    expect(dayIndex(span, later) - at).toBe(174);
    expect(dayAt(span, dayIndex(span, later))).toEqual(later);
    // A link to a day years away opens on the last there is.
    expect(dayIndex(span, new Date(2040, 0, 1))).toBe(span.days - 1);
    expect(dayIndex(span, new Date(1999, 0, 1))).toBe(0);
  });

  test("a day's week stands in its month's grid where the grid draws it", () => {
    for (const day of [FRIDAY, new Date(2026, 10, 1), new Date(2026, 7, 31), new Date(2026, 1, 28)]) {
      const row = monthWeeks(day).findIndex((week) => week.some((d) => d?.getTime() === day.getTime()));
      expect(weekInMonth(day)).toBe(row);
    }
  });

  test("a swipe of the week lands on the weekday that was chosen, and in today's own week on today", () => {
    const span = calendarSpan(FRIDAY);
    const here = weekOf(dayIndex(span, FRIDAY));
    const tuesday = new Date(2026, 10, 24);
    expect(dayInWeek(span, here + 1, FRIDAY, FRIDAY)).toEqual(new Date(2026, 11, 4));
    expect(dayInWeek(span, here - 1, tuesday, FRIDAY)).toEqual(new Date(2026, 10, 17));
    expect(dayInWeek(span, here, new Date(2026, 11, 1), FRIDAY)).toEqual(FRIDAY);
  });

  test("the title is the month, with its year only when it isn't this year's", () => {
    expect(monthTitle("pt-BR", new Date(2026, 10, 1), FRIDAY)).toBe("Novembro");
    expect(monthTitle("pt-BR", new Date(2027, 0, 1), FRIDAY)).toBe("Janeiro de 2027");
  });

  test("a short date drops the abbreviations' dots", () => {
    const words = shortDate("pt-BR", FRIDAY);
    expect(words).toContain("27");
    expect(words).not.toContain(".");
  });

  test("one read covers the month, the next one and the week before its first, the same for every day of it", () => {
    const november = { from: new Date(2026, 9, 25).toISOString(), to: new Date(2027, 0, 1).toISOString() };
    expect(readRange(new Date(2026, 10, 1))).toEqual(november);
    expect(readRange(FRIDAY)).toEqual(november);
  });

  test("one's own Google Calendar is asked for at most the 63 days the server reads, from the same start", () => {
    for (let month = 0; month < 24; month++) {
      const range = readRange(new Date(2026, month, 1));
      const own = ownRange(range);
      expect(own.from).toBe(range.from);
      const days = (Date.parse(own.to) - Date.parse(own.from)) / 86_400_000;
      expect(days).toBeLessThanOrEqual(63);
      expect(days).toBeGreaterThan(61);
    }
    const short = { from: at(1, 0).toISOString(), to: at(9, 0).toISOString() };
    expect(ownRange(short)).toEqual(short);
  });

  test("a day is marked by what it holds, in its order, three at most; a dismissed proposal none", () => {
    const month = (from: Date, to: Date, list = items) =>
      dayKinds(list, from.getMonth() === 10 ? proposals : [], from, to);
    const kinds = month(new Date(2026, 10, 1), new Date(2026, 11, 1));
    expect(Object.fromEntries(kinds)).toEqual({ "2026-11-27": ["task", "event", "meet"], "2026-11-30": ["call"] });
    // An all-day event on each of its days; one that only runs past midnight on the day it starts.
    const december = month(new Date(2026, 11, 1), new Date(2027, 0, 1), [...items, night]);
    expect([...december.keys()]).toEqual(["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-09"]);
  });

  test("a link's day and its hour read back, anything else to nothing", () => {
    expect(dayOfYmd("2026-11-27")).toEqual(FRIDAY);
    expect(dayOfYmd("27/11/2026")).toBeNull();
    expect(dayOfYmd("2026-02-30")).toBeNull();
    expect(dayOfYmd(undefined)).toBeNull();
    expect(minutesOf(clockOf(9 * 60 + 30))).toBe(570);
    expect(minutesOf("00:00")).toBe(0);
    expect(minutesOf("24:00")).toBeNull();
    expect(minutesOf("9:30")).toBeNull();
    expect(minutesOf(undefined)).toBeNull();
  });
});

describe("a day on its hours", () => {
  const blocks = (list: readonly CalItem[], day = FRIDAY, asked: readonly CalendarProposal[] = []) =>
    dayBlocks(list, asked, day, HOUR);
  const byKey = (list: ReturnType<typeof blocks>) => Object.fromEntries(list.map((b) => [b.item.key, b]));

  test("each thing stands at its hour, as tall as it lasts; what has no hour isn't there", () => {
    const { review, standup: early, ...others } = byKey(blocks(items));
    expect(Object.keys(others)).toEqual(["remind"]);
    expect((review?.y ?? 0) - (early?.y ?? 0)).toBe(4.5 * HOUR);
    expect(review?.tall).toBeGreaterThan(HOUR - 5);
    expect(review?.tall).toBeLessThan(HOUR);
  });

  test("a short one still has room for its name, unless something comes right after it", () => {
    const five = item({ key: "five", kind: "event", start: at(27, 9), end: at(27, 9, 5) });
    const next = item({ key: "next", kind: "event", start: at(27, 9, 20), end: at(27, 10) });
    expect(byKey(blocks([five])).five?.tall).toBe(30);
    const both = byKey(blocks([five, next]));
    expect((both.five?.y ?? 0) + (both.five?.tall ?? 0)).toBeLessThanOrEqual(both.next?.y ?? 0);
  });

  test("two at once share the width", () => {
    const other = item({ key: "other", kind: "event", start: at(27, 14), end: at(27, 15) });
    const both = byKey(blocks([meeting, other]));
    expect(both.review?.width).toBe(0.5);
    expect(both.other?.width).toBe(0.5);
    expect(both.review?.left).not.toBe(both.other?.left);
  });

  test("a time an agent proposes is answered where it stands, unless something is in its way; a dismissed one is gone", () => {
    expect(byKey(blocks([], FRIDAY, proposals))["p-p1"]?.card).toBe(true);
    expect(blocks([], SUNDAY, proposals)).toEqual([]);
    const right = item({ key: "right", kind: "event", start: at(27, 17), end: at(27, 18) });
    const crowded = byKey(blocks([right], FRIDAY, proposals))["p-p1"];
    expect(crowded?.card).toBe(false);
    // A press on it still finds what it asks.
    expect(crowded?.proposal?.id).toBe("p1");
  });

  test("what takes the whole day comes first over the hours, then the tasks due, each on its own days", () => {
    const away = item({ key: "away", kind: "event", start: at(27, 0), end: at(28, 0), allDay: true });
    expect(dayLane([due, meeting, away], FRIDAY).map((it) => it.key)).toEqual(["away", "due-128"]);
    expect(dayLane(items, new Date(2026, 11, 4)).map((it) => it.key)).toEqual(["trip"]);
    expect(dayLane(items, new Date(2026, 11, 5))).toEqual([]);
  });

  test("the hours open on what is on or about to be today, and on another day a little over its first thing", () => {
    expect(opensAt(blocks(items), HOUR, at(27, 14))).toBe(12 * 60 + 15);
    expect(opensAt(blocks(items), HOUR, at(27, 0, 20))).toBe(0);
    expect(opensAt(blocks(items), HOUR, null)).toBe(9 * 60);
    expect(opensAt([], HOUR, null)).toBe(8 * 60);
  });

  test("a day with nothing says what comes after it: an event, or a time still being asked for", () => {
    const saturday = addDays(FRIDAY, 1);
    expect(comesNext(items, proposals, saturday)?.key).toBe("planning");
    const asked = { ...proposal, start: at(29, 9).toISOString(), end: at(29, 10).toISOString() };
    expect(comesNext(items, [asked], saturday)?.key).toBe("p-p1");
    expect(comesNext(items, [], new Date(2026, 11, 20))).toBeNull();
  });
});

test("a new event starts at the next half hour, at nine on another day, or at the hour that was held", () => {
  const starts = (day: Date, now: Date, held: number | null = null) => {
    const { startDay, startTime, endDay, endTime } = newEventFields({ day, at: held, zone: "UTC", now });
    return [startDay, startTime, endDay, endTime];
  };
  expect(starts(FRIDAY, at(27, 14, 5))).toEqual(["2026-11-27", "14:30", "2026-11-27", "15:00"]);
  expect(starts(FRIDAY, at(27, 14, 30))).toEqual(["2026-11-27", "15:00", "2026-11-27", "15:30"]);
  expect(starts(FRIDAY, at(27, 23, 40))).toEqual(["2026-11-28", "00:00", "2026-11-28", "00:30"]);
  expect(starts(SUNDAY, at(27, 14, 5))).toEqual(["2026-11-29", "09:00", "2026-11-29", "09:30"]);
  expect(starts(FRIDAY, at(27, 14, 5), 9 * 60 + 30)).toEqual(["2026-11-27", "09:30", "2026-11-27", "10:00"]);
});

describe("what a thing of the calendar says", () => {
  const launch = { name: "launch", dm: false, voice: false };
  const daily = { name: "daily", dm: false, voice: true };
  const where = (it: CalItem, place: Parameters<typeof whereText>[3] = null) =>
    whereText(t, itemKind(it), it.location, place);

  test("where it is held, else what it is; a call in a channel the viewer can't see names none", () => {
    expect(where(meeting)).toBe("Google Meet");
    expect(where(monday, launch)).toBe("Call in #launch");
    expect(where(monday, daily)).toBe("daily");
    expect(where(monday, { name: "Maya", dm: true, voice: false })).toBe("Call with Maya");
    expect(where(monday)).toBe("Call");
    expect(where(standup)).toBe("Event");
    expect(where({ ...standup, location: "Room 2" })).toBe("Room 2");
    expect(where(due)).toBe("Task due");
    expect(where(reminder)).toBe("Reminder");
    // Never a whole link.
    expect(whereText(t, "event", "https://example.com/a-very-long-path/that-nobody-reads/at-all")).toBe("example.com");
  });

  test("Join: a call's channel where there are calls, the meeting's address, nothing for the rest", () => {
    expect(joinOf(monday, true)).toEqual({ channelId: "c-launch" });
    expect(joinOf(monday, false)).toBeNull();
    expect(joinOf({ ...monday, channelId: null }, true)).toBeNull();
    expect(joinOf(meeting, false)).toEqual({ url: "https://meet.google.com/abc-defg-hij" });
    expect(joinOf(standup, true)).toBeNull();
  });

  test("Lodi joins: only a meeting it may be sent to, on or for who may turn it on", () => {
    const o = { location: meeting.location, allDay: false, ways: ["meet"], on: false, maySend: true };
    expect(offersLodi(o)).toBe(true);
    expect(offersLodi({ ...o, ways: ["teams"] })).toBe(false);
    expect(offersLodi({ ...o, allDay: true })).toBe(false);
    expect(offersLodi({ ...o, maySend: false })).toBe(false);
    expect(offersLodi({ ...o, maySend: false, on: true })).toBe(true);
    expect(offersLodi({ ...o, location: "Room 2" })).toBe(false);
  });

  const iso = (d: Date) => d.toISOString();
  const times = (over: Partial<CalendarEvent>, now = at(27, 9), words = t, locale = "en") =>
    eventTimes(words, locale, over as CalendarEvent, now);

  test("an event's own time: its hours, then its day by name, and how near it is once it is near", () => {
    const review = { start: iso(at(27, 14)), end: iso(at(27, 14, 45)) };
    expect(times(review)).toEqual({ time: "2:00 PM to 2:45 PM", day: "Today" });
    expect(times(review, at(27, 13, 32)).day).toBe("Today, in 28 min");
    expect(times(review, at(27, 14, 10)).day).toBe("Today, now");
    expect(times(review, at(27, 15)).day).toBe("Today");
    // Midnight sharp is still that evening.
    expect(times({ start: iso(at(28, 22)), end: iso(at(29, 0)) })).toEqual({
      time: "10:00 PM to 12:00 AM",
      day: "Tomorrow",
    });
  });

  test("over midnight each end says its day, and one of whole days says which", () => {
    expect(times({ start: iso(at(28, 22)), end: iso(at(29, 1)) })).toEqual({
      time: "Tomorrow, 10:00 PM to Sun, Nov 29, 1:00 AM",
      day: null,
    });
    const days = (startDate: string, endDate: string) => times({ allDay: true, startDate, endDate });
    expect(days("2026-11-27", "2026-11-27")).toEqual({ time: "All day", day: "Today" });
    expect(days("2026-12-02", "2026-12-04")).toEqual({ time: "All day", day: "Wed, Dec 2 to Fri, Dec 4" });
  });

  test("days and times are each said the language's own way", async () => {
    const pt = await translator("pt-BR");
    const review = { start: iso(at(27, 14)), end: iso(at(27, 15)) };
    expect(times(review, at(27, 13, 32), pt, "pt-BR")).toEqual({ time: "14:00 às 15:00", day: "Hoje, em 28 min" });
    expect(times({ allDay: true, startDate: "2026-11-27", endDate: "2026-11-28" }, FRIDAY, pt, "pt-BR").day).toBe(
      "Hoje a Amanhã",
    );
  });
});
