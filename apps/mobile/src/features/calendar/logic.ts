import type { CalendarEvent, CalendarProposal, CalendarRange, SeriesScope } from "@agenteschat/client";
import {
  addDays,
  type CalItem,
  eventLink,
  isBarItem,
  layoutDay,
  mayJoin,
  minutesOfDay,
  onDay,
  type Placed,
  sameDay,
  startOfDay,
} from "@agenteschat/client/lib/calendar";
import { type EventFields, eventFields } from "@agenteschat/client/lib/calendar-form";
import { type CalKind, itemKind, proposalKind } from "@agenteschat/client/lib/calendar-kind";
import { MEETING_PLATFORMS } from "@agenteschat/client/lib/call-card";
import { clockHour, dateFormat, formatTime, toYmd, upperFirst } from "@agenteschat/client/lib/format";
import { workDuration } from "@agenteschat/client/lib/long-work";
import { eventMeeting } from "@agenteschat/ui/meeting-link";
import type { TFunction } from "i18next";
import { type RecurrenceRule, ruleSentence } from "../routines/rule";

/**
 * The calendar on the phone: a week over the hours of its chosen day, which unfolds into the month. Events, reminders,
 * tasks due and the times agents propose; routines have their own half (ADR 0053). Everything here is pure (no React
 * Native), so `bun test` runs it; the item model itself is the web's (`@agenteschat/client/lib/calendar`).
 */

/** A week of the grid: Sunday first, as the system's calendar in the languages the app speaks. */
const WEEK_DAYS = 7;
/** The month pager's months around this one: a year back, two ahead. */
export const MONTHS_BACK = 12;
export const MONTHS_AHEAD = 24;
/** The marks a day of the grid has room for. */
export const DAY_KINDS = 3;

/** The Sunday (local midnight) of the week `d` falls in. */
export const weekStartOf = (d: Date) => addDays(startOfDay(d), -d.getDay());

/** The first day (local midnight) of the month `d` falls in. */
export const monthStartOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);

/** The first day of the month `n` months after `month`'s. */
export const addMonths = (month: Date, n: number) => new Date(month.getFullYear(), month.getMonth() + n, 1);

/** The pager's months, oldest first: `MONTHS_BACK` before this month, this month, then `MONTHS_AHEAD`. */
export function pagerMonths(today: Date): Date[] {
  const here = monthStartOf(today);
  return Array.from({ length: MONTHS_BACK + 1 + MONTHS_AHEAD }, (_, i) => addMonths(here, i - MONTHS_BACK));
}

/**
 * A month's grid: its weeks, Sunday first, each seven cells; a cell outside the month is null (the grid leaves it
 * blank, as the system's calendar does). Four to six weeks, as the month needs.
 */
export function monthWeeks(month: Date): (Date | null)[][] {
  const first = monthStartOf(month);
  const next = addMonths(first, 1);
  const weeks: (Date | null)[][] = [];
  for (let start = weekStartOf(first); start < next; start = addDays(start, WEEK_DAYS))
    weeks.push(
      Array.from({ length: WEEK_DAYS }, (_, i) => addDays(start, i)).map((d) =>
        d.getMonth() === first.getMonth() ? d : null,
      ),
    );
  return weeks;
}

/** The weeks and the days the calendar pages through: from the first week of the pager's months to their last. */
export interface Span {
  /** The first day of all, a Sunday. */
  first: Date;
  weeks: number;
  days: number;
}

/** Days from one midnight to another, whichever of them the clock changes on. */
const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000);

export function calendarSpan(today: Date): Span {
  const here = monthStartOf(today);
  const first = weekStartOf(addMonths(here, -MONTHS_BACK));
  const weeks = Math.ceil(daysBetween(first, addMonths(here, MONTHS_AHEAD + 1)) / WEEK_DAYS);
  return { first, weeks, days: weeks * WEEK_DAYS };
}

/** Which of the span's days `d` is; a day past either end is the last there is. */
export const dayIndex = (span: Span, d: Date) =>
  Math.min(span.days - 1, Math.max(0, daysBetween(span.first, startOfDay(d))));
