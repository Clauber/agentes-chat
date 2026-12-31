import type { Actor } from "@agenteschat/client";
import { dateFormat, toYmd } from "@agenteschat/client/lib/format";
import { dayMonthOrder, uses12h } from "@agenteschat/i18n/format";
import { WEEKDAYS, type Weekday } from "@agenteschat/ui/recurrence";
import { SAYS, type Says } from "./read-words";

/**
 * Reads what a line of "New" already says of when and with whom ("Café com Ana sexta 15h"), as it is typed: on the
 * phone, by the words of the person's language (`read-words.ts`), with no model and nothing sent. What it understood is
 * marked in the line and shows on the chips under it, where one tap changes it. It reads less rather than wrong: a word
 * that may mean something else counts only before what can follow a day or an hour.
 */

export type Facet = "day" | "time" | "every" | "who";

/** What was understood, where it stands in the line. */
export interface Mark {
  from: number;
  to: number;
  facet: Facet;
}

export type Every =
  | { kind: "daily" | "business" }
  | { kind: "weekly"; days: Weekday[] }
  | { kind: "monthly"; day: number };

export interface Reading {
  /** In the line's order, none over another. */
  marks: Mark[];
  /** `YYYY-MM-DD`. */
  day: string | null;
  /** `HH:mm`, and when it ends. */
  at: string | null;
  until: string | null;
  every: Every | null;
  who: Actor[];
}

/** What each kind of thing reads: a task is due on a day and is somebody's, an event has guests, a routine an agent. */
export const READS = {
  task: { facets: ["day", "who"], calls: "agent", keeps: [] },
  event: { facets: ["day", "time", "every", "who"], calls: "with", keeps: ["who"] },
  routine: { facets: ["every", "day", "time", "who"], calls: "agent", keeps: [] },
} as const satisfies Record<string, Pick<ReadAs, "facets" | "calls"> & { keeps: readonly Facet[] }>;

/** Somebody the line may name: `says` are their name, their first name where it is only theirs, and their handle. */
export interface Named {
  actor: Actor;
  says: readonly string[];
}

export interface ReadAs {
  locale: string;
  today: Date;
  /** What is read; the rest stays words. */
  facets: readonly Facet[];
  names: readonly Named[];
  /**
   * Who a name needs before it: "with" for anybody ("com Ana"), or none for an agent, who is called by the name alone
   * ("Otto, revise…"), people only with an "@". The first only, or all of them.
   */
  calls: "with" | "agent";
}

// ── Words ──

const MARK = /\p{M}/u;
const LETTER = /[\p{L}\p{M}]/u;
const CAPITAL = /\p{Lu}/u;
const DIGIT = /[0-9]/;
/** Written with no space between words: each character is one of its own. As ranges: the phone may not know the scripts. */
const PACKED = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Letters that are no other with a mark over it. */
const PLAIN: Record<string, string> = { ı: "i", ł: "l", ø: "o", đ: "d", "’": "'", "‘": "'" };

/** `text` with no accents and no capitals, every character in the place it had. */
function foldKept(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    // The wide signs and digits of an Asian keyboard.
    const low = (code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : ch).toLowerCase();
    const [base = low, ...rest] = low.normalize("NFD");
    const plain = rest.every((mark) => MARK.test(mark)) ? (PLAIN[base] ?? base) : low;
    out += plain.length === ch.length ? plain : ch;
  }
  return out;
}

interface Token {
  text: string;
  from: number;
  to: number;
  kind: "number" | "word" | "packed" | "sign";
  /** Right after the one before, with no space. */
  glued: boolean;
  /** The first of a line. */
  leads: boolean;
}

const kindOf = (ch: string): Token["kind"] =>
  DIGIT.test(ch) ? "number" : PACKED.test(ch) ? "packed" : LETTER.test(ch) ? "word" : "sign";

function tokensOf(text: string): Token[] {
  const folded = foldKept(text);
  const tokens: Token[] = [];
  let at = 0;
  let leads = true;
  while (at < folded.length) {
    const ch = String.fromCodePoint(folded.codePointAt(at) ?? 0);
    if (ch.trim() === "") {
      leads ||= ch === "\n";
      at += ch.length;
      continue;
    }
    const kind = kindOf(ch);
    let to = at + ch.length;
    if (kind === "number" || kind === "word") while (to < folded.length && kindOf(folded[to] ?? "") === kind) to++;
    tokens.push({ text: folded.slice(at, to), from: at, to, kind, glued: tokens.at(-1)?.to === at, leads });
    leads = false;
    at = to;
  }
  return tokens;
}

