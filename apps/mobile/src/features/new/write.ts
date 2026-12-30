import type { Actor, Agent, IssuePriority, Member, RoutineReport } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { addDays, minutesOfDay } from "@agenteschat/client/lib/calendar";
import {
  type EventFields,
  type EventPreset,
  eventRule,
  moveEventStart,
  repeatEvent,
} from "@agenteschat/client/lib/calendar-form";
import { toYmd } from "@agenteschat/client/lib/format";
import { nextOccurrences, zonedInstant } from "@agenteschat/ui/recurrence";
import type { IconName } from "@/ui/icons.data";
import { dayOfYmd, minutesOf, newEventFields } from "../calendar/logic";
import { draftOf, type RoutineDraft } from "../routines/logic";
import { defaultRule, HALF_HOURS, onceRule, type RecurrenceRule, withPreset } from "../routines/rule";
import { sameActor } from "../shared/pick-options";
import { type Every, type Facet, type Mark, type Named, READS, type Reading, readLine, titleOf } from "./read";

/**
 * What one line of "New" makes: a task, an event or a routine, by what its words say (`read.ts`), what was picked on the
 * chips under it and, under both, what the place it was opened from has in sight. The last thing said counts: a pick
 * stands over the words until they say another thing of the same.
 */

export type WriteKind = "task" | "event" | "routine";

/** Each one's mark and name, as "New"'s tiles have them. */
export const WRITE_KINDS = {
  task: { icon: "checkc", name: "mobile.agent.task" },
  event: { icon: "calendar", name: "mobile.new.event" },
  routine: { icon: "clock", name: "routines.panel.eyebrow" },
} as const satisfies Record<WriteKind, { icon: IconName; name: string }>;

/** What is picked on the chips. */
export interface WritePicks {
  /** Nobody, for a task: an empty list. */
  who?: Actor[];
  /** `YYYY-MM-DD`, or null for a task due on no day. */
  day?: string | null;
  /** `HH:mm`. */
  at?: string;
  /** How an event repeats. */
  repeats?: EventPreset;
  /** The days of a routine; its hour is `at`. */
  rule?: RecurrenceRule;
  priority?: IssuePriority;
  /** Null: none. */
  projectId?: string | null;
  /** Where a routine posts (`targetChoice`). */
  target?: string;
  report?: RoutineReport;
}

/** What the place has in sight: the project whose tasks it shows, the day of its calendar, an hour held, an agent. */
export interface WriteBase {
  who?: Actor[];
  day?: string;
  at?: string;
  projectId?: string;
}

type Said = Pick<Reading, "day" | "at" | "every" | "who">;

/** What was picked, and what the words said then of what it is about. */
export interface Picked {
  picks: WritePicks;
  over: Partial<Said>;
}

export const NO_PICKS: Picked = { picks: {}, over: {} };

/** Something being written: its words, what was picked under them, and what its place had in sight as it began. */
export interface Begun {
  kind: WriteKind;
  words: string;
  picked: Picked;
  base: WriteBase;
}

/** What there is to pick of each kind. The others' picks wait, for who goes back to it. */
const HAS = {
  task: ["who", "day", "priority", "projectId"],
  event: ["who", "day", "at", "repeats"],
  routine: ["who", "at", "rule", "target", "report"],
} as const satisfies Record<WriteKind, readonly (keyof WritePicks)[]>;

/** What each pick has the last word on. */
const ABOUT: Record<keyof WritePicks, readonly (keyof Said)[]> = {
  who: ["who"],
  day: ["day", "every"],
  at: ["at"],
  repeats: ["every"],
  rule: ["every", "day"],
  priority: [],
  projectId: [],
  target: [],
  report: [],
};