export const dayAt = (span: Span, index: number) => addDays(span.first, index);
/** The week a day is in, by its index. */
export const weekOf = (day: number) => Math.floor(day / WEEK_DAYS);
export const weekDays = (span: Span, week: number) =>
  Array.from({ length: WEEK_DAYS }, (_, i) => dayAt(span, week * WEEK_DAYS + i));

/** Which of its month's weeks a day is in, from 0. */
export const weekInMonth = (day: Date) => weekOf(daysBetween(weekStartOf(monthStartOf(day)), startOfDay(day)));

/** The day a swipe of the week lands on: today in today's own week, else the weekday that was chosen. */
export function dayInWeek(span: Span, week: number, chosen: Date, today: Date): Date {
  const now = dayIndex(span, today);
  return dayAt(span, weekOf(now) === week ? now : week * WEEK_DAYS + chosen.getDay());
}

/**
 * What the screen reads: the shown month with the week before its first one, so the days a swipe brings in from there
 * are already known, and the month after it. The same whichever of the month's days is chosen.
 */
export const readRange = (month: Date): { from: string; to: string } => ({
  from: addDays(weekStartOf(monthStartOf(month)), -WEEK_DAYS).toISOString(),
  to: addMonths(month, 2).toISOString(),
});

/** The longest the server reads of one's own Google Calendar at once is 63 days, and a clock may change in them. */
const OWN_DAYS = 62;
/** How much of that range is read of one's own Google Calendar: from its start, so the days before the month are there. */
export const ownRange = ({ from, to }: { from: string; to: string }): { from: string; to: string } => {
  const last = addDays(new Date(from), OWN_DAYS).toISOString();
  return { from, to: last < to ? last : to };
};

/** A `YYYY-MM-DD` back to its local midnight; null when it isn't one. */
export function dayOfYmd(ymd: unknown): Date | null {
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const day = new Date(y ?? 2000, (m ?? 1) - 1, d ?? 1);
  return toYmd(day) === ymd ? day : null;
}

/** "09:30", from its minutes of the day, and back; null when it isn't one. */
export const clockOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export function minutesOf(clock: unknown): number | null {
  const [, h, m] = (typeof clock === "string" && /^(\d{2}):(\d{2})$/.exec(clock)) || [];
  const minutes = Number(h) * 60 + Number(m);
  return minutes >= 0 && Number(h) < 24 && Number(m) < 60 ? minutes : null;
}

/**
 * A new event, half an hour long: on `day` at `at` (minutes of it), when those were chosen already; else on the next
 * half hour of today, or at 09:00 on another day.
 */
export function newEventFields({
  day,
  at = null,
  zone,
  now = new Date(),
}: {
  day: Date;
  at?: number | null;
  zone: string;
  now?: Date;
}): EventFields {
  // Late in the day the next half hour is the next day's first.
  const minutes = at ?? (sameDay(day, now) ? Math.ceil((minutesOfDay(now) + 1) / 30) * 30 : 9 * 60);
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
  return eventFields({ start, end: new Date(start.getTime() + 30 * 60_000) }, zone);
}

/** "sex, 27 de nov": a day with its weekday and month, short (an event's Dia, the form's day chips). */
export const shortDate = (locale: string, d: Date) =>
  dateFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(d).replace(/\./g, "");

/** Leave out the time and zone, which have their own rows in the form. */
export const repeatWord = (t: TFunction, locale: string, rule: RecurrenceRule) =>
  rule.freq === "once"
    ? t("calendar.form.noRepeat")
    : ruleSentence(t, locale, { ...rule, times: [] }, new Date(), false);

/** The large title: the month ("Novembro"), with its year when it isn't this year's ("Janeiro de 2028"). */
export const monthTitle = (locale: string, month: Date, today: Date) =>
  upperFirst(
    dateFormat(
      locale,
      month.getFullYear() === today.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" },
    ).format(month),
    locale,
  );