/** Ways to say something, by their first word, the longest first. */
type Phrases = ReadonlyMap<string, readonly (readonly string[])[]>;

function phrases(...lists: (string | undefined)[]): Phrases {
  const by = new Map<string, string[][]>();
  for (const one of lists.flatMap((list) => list?.split("|") ?? [])) {
    const words = tokensOf(one).map((token) => token.text);
    const [first] = words;
    if (first) by.set(first, [...(by.get(first) ?? []), words]);
  }
  for (const list of by.values()) list.sort((a, b) => b.length - a.length);
  return by;
}

const keyOf = (one: string) =>
  tokensOf(one)
    .map((token) => token.text)
    .join(" ");

/** Each way to say one of several things, and which one it is. */
function indexed(lists: readonly string[]): { of: Phrases; at: ReadonlyMap<string, number> } {
  const at = new Map<string, number>();
  lists.forEach((list, i) => {
    for (const one of list.split("|")) if (one) at.set(keyOf(one), i);
  });
  return { of: phrases(...lists), at };
}

function compile(says: Says, locale: string) {
  // As a date has them ("12 de março", "12 marca"), and alone.
  const months = Array.from({ length: 12 }, (_, month) => {
    const day = new Date(Date.UTC(2026, month, 12));
    const said = (style: "long" | "short", alone: boolean) =>
      dateFormat(locale, { month: style, timeZone: "UTC", ...(alone ? {} : { day: "numeric" }) })
        .formatToParts(day)
        .find((part) => part.type === "month")?.value ?? "";
    return [said("long", false), said("long", true), said("short", false)]
      .filter((name) => LETTER.test(name) && !DIGIT.test(name))
      .join("|");
  });
  const { today, tomorrow, later, on, next, nth, the, every, daily, business, at, to, from, and, follows } = says;
  return {
    says,
    today: phrases(today),
    tomorrow: phrases(tomorrow),
    later: phrases(later),
    days: indexed(says.days),
    loose: new Set((says.loose?.split("|") ?? []).map(keyOf)),
    verbs: says.verbs?.split("|") ?? [],
    morning: phrases(says.morning),
    on: phrases(on),
    after: phrases(says.after),
    next: phrases(next),
    nextAfter: phrases(says.nextAfter),
    nth: phrases(nth),
    the: phrases(the),
    ordinal: phrases(says.ordinal),
    counts: phrases(says.counts),
    month: phrases(says.month),
    months: indexed(months),
    of: phrases("de|of|.|d'"),
    every: phrases(every),
    weekly: indexed(says.weekly ?? []),
    daily: phrases(daily),
    business: phrases(business),
    at: phrases(at),
    hour: phrases(says.hour),
    minute: phrases(says.minute),
    half: phrases(says.half),
    am: phrases(says.am),
    pm: phrases(says.pm),
    mid: phrases(says.mid),
    noon: phrases(says.noon),
    to: phrases(to),
    from: phrases(from),
    with: phrases(says.with),
    withAfter: phrases(says.withAfter),
    and: phrases(and, ","),
    follows: phrases(on, next, nth, the, every, daily, business, says.with, and, follows, today, tomorrow),
  };
}

type Words = ReturnType<typeof compile>;
const compiled = new Map<string, Words>();

function wordsOf(locale: string): Words {
  let words = compiled.get(locale);
  if (!words) {
    words = compile(SAYS[locale] ?? (SAYS.en as Says), locale);
    compiled.set(locale, words);
  }
  return words;
}

/** Who may be named, by the first word of what they are called, the longest first. */
type People = ReadonlyMap<string, readonly { words: readonly string[]; actor: Actor }[]>;
const known = new WeakMap<readonly Named[], People>();