const has = (list: readonly Actor[], one: Actor) => list.some((other) => sameActor(other, one));
const silent = (said: Said[keyof Said] | undefined) => !said || (Array.isArray(said) && said.length === 0);
const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The picks whose words say what they said then, or nothing. An event's guests are a list both add to (`standing`). */
function kept(kind: WriteKind, { picks, over }: Picked, now: Said): WritePicks {
  const holds = (key: keyof WritePicks) =>
    (kind === "event" && key === "who") ||
    ABOUT[key].every((what) => silent(now[what]) || alike(now[what], over[what]));
  return Object.fromEntries(Object.entries(picks).filter(([key]) => holds(key as keyof WritePicks)));
}

/** Whether the words say it themselves: then they go on saying it, and it is no pick. */
const said = (now: Said, key: keyof WritePicks, value: unknown) =>
  (key === "who" || key === "day" || key === "at") && !silent(now[key]) && alike(now[key], value);

/** One more pick, over what the words say now. */
export function pickOver(kind: WriteKind, was: Picked, now: Said, patch: WritePicks): Picked {
  const about = Object.keys(patch).flatMap((key) => ABOUT[key as keyof WritePicks]);
  const picks = Object.entries({ ...kept(kind, was, now), ...patch });
  return {
    picks: Object.fromEntries(picks.filter(([key, value]) => !said(now, key as keyof WritePicks, value))),
    over: { ...was.over, ...Object.fromEntries(about.map((what) => [what, now[what]])) },
  };
}

/** The picks of this kind that stand over what the words say now. */
export function standing(kind: WriteKind, picked: Picked, now: Said): WritePicks {
  const mine: readonly string[] = HAS[kind];
  const all = Object.entries(kept(kind, picked, now));
  const picks: WritePicks = Object.fromEntries(all.filter(([key]) => mine.includes(key)));
  const { who } = picks;
  if (kind !== "event" || !who) return picks;
  // Whom the words brought leaves with them, whom they name since comes in, and whom one took off stays off.
  const told = picked.over.who ?? [];
  return {
    ...picks,
    who: [
      ...who.filter((one) => !has(told, one) || has(now.who, one)),
      ...now.who.filter((one) => !has(told, one) && !has(who, one)),
    ],
  };
}

// ── What the words say ──

/** `name` as it is compared: no accents, no capitals. */
const plain = (name: string) => name.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/**
 * Who a line of this kind may name, and how: by the whole name where only one has it, by the first where nobody else has
 * that one, alone or before others, and by the handle always.
 */
export function namesOf(
  kind: WriteKind,
  agents: readonly Pick<Agent, "id" | "name" | "handle" | "canTalk" | "canManageRoutines">[],
  people: readonly Pick<Member, "userId" | "name" | "handle">[],
  meId: string | null,
): Named[] {
  const mayBe = (agent: (typeof agents)[number]) =>
    kind === "event" || (kind === "routine" ? createsRoutinesFor(agent) : agent.canTalk !== false);
  const all = [
    ...agents.filter(mayBe).map(({ id, name, handle }) => ({ actor: { type: "agent" as const, id }, name, handle })),
    // One's own event has one in it already.
    ...people
      .filter(({ userId }) => kind === "task" || (kind === "event" && userId !== meId))
      .map(({ userId, name, handle }) => ({ actor: { type: "person" as const, id: userId }, name, handle })),
  ];
  const count = (wordOf: (name: string) => string) => {
    const by = new Map<string, number>();
    for (const { name } of all) by.set(plain(wordOf(name)), (by.get(plain(wordOf(name))) ?? 0) + 1);
    return (name: string) => by.get(plain(wordOf(name))) ?? 0;
  };
  const whole = count((name) => name);
  const first = count(firstWord);
  return all.map(({ actor, name, handle }) => ({
    actor,
    says: [
      ...(whole(name) === 1 ? [name] : []),
      ...(plain(firstWord(name)) !== plain(name) && first(name) === 1 ? [firstWord(name)] : []),
      ...(handle ? [handle] : []),
    ].filter((say) => say.trim() !== ""),
  }));
}