/** An agent's proposed time, laid out among the day's events as one of them. */
const asItem = (p: CalendarProposal): CalItem => ({
  key: `p-${p.id}`,
  kind: "event",
  source: "agent",
  title: p.title,
  start: new Date(p.start),
  end: new Date(p.end),
  allDay: false,
  recurring: false,
  agentId: p.agentId,
  owner: { type: "agent", id: p.agentId },
  people: p.participants,
  location: p.location ?? null,
  call: Boolean(p.callChannelId),
  channelId: p.callChannelId ?? null,
});

const pendingOf = (proposals: readonly CalendarProposal[]) => proposals.filter((p) => p.status === "pending");

/**
 * The kinds of what each day from `from` to `to` holds, by `YYYY-MM-DD`: each once, what takes the whole day first and
 * the rest by its hour, at most `DAY_KINDS`. A timed item counts on the day it starts, one that takes whole days on each.
 */
export function dayKinds(
  items: readonly CalItem[],
  proposals: readonly CalendarProposal[],
  from: Date,
  to: Date,
): Map<string, CalKind[]> {
  const held = new Map<string, { kind: CalKind; at: number }[]>();
  const put = (day: Date, kind: CalKind, at: number) => {
    if (day < from || day >= to) return;
    const ymd = toYmd(day);
    const there = held.get(ymd);
    if (there) there.push({ kind, at });
    else held.set(ymd, [{ kind, at }]);
  };
  for (const it of items) {
    const kind = itemKind(it);
    if (it.allDay) for (let d = startOfDay(it.start); d < it.end; d = addDays(d, 1)) put(d, kind, -1);
    else put(it.start, kind, it.start.getTime());
  }
  for (const p of pendingOf(proposals)) put(new Date(p.start), proposalKind(p), new Date(p.start).getTime());
  return new Map(
    [...held].map(([ymd, things]) => [
      ymd,
      [...new Set(things.sort((a, b) => a.at - b.at).map((thing) => thing.kind))].slice(0, DAY_KINDS),
    ]),
  );
}

/** What a day holds with no hour of its own: what takes the whole day, or runs over midnight, then the tasks due. */
export const dayLane = (items: readonly CalItem[], day: Date): CalItem[] =>
  items
    .filter((it) => isBarItem(it) && onDay(it, day))
    .sort(
      (a, b) => Number(a.kind === "deadline") - Number(b.kind === "deadline") || a.start.getTime() - b.start.getTime(),
    );

/** What says that one's own Google Calendar needs its sign-in again: a thing of the whole day, as its row is drawn. */
export const RECONNECT = "google-reconnect";
export const reconnectItem = (t: TFunction, day: Date): CalItem => ({
  key: RECONNECT,
  kind: "event",
  source: "google",
  title: t("calendar.external.reconnect"),
  start: day,
  end: addDays(day, 1),
  allDay: true,
  recurring: false,
  people: [],
});

/** An hour of the day, in points, at the default text size. */
export const HOUR = 62;
/** The least a block stands at that size, whatever its time: one line of words with air round it. */
const LEAST = 30;
/** Where there isn't even that before the next one: the line alone. */
const LINE = 20;
/** An agent's proposal with its two answers. */
export const PROPOSAL = 100;
/** Between a block and the next hour's line. */
const EDGE = 1;
const FOOT = 3;

/** Something of the day on its hours: where it stands, and how much of the width it has. */
export interface DayBlock extends Pick<Placed, "item" | "left" | "width" | "over" | "more"> {
  proposal: CalendarProposal | null;
  /** From midnight, and how tall, in points. */
  y: number;
  tall: number;
  /** A proposal with the room to be answered where it stands. Without it, it is a block that a press answers. */
  card: boolean;
}

/**
 * What a day holds on its hours, `hour` points each: what starts together shares the width, what starts later lies over
 * what is still on, and a short one is as tall as its words need, as long as nothing comes right after it.
 */