/** Made once for a list of names: a workspace has hundreds, and the line is read again at each letter. */
function peopleOf(names: readonly Named[]): People {
  const made = known.get(names);
  if (made) return made;
  const people = new Map<string, { words: string[]; actor: Actor }[]>();
  for (const { actor, says } of names) {
    for (const one of says) {
      const words = tokensOf(one).map((token) => token.text);
      const [first] = words;
      if (first) people.set(first, [...(people.get(first) ?? []), { words, actor }]);
    }
  }
  for (const list of people.values()) list.sort((a, b) => b.words.length - a.words.length);
  known.set(names, people);
  return people;
}

// ── When ──

const two = (n: number) => String(n).padStart(2, "0");
const plus = (from: Date, days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
const lastOf = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** Something understood from a token on: what it says, the token after it, and whether nothing else could be meant. */
interface Found<T> {
  value: T;
  to: number;
  sure: boolean;
}

interface Hour {
  h: number;
  m: number;
  /** Which half of the day, where it is said. */
  half: "am" | "pm" | null;
  /** Written as nothing but an hour is: with its minutes, an "h", a part of the day. */
  full: boolean;
}

/** Finds days, hours and names in one line. */
function finder(text: string, { locale, today, names, calls }: ReadAs) {
  const w = wordsOf(locale);
  const tokens = tokensOf(text);
  const phraseAt = (i: number, of: Phrases): readonly string[] | null =>
    of.get(tokens[i]?.text ?? "")?.find((words) => words.every((word, n) => tokens[i + n]?.text === word)) ?? null;
  const held = (i: number, of: Phrases) => phraseAt(i, of)?.length ?? 0;
  const numberAt = (i: number, most: number, digits = 2): number | null => {
    const token = tokens[i];
    if (token?.kind !== "number" || token.text.length > digits) return null;
    const n = Number(token.text);
    return n <= most ? n : null;
  };
  const sign = (i: number, signs: string) => tokens[i]?.kind === "sign" && signs.includes(tokens[i]?.text ?? "");
  const glued = (i: number) => tokens[i]?.glued === true;

  /** What comes at `i` may come after a day or an hour: the end, another line, a sign, a little word, a verb. */
  const ends = (i: number): boolean => {
    const token = tokens[i];
    if (!token || token.leads || token.kind === "packed") return true;
    if (token.kind === "sign") return !(token.glued && (glued(i + 1) || "/%°º".includes(token.text)));
    if (held(i, w.follows) > 0 || held(i, w.days.of) > 0 || held(i, w.noon) > 0) return true;
    const hours = Math.max(held(i, w.at), held(i, w.from));
    if (hours > 0 && numberAt(i + hours, 24) !== null) return true;
    if (token.kind === "number") return hourAt(i, false) !== null;
    return token.text.length > 3 && w.verbs.some((verb) => token.text.endsWith(verb));
  };
  /** What a language glues or adds after a day or an hour ("金曜日までに"). */
  const past = (i: number) => i + held(i, w.after);

  const coming = (weekday: number, next: boolean): string => {
    const now = (today.getDay() + 6) % 7;
    const ahead = (weekday - now + 7) % 7 || 7;
    // "Next Friday" said on a Monday: the one of the week after.
    return toYmd(plus(today, next && ahead < 7 - now ? ahead + 7 : ahead));
  };
  const onDay = (day: number): string | null => {
    for (let ahead = 0; ahead < 12; ahead++) {
      const first = new Date(today.getFullYear(), today.getMonth() + ahead, 1);
      const last = lastOf(first.getFullYear(), first.getMonth());
      if (day <= last && (ahead > 0 || day >= today.getDate()))
        return toYmd(new Date(first.getFullYear(), first.getMonth(), day));
    }
    return null;
  };
  const onDate = (month: number, day: number, year: number | null): string | null => {
    const here = year ?? today.getFullYear();
    if (month < 0 || month > 11 || day < 1 || day > lastOf(here, month)) return null;
    const date = new Date(here, month, day);
    const gone = year === null && toYmd(date) < toYmd(today);
    return toYmd(gone ? new Date(here + 1, month, day) : date);
  };
  /** A year after a date: "de 2027", "/2027", ", 2027". */
  const yearAt = (i: number): { year: number | null; to: number } => {
    const at = i + (sign(i, "/.,") ? 1 : held(i, w.of));
    const year = tokens[at]?.kind === "number" && tokens[at]?.text.length === 4 ? Number(tokens[at]?.text) : 0;
    return year >= 2020 && year <= 2100 ? { year, to: at + 1 } : { year: null, to: i };
  };

  /** A day of the month with its month, whichever comes first. */
  const dateAt = (i: number): Found<string> | null => {
    // A month's name is another word too ("may 5 people come"): sure only as a date alone is written.
    const dated = (month: number, day: number | null, to: number, sure: boolean): Found<string> | null => {
      if (day === null) return null;
      const { year, to: end } = yearAt(to);
      const value = onDate(month, day, year);
      return value ? { value, to: end, sure: sure || year !== null } : null;
    };
    const named = phraseAt(i, w.months.of);
    if (named) {
      const at = i + named.length + held(i + named.length, w.of);
      const day = numberAt(at, 31);
      const ordinal = held(at + 1, w.ordinal);
      const month = w.months.at.get(named.join(" ")) ?? -1;
      return hourAt(at, false) ? null : dated(month, day, at + 1 + ordinal, ordinal > 0);
    }
    const first = numberAt(i, 31);
    if (first === null) return null;
    const month = held(i + 1, w.month);
    if (month > 0) {
      const at = i + 1 + month;
      return dated(first - 1, numberAt(at, 31), at + 1 + held(at + 1, w.ordinal), true);
    }
    // "12 de março", "12. März", "12th of March"
    const past = i + 1 + held(i + 1, w.ordinal);
    for (const at of [past + held(past, w.of), past, i + 1]) {
      const after = phraseAt(at, w.months.of);
      if (after) return dated(w.months.at.get(after.join(" ")) ?? -1, first, at + after.length, at > i + 1);
    }
    // "12/3", in the order the language writes it, and "12.3." where dots are its way
    const slash = sign(i + 1, "/");
    if (!glued(i + 1) || !glued(i + 2) || !(slash || (sign(i + 1, ".") && sign(i + 3, ".")))) return null;
    const second = numberAt(i + 2, 31);
    if (second === null || (first === 24 && second === 7)) return null;
    const [day, at] = dayMonthOrder(locale) === "dm" || !slash ? [first, second] : [second, first];
    return dated(at - 1, day, i + 3 + (slash ? 0 : 1), false);
  };

  /** A day by its name or its number, with nothing before it. */
  const plainDayAt = (i: number, next: boolean): Found<string> | null => {
    const ahead = (days: number, n: number) => ({ value: toYmd(plus(today, days)), to: i + n, sure: true });
    const later = held(i, w.later);
    if (later) return ahead(2, later);
    const tomorrow = held(i, w.tomorrow);
    if (tomorrow && !(i > 0 && held(i - 1, w.morning))) return ahead(1, tomorrow);
    const now = held(i, w.today);
    if (now) return ahead(0, now);
    const name = phraseAt(i, w.days.of);
    if (name) {
      const key = name.join(" ");
      const to = i + name.length;
      if (held(to, w.counts)) return null;
      const tail = held(to, w.nextAfter);
      const value = coming(w.days.at.get(key) ?? 0, next || tail > 0);
      return { value, to: to + tail, sure: tail > 0 || !w.loose.has(key) };
    }
    const date = dateAt(i);
    if (date) return date;
    // "dia 12", "el 12", "12th"
    const nth = held(i, w.nth);
    const at = i + (nth || held(i, w.the));
    const day = numberAt(at, 31);
    const ordinal = held(at + 1, w.ordinal);
    if (!day || held(at + 1 + ordinal, w.counts)) return null;
    if (at === i && (!ordinal || sign(at + 1, "."))) return null;
    if (hourAt(at, false)) return null;
    const dated = dateAt(at);
    if (dated) return dated;
    const value = onDay(day);
    return value ? { value, to: at + 1 + ordinal, sure: nth > 0 } : null;
  };

  const dayAt = (i: number): Found<string> | null => {
    const next = held(i, w.next);
    const on = held(i, w.on);
    const found =
      (next ? plainDayAt(i + next, true) : null) ?? (on ? plainDayAt(i + on, false) : null) ?? plainDayAt(i, false);
    return found && (found.sure || ends(found.to)) ? { ...found, to: past(found.to) } : null;
  };

  /** Every week on a day or several, every month on one, every day. */
  const everyAt = (i: number): Found<Every> | null => {
    const said = (value: Every, to: number): Found<Every> => ({ value, to: past(to), sure: true });
    const business = held(i, w.business);
    if (business) return said({ kind: "business" }, i + business);
    const every = held(i, w.every);
    const named = every ? phraseAt(i + every, w.days.of) : null;
    const byDay = named && !held(i + every + named.length, w.counts) ? named : null;
    const weekly = byDay ? null : phraseAt(i, w.weekly.of);
    if (byDay || (weekly && (w.loose.size === 0 || ends(i + weekly.length)))) {
      const first = byDay ? w.days.at.get(byDay.join(" ")) : w.weekly.at.get(weekly?.join(" ") ?? "");
      const days = [first ?? 0];
      let to = i + (byDay ? every + byDay.length : (weekly?.length ?? 0));
      for (;;) {
        const and = held(to, w.and);
        const at = to + and + held(to + and, w.every);
        const more = and ? phraseAt(at, w.days.of) : null;
        if (!more) break;
        days.push(w.days.at.get(more.join(" ")) ?? 0);
        to = at + more.length;
      }
      const sorted = [...new Set(days)].sort((a, b) => a - b);
      return said({ kind: "weekly", days: sorted.map((day) => WEEKDAYS[day] as Weekday) }, to);
    }
    // "todo dia 5", "every 5th"
    const nth = every ? held(i + every, w.nth) : 0;
    const day = every ? numberAt(i + every + nth, 31) : null;
    if (day) {
      const to = i + every + nth + 1;
      const ordinal = held(to, w.ordinal);
      if ((nth || ordinal) && !hourAt(to - 1, false)) return said({ kind: "monthly", day }, to + ordinal);
    }
    const daily = held(i, w.daily);
    return daily ? said({ kind: "daily" }, i + daily) : null;
  };

  /** A part of the day, before an hour or after it. */
  const partAt = (i: number): { half: Hour["half"]; n: number } | null => {
    const am = held(i, w.am);
    if (am) return { half: "am", n: am };
    const pm = held(i, w.pm);
    if (pm) return { half: "pm", n: pm };
    const mid = held(i, w.mid);
    return mid ? { half: null, n: mid } : null;
  };

  /** An hour, with nothing before it but a part of the day. `bare`: a number alone is one, `beside` whatever follows. */
  function hourAt(i: number, bare: boolean, beside = false): Found<Hour> | null {
    const before = partAt(i);
    const at = i + (before?.n ?? 0);
    const h = numberAt(at, 24);
    if (h === null) {
      const noon = held(i, w.noon);
      return noon ? { value: { h: 12, m: 0, half: null, full: true }, to: i + noon, sure: true } : null;
    }
    let to = at + 1;
    let m = 0;
    let full = before !== null;
    const minutes = (n: number) => (tokens[n]?.text.length === 2 ? numberAt(n, 59) : null);
    const dotted = sign(to, ".") && glued(to) && glued(to + 1) ? minutes(to + 1) : null;
    if (sign(to, ":") && glued(to) && glued(to + 1) && minutes(to + 1) !== null) {
      m = minutes(to + 1) ?? 0;
      to += 2;
      full = true;
    } else if (dotted !== null && (bare || held(to + 2, w.hour) || partAt(to + 2))) {
      m = dotted;
      to += 2;
      full = true;
    }
    const hour = held(to, w.hour);
    if (hour) {
      if (held(to + hour, w.counts)) return null;
      to += hour;
      full = true;
      const half = held(to, w.half);
      const more = minutes(to) ?? (w.says.minute ? numberAt(to, 59) : null);
      const minute = more === null ? 0 : held(to + 1, w.minute);
      if (half) {
        m = 30;
        to += half;
      } else if (more !== null && (glued(to) || minute)) {
        m = more;
        to += 1 + minute;
      }
    }
    const after = before ? null : partAt(to);
    if (after) {
      to += after.n;
      full = true;
    }
    if (!full && !(bare && (beside || ends(to)))) return null;
    const part = before ?? after;
    const half = part?.half ?? null;
    // Three o'clock alone is the afternoon's where the clock has twelve hours, and wherever only the number is said.
    const alone = part ? half === null : !full || w.says.minute !== undefined || uses12h(locale);
    const afternoon = alone && h >= 1 && h <= 5 && tokens[at]?.text.startsWith("0") === false;
    return { value: { h, m, half: afternoon ? "pm" : half, full }, to, sure: full };
  }

  const clock = ({ h, m, half }: Hour) => {
    const hour = half === "pm" && h < 12 ? h + 12 : half === "am" && h === 12 ? 0 : h % 24;
    return `${two(hour)}:${two(m)}`;
  };

  /** When it starts and, where it is said, when it ends. `beside`: right after a day, where "at 9" is nothing else. */
  const timeAt = (i: number, beside: boolean): Found<{ at: string; until: string | null; led: boolean }> | null => {
    const from = held(i, w.from);
    const at = held(i, w.at);
    const lead = Math.max(from, at);
    const first = hourAt(i + lead, lead > 0, beside && at > 0);
    // "3-4pm", "das 15 às 16h": only the second says it is an hour.
    const number = first ? null : numberAt(i + lead, 24);
    const mid = first ? first.to : i + lead + 1;
    const to = held(mid, w.to);
    const second = to && (first || number !== null) ? hourAt(mid + to + held(mid + to, w.at), true) : null;
    const start: Hour | null =
      first?.value ?? (number !== null && second?.value.full ? { h: number, m: 0, half: null, full: false } : null);
    if (!start) return null;
    if (!second)
      return first && (at > 0 || first.sure)
        ? { value: { at: clock(start), until: null, led: at > 0 }, to: past(first.to), sure: true }
        : null;
    const until = clock(second.value);
    const early = clock({ ...start, half: start.half ?? null });
    const late = clock({ ...start, half: "pm" });
    const starts = second.value.half === "pm" && start.half === null && late < until ? late : early;
    if (starts >= until)
      return first?.sure
        ? { value: { at: clock(start), until: null, led: at > 0 }, to: past(first.to), sure: true }
        : null;
    return { value: { at: starts, until, led: true }, to: past(second.to), sure: true };
  };

  // ── Who ──

  const people = peopleOf(names);
  const capital = (i: number) => {
    const token = tokens[i];
    return token !== undefined && (token.kind === "packed" || CAPITAL.test(text.slice(token.from, token.from + 1)));
  };
  /** Somebody's name; not where another word of a name follows it ("Ana Paula", and only Ana Lima is here). */
  const nameAt = (i: number, may: (actor: Actor) => boolean): Found<Actor> | null => {
    const found = people
      .get(tokens[i]?.text ?? "")
      ?.find(({ words, actor }) => may(actor) && words.every((word, n) => tokens[i + n]?.text === word));
    if (!found) return null;
    let to = i + found.words.length;
    const next = tokens[to];
    if (next?.kind === "word" && !next.glued && capital(to) && !ends(to)) return null;
    // "Otto'yla"
    if (sign(to, "'") && glued(to) && glued(to + 1) && tokens[to + 1]?.kind === "word") to += 2;
    return { value: found.actor, to, sure: true };
  };
  const anybody = () => true;
  const agent = (actor: Actor) => actor.type === "agent";

  const whoAt = (i: number): Found<Actor[]> | null => {
    if (sign(i, "@")) {
      const named = glued(i + 1) ? nameAt(i + 1, anybody) : null;
      return named ? { ...named, value: [named.value] } : null;
    }
    const lead = held(i, w.with);
    const may = calls === "agent" ? agent : anybody;
    if (lead) {
      const first = nameAt(i + lead + (sign(i + lead, "@") ? 1 : 0), may);
      if (first) {
        const all = [first.value];
        let to = first.to;
        while (calls === "with") {
          const and = held(to, w.and);
          const more = and ? nameAt(to + and + (sign(to + and, "@") ? 1 : 0), may) : null;
          if (!more) break;
          all.push(more.value);
          to = more.to;
        }
        return { value: all, to, sure: true };
      }
    }
    const alone = nameAt(i, may);
    if (!alone) return null;
    const after = held(alone.to, w.withAfter);
    if (after) return { value: [alone.value], to: alone.to + after, sure: true };
    if (calls === "with" || !capital(i)) return null;
    return i > 0 || sign(alone.to, ",:") ? { ...alone, value: [alone.value] } : null;
  };

  /** Whether something may begin at `i`: not in the middle of "v2", "1,5h" or "x@y". */
  const begins = (i: number) => {
    const token = tokens[i];
    const before = tokens[i - 1];
    if (!token?.glued || !before) return true;
    if (token.kind === "packed" || before.kind === "packed") return true;
    if (before.kind !== "sign") return false;
    return !(before.glued && ".,:/@-".includes(before.text));
  };
  const placeOf = (from: number, to: number) => ({ from: tokens[from]?.from ?? 0, to: tokens[to - 1]?.to ?? 0 });
  return { count: tokens.length, begins, everyAt, dayAt, timeAt, whoAt, placeOf };
}

export function readLine(text: string, as: ReadAs): Reading {
  const find = finder(text, as);
  const reading: Reading = { marks: [], day: null, at: null, until: null, every: null, who: [] };
  const wants = (facet: Facet) => as.facets.includes(facet);
  const mark = (facet: Facet, from: number, to: number) => {
    reading.marks.push({ ...find.placeOf(from, to), facet });
  };
  // One with its little word ("às 15h") is the hour, over one with none that may be how long it takes ("1h com Ana").
  let led = false;
  let dayEnds = -1;
  const step = (i: number): number => {
    if (!find.begins(i)) return i + 1;
    const every = find.everyAt(i);
    if (every) {
      if (wants("every") && !reading.every) {
        reading.every = every.value;
        mark("every", i, every.to);
      }
      dayEnds = every.to;
      return every.to;
    }
    const day = find.dayAt(i);
    if (day) {
      if (wants("day") && !reading.day) {
        reading.day = day.value;
        mark("day", i, day.to);
      }
      dayEnds = day.to;
      return day.to;
    }
    const time = find.timeAt(i, i === dayEnds);
    if (time) {
      if (wants("time") && (reading.at === null || (time.value.led && !led))) {
        reading.marks = reading.marks.filter(({ facet }) => facet !== "time");
        reading.at = time.value.at;
        reading.until = time.value.until;
        led = time.value.led;
        mark("time", i, time.to);
      }
      return time.to;
    }
    const who = find.whoAt(i);
    if (!who) return i + 1;
    const added = who.value.filter(({ type, id }) => !reading.who.some((one) => one.type === type && one.id === id));
    if (wants("who") && added.length > 0 && (as.calls === "with" || reading.who.length === 0)) {
      reading.who.push(...added);
      mark("who", i, who.to);
    }
    return who.to;
  };
  for (let i = 0; i < find.count; ) i = step(i);
  return reading;
}

/** Nothing but spaces and what joins words. */
const JOINS = /^[\s,;:.!–—-]*$/;
const EDGES = /[\s,;:–—-]/;
/** `text` with no spaces nor what joins words at its ends. */
function trimmed(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && EDGES.test(text[from] ?? "")) from++;
  while (to > from && EDGES.test(text[to - 1] ?? "")) to--;
  return text.slice(from, to);
}

/**
 * What it is called: the line without what was understood at its end and at its start, which the chips say. In the middle
 * of a sentence it stays, or the sentence would break, and so do the kinds in `keeps` at the end ("Café com Ana"). A line
 * with nothing else is called by all of it.
 */
export function titleOf(text: string, marks: readonly Mark[], keeps: readonly Facet[] = []): string {
  let from = 0;
  let to = text.length;
  const kept: string[] = [];
  for (const mark of [...marks].reverse()) {
    if (!JOINS.test(text.slice(mark.to, to))) break;
    if (keeps.includes(mark.facet)) kept.unshift(text.slice(mark.from, mark.to));
    to = mark.from;
  }
  for (const mark of marks) {
    if (mark.from >= to || !JOINS.test(text.slice(from, mark.from))) break;
    from = mark.to;
  }
  const rest = trimmed(text.slice(from, to));
  if (!rest) return text.trim();
  const [first = "", ...others] = rest;
  return [from > 0 ? first.toLocaleUpperCase() + others.join("") : rest, ...kept].join(" ");
}