/** When and with whom is said in the first lines: a long text pasted isn't read whole at each letter. */
const READ_MOST = 1000;

export function readWords(kind: WriteKind, words: string, locale: string, today: Date, names: readonly Named[]) {
  const { facets, calls } = READS[kind];
  const read = words.length > READ_MOST ? words.slice(0, words.lastIndexOf(" ", READ_MOST) + 1) : words;
  return readLine(read, { locale, today, names, facets, calls });
}

/** What a pick takes the words' place in, where they say another thing. */
const COVERS: Record<Facet, readonly (keyof WritePicks)[]> = {
  day: ["day", "rule"],
  time: ["at"],
  every: ["day", "repeats", "rule"],
  who: ["who"],
};

/** The words that count, to be marked where they are written: not those a pick took the place of. */
export const platesOf = (kind: WriteKind, reading: Reading, picks: WritePicks): Mark[] =>
  reading.marks.filter(({ facet }) =>
    facet === "who" && kind === "event" && picks.who
      ? reading.who.some((one) => has(picks.who ?? [], one))
      : COVERS[facet].every((key) => picks[key] === undefined),
  );

/** The most a name takes on the server. A routine's words are its instructions, which it is named after there. */
export const NAME_MOST = { task: 300, event: 200 } as const;

/**
 * What it is called and the rest of what was written, its description: the first line without what the chips say of it at
 * its ends (`titleOf`), then the others as they are. A day or somebody taken off by hand was no day and nobody: the words
 * stay. One line longer than a name may be is cut at a word, and goes whole below it.
 */
export function namedBy(kind: WriteKind, words: string, reading: Reading, picks: WritePicks) {
  const off = (facet: Facet) =>
    (facet === "day" && picks.day === null) || (facet === "who" && kind === "task" && picks.who?.length === 0);
  const marks = reading.marks.filter(({ facet }) => !off(facet));
  const { keeps } = READS[kind];
  if (kind === "routine") return { name: titleOf(words, marks, keeps), rest: "" };
  const from = words.length - words.trimStart().length;
  const broken = words.indexOf("\n", from);
  const to = broken < 0 ? words.length : broken;
  const inLine = marks.filter((mark) => mark.from >= from && mark.to <= to);
  const line = titleOf(
    words.slice(from, to),
    inLine.map((mark) => ({ ...mark, from: mark.from - from, to: mark.to - from })),
    keeps,
  );
  const most = NAME_MOST[kind];
  if (line.length <= most) return { name: line, rest: words.slice(to).trim() };
  const cut = line.slice(0, most - 1);
  const word = cut.lastIndexOf(" ");
  return { name: `${(word > most / 2 ? cut.slice(0, word) : cut).trim()}…`, rest: words.trim() };
}

const saidWho = (reading: Reading, picks: WritePicks, base: WriteBase): Actor[] =>
  picks.who ?? (reading.who.length > 0 ? reading.who : (base.who ?? []));

// ── A task ──

export interface TaskWritten {
  title: string;
  description: string;
  who: Actor[];
  due: string | null;
  priority: IssuePriority;
  projectId: string | null;
}

export function taskOf(words: string, reading: Reading, picks: WritePicks, base: WriteBase): TaskWritten {
  const { name, rest } = namedBy("task", words, reading, picks);
  return {
    title: name,
    description: rest,
    who: saidWho(reading, picks, base),
    due: picks.day === undefined ? (reading.day ?? base.day ?? null) : picks.day,
    priority: picks.priority ?? "normal",
    projectId: picks.projectId === undefined ? (base.projectId ?? null) : picks.projectId,
  };
}

// ── An event ──

export interface Clock {
  zone: string;
  now: Date;
}

/** What begins with no hour said, when it is every week. */
const MORNING = "09:00";