export function dayBlocks(
  items: readonly CalItem[],
  proposals: readonly CalendarProposal[],
  day: Date,
  hour: number,
): DayBlock[] {
  const asked = new Map(pendingOf(proposals).map((p) => [`p-${p.id}`, p]));
  const placed = layoutDay([...items, ...[...asked.values()].map(asItem)], day);
  const big = hour / HOUR;
  const at = (minutes: number) => (minutes / 60) * hour + EDGE;
  return placed.map((p) => {
    const y = at(p.top);
    const after = placed
      .filter((o) => o.top > p.top && !o.over && o.left < p.left + p.width && p.left < o.left + o.width)
      .reduce((least, o) => Math.min(least, at(o.top)), Number.POSITIVE_INFINITY);
    const long = (p.height / 60) * hour - FOOT;
    const tall = Math.max(long, Math.min(LEAST * big, Math.max(LINE * big, after - y - EDGE)));
    const proposal = p.more ? null : (asked.get(p.item.key) ?? null);
    const alone = !placed.some((o) => o !== p && o.top >= p.top && at(o.top) < y + PROPOSAL * big);
    return {
      item: p.item,
      left: p.left,
      width: p.width,
      over: p.over,
      ...(p.more ? { more: p.more } : {}),
      proposal,
      y,
      tall,
      card: proposal !== null && p.width === 1 && alone,
    };
  });
}

/** How far over now the hours open, in minutes: what was on a moment ago is still read. */
const BEFORE_NOW = 105;
/** The same over the first thing of a day, and where a day with nothing opens. */
const BEFORE_FIRST = 30;
const MORNING = 8 * 60;

/** Where the hours of a day open, in minutes from midnight. `now` is given for today alone. */
export function opensAt(blocks: readonly DayBlock[], hour: number, now: Date | null): number {
  if (now) return Math.max(0, minutesOfDay(now) - BEFORE_NOW);
  if (blocks.length === 0) return MORNING;
  const first = Math.min(...blocks.map((b) => b.y));
  return Math.max(0, ((first - EDGE) / hour) * 60 - BEFORE_FIRST);
}

/** Whether any of a day's things shows between two heights of its hours. */
export const inSight = (blocks: readonly DayBlock[], from: number, to: number) =>
  blocks.some((b) => b.y < to && b.y + b.tall > from);

/** The first thing there is after a day with none: an item or a proposed time. */
export function comesNext(
  items: readonly CalItem[],
  proposals: readonly CalendarProposal[],
  day: Date,
): CalItem | null {
  const from = addDays(startOfDay(day), 1);
  const after = [...items, ...pendingOf(proposals).map(asItem)].filter((it) => it.start >= from);
  return after.reduce<CalItem | null>((first, it) => (first && first.start <= it.start ? first : it), null);
}

/** "9:41": the hour as the line of now says it, in its narrow column, without the half of the day. */
export const nowText = (locale: string, now: Date) =>
  dateFormat(locale, { hour: clockHour(locale), minute: "2-digit" })
    .formatToParts(now)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();

/** Where a call is held: a channel (a voice one is named without the "#", its speaker beside it) or who a DM is with. */
export interface CallPlace {
  name: string;
  dm: boolean;
  voice: boolean;
}

const join = (t: TFunction, what: string, more: string) => t("mobile.calendar.line", { what, more });

/** What something is, in words: where it is held when it says, else its kind. `place`: null when it can't be seen. */
export function whereText(t: TFunction, kind: CalKind, location?: string | null, place?: CallPlace | null): string {
  switch (kind) {
    case "call":
      if (!place) return t("mobile.calendar.call");
      if (place.voice) return place.name;
      return place.dm
        ? t("mobile.calendar.callWith", { name: place.name })
        : t("mobile.calendar.callIn", { place: `#${place.name}` });
    case "meet":
    case "teams":
      return MEETING_PLATFORMS[kind].name;
    case "reminder":
      return t("channel.reminder");
    case "task":
      return t("mobile.calendar.taskDue");
    default:
      return eventLink(location)?.label ?? (location?.trim() || t("mobile.calendar.event"));
  }
}

/** How near an event is when it says how long there is until it. */
const SOON = 2 * 60 * 60_000;

/**
 * An event's own time, in two lines: its hours ("2:00 PM to 2:45 PM"), then its day, with how long there is until it
 * when it is near ("Today, in 28 min"). One that takes whole days says which, and one that goes on over midnight says
 * the day of each of its ends.
 */