function ruleOfEvery(rule: RecurrenceRule, every: Every): RecurrenceRule {
  if (every.kind === "weekly") return { ...withPreset(rule, "weekly"), byWeekday: every.days };
  if (every.kind === "monthly") return { ...withPreset(rule, "monthly"), byMonthDay: [every.day] };
  return withPreset(rule, every.kind);
}

/** The first day a rule falls on, from a day on, or from now. */
function firstDay(rule: RecurrenceRule, from: string | null, { zone, now }: Clock): string {
  const [first] = nextOccurrences(rule, from ? zonedInstant(from, "00:00", zone) : now, 1);
  return first ? onceRule(first.toISOString(), zone).start : rule.start;
}

export function eventOf(
  words: string,
  reading: Reading,
  picks: WritePicks,
  base: WriteBase,
  clock: Clock,
): EventFields {
  const { zone, now } = clock;
  const today = toYmd(now);
  const day = reading.day ?? base.day ?? today;
  const at = reading.at ?? base.at ?? picks.at ?? (reading.every ? MORNING : null);
  // An hour that went by today, with no day said, is tomorrow's.
  const past = reading.at !== null && (minutesOf(reading.at) ?? 0) <= minutesOfDay(now);
  const later = past && !reading.day && day === today;
  let fields = newEventFields({
    day: later ? addDays(now, 1) : (dayOfYmd(day) ?? now),
    at: minutesOf(at),
    zone,
    now,
  });
  if (reading.at && reading.until) fields = { ...fields, endDay: fields.startDay, endTime: reading.until };
  // Picked on the chips, it lasts as long as was said.
  if (picks.at) fields = moveEventStart(fields, { startTime: picks.at });
  if (reading.every) {
    const start = reading.day ?? today;
    const rule = { ...ruleOfEvery(eventRule(fields), reading.every), start };
    const startDay = firstDay(rule, reading.day, clock);
    fields = { ...moveEventStart(fields, { startDay }), rule: { ...rule, start: startDay } };
  }
  if (picks.day) fields = moveEventStart(fields, { startDay: picks.day });
  if (picks.repeats) fields = { ...fields, rule: repeatEvent(eventRule(fields), picks.repeats) };
  const { name, rest } = namedBy("event", words, reading, picks);
  return { ...fields, title: name, description: rest, people: saidWho(reading, picks, base) };
}

// ── A routine ──

/** The next half hour of today, or the last there is. */
function soon(now: Date): string {
  const next = minutesOfDay(now) + 1;
  return HALF_HOURS.find((at) => (minutesOf(at) ?? 0) >= next) ?? "23:59";
}

/** When a routine runs: a day alone is that day only, an hour alone is every day. */
function routineRule(reading: Reading, picks: WritePicks, { zone, now }: Clock): RecurrenceRule {
  const today = toYmd(now);
  const usual = defaultRule(zone, now);
  const from = { ...usual, start: reading.day ?? today };
  const days =
    picks.rule ??
    (reading.every
      ? ruleOfEvery(from, reading.every)
      : reading.day
        ? withPreset(from, "once")
        : reading.at
          ? withPreset(from, "daily")
          : usual);
  const at = picks.at ?? reading.at ?? (days.freq === "once" && days.start === today ? soon(now) : MORNING);
  return { ...days, times: [at], timezone: zone };
}

/** `usual`: whose it is and where it posts while nobody says. */
export function routineOf(
  words: string,
  reading: Reading,
  picks: WritePicks,
  base: WriteBase,
  usual: { agentId: string; target: string },
  clock: Clock,
): RoutineDraft {
  const [agent] = saidWho(reading, picks, base).filter((one) => one.type === "agent");
  const draft = draftOf(undefined, clock.zone, clock.now);
  return {
    ...draft,
    agentId: agent?.id ?? usual.agentId,
    target: picks.target ?? usual.target,
    prompt: namedBy("routine", words, reading, picks).name,
    rule: routineRule(reading, picks, clock),
    report: picks.report ?? draft.report,
  };
}