export function eventTimes(
  t: TFunction,
  locale: string,
  e: Pick<CalendarEvent, "start" | "end" | "allDay" | "startDate" | "endDate">,
  now: Date,
): { time: string; day: string | null } {
  const today = startOfDay(now);
  const word = (d: Date) =>
    sameDay(d, today)
      ? t("calendar.today")
      : sameDay(d, addDays(today, 1))
        ? t("mobile.calendar.tomorrow")
        : upperFirst(shortDate(locale, d), locale);
  // Several languages say days and times apart ("Dal … al", "Dalle … alle").
  const days = (from: string, to: string) => t("mobile.calendar.dayRange", { from, to });
  if (e.allDay) {
    const first = dayOfYmd(e.startDate) ?? new Date(e.start);
    const last = dayOfYmd(e.endDate) ?? addDays(new Date(e.end), -1);
    return {
      time: t("calendar.allDay"),
      day: toYmd(first) >= toYmd(last) ? word(first) : days(word(first), word(last)),
    };
  }
  const [start, end] = [new Date(e.start), new Date(e.end)];
  const [from, to] = [formatTime(locale, e.start), formatTime(locale, e.end)];
  const left = start.getTime() - now.getTime();
  const near =
    left > 0 && left <= SOON
      ? t("followUps.inTime", { time: workDuration(t, left) })
      : left <= 0 && end > now
        ? t("common.now")
        : null;
  // Ending at midnight sharp is still that evening.
  if (sameDay(start, new Date(Math.max(end.getTime() - 1, start.getTime()))))
    return {
      time: t("mobile.calendar.timeRange", { from, to }),
      day: near ? join(t, word(start), near) : word(start),
    };
  return { time: days(join(t, word(start), from), join(t, word(end), to)), day: near && upperFirst(near, locale) };
}

/**
 * What Join opens: the channel's call (only on a server with calls, for who sees the channel), the outside meeting, or
 * nothing.
 */
export function joinOf(
  e: Partial<Pick<CalendarEvent, "call" | "channelId" | "location"> | Pick<CalItem, "call" | "channelId" | "location">>,
  calls: boolean,
): { channelId: string } | { url: string } | null {
  if (e.call) return calls && e.channelId ? { channelId: e.channelId } : null;
  const meeting = eventMeeting(e.location);
  return meeting && { url: meeting.url };
}

/** From this long before it starts, going in is the thing left to do. The meeting's own row opens it at any time. */
const JOIN_FROM_MS = 10 * 60_000;

/** Whether an event's tray offers the way in: it is on, or about to be. */
export const joinsNow = (e: Parameters<typeof mayJoin>[0], now: Date) =>
  mayJoin(e, now) && new Date(e.start).getTime() - JOIN_FROM_MS <= now.getTime();

/** Whether "Lodi joins" shows: an outside meeting this workspace may send it to, on now or for who may turn it on. */
export function offersLodi(o: {
  location: string | null | undefined;
  allDay: boolean;
  ways: readonly string[];
  on: boolean;
  maySend: boolean;
}): boolean {
  const meeting = eventMeeting(o.location);
  return Boolean(meeting && !o.allDay && o.ways.includes(meeting.platform) && (o.on || o.maySend));
}

/** Range events by the key their items use (an occurrence: its series and its start), as the web keeps them. */
export function eventsByKey(range: CalendarRange | undefined): Map<string, CalendarEvent> {
  const map = new Map<string, CalendarEvent>();
  for (const e of range?.events ?? [])
    map.set(e.occurrenceStart ? `${e.seriesId ?? e.id}@${e.occurrenceStart}` : e.id, e);
  return map;
}

/** A recurring event: a change or a delete asks which occurrences. */
export const isSeries = (e: CalendarEvent | undefined) => Boolean(e?.rule && e.rule.freq !== "once");

/** What an event just made is in the calendar: of one that repeats, its first day (`eventsByKey`). */
export const madeKey = (e: CalendarEvent) => (isSeries(e) ? `${e.seriesId ?? e.id}@${e.start}` : e.id);

/** What a change of one occurrence of a series says, given which ones it reaches. */
export const seriesOf = (e: CalendarEvent, scope: SeriesScope) => ({
  scope,
  occurrenceStart: e.occurrenceStart ?? e.start,
});
