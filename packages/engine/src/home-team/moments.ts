import { serverText } from "@agenteschat/i18n";
import { clockHour, formatList } from "@agenteschat/i18n/format";
import { type AppLocale, localeInfo } from "@agenteschat/i18n/locale";
import type { WatchLook } from "../watch";

/**
 * What the widget on a phone's Home Screen says of the person's agents while it shows no dashboard widget, and in which
 * light (ADR 0307, addendum of 2026-12-30). A phone draws it again whenever it likes, often hours after its last read:
 * one read is worded for the whole day ahead, and says less as it ages, never something it can no longer know.
 */

/** The sky over the team, by the phone's own clock. */
export type Light = "dawn" | "day" | "dusk" | "night";

export interface TeamAgent {
  id: string;
  name: string;
  look: WatchLook;
  /** Its workspace's accent, "#rrggbb": what the color `sky` is there (ADR 0193). */
  accent: string | null;
}

/** What the team is at, as one person may read it. */
export interface TeamNow {
  at: Date;
  /** Agents with a request waiting on the person, the latest first. */
  waiting: { agent: TeamAgent; line: string; url: string | null }[];
  /** Agents at work, the person's own work first. */
  working: { agent: TeamAgent; line: string | null; url: string | null }[];
  /** Agents whose work for the person stopped at a plan's or a budget's limit, `until` when, if that is known. */
  paused: { agent: TeamAgent; line: string; url: string | null; until: Date | null }[];
  /** The last one that finished something the person sees. */
  last: { name: string; at: Date } | null;
  /** Every agent the person can talk to, whoever was active last first. */
  team: TeamAgent[];
}

export interface TeamMoment {
  /** From when it shows (ms since the epoch), until the next one. */
  from: number;
  title: string;
  line: string;
  /** How wide the two are, in points, and how many lines `line` has: the picture leaves room for no more. */
  width: number;
  lines: 1 | 2;
  light: Light;
  /** Who is up, in the picture, and who rests in the places left. */
  up: TeamAgent[];
  low: TeamAgent[];
  /** Where a tap goes. */
  url: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The phone is asked to read again within this; past it, work says at what time it was seen. */
const FRESH = 30 * MINUTE;
/** Past this, nothing is said of who works. */
const KNOWN = 3 * HOUR;
const AHEAD = 24 * HOUR;
/** With this much room a line says what the first one is at; with less, who is at work. */
const WIDE = 150;
/** Every zone's clock turns on a quarter of an hour. */
const QUARTER = 15 * MINUTE;

const AGENTS = "agenteschat://agents";
const INBOX = "agenteschat://activity";

const lightAt = (hour: number): Light =>
  hour < 5 || hour >= 19 ? "night" : hour < 7 ? "dawn" : hour < 17 ? "day" : "dusk";

/** The sizes the phone writes the title and the line in, in points. */
const TITLE = 17;
const LINE = 13;
/** How much of its size a title that doesn't fit may lose, on the phone, before it is cut. */
const SHRUNK = 0.85;

/** About how wide a character is in the phones' own fonts, in parts of its size. */
const charWidth = (ch: string): number => {
  // Chinese, Japanese and Korean.
  if (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(ch)) return 1;
  if (/[\s.,:;·'’"!|()\-iíjltfrI]/.test(ch)) return 0.34;
  if (/[mwMW@…]/.test(ch)) return 0.88;
  return /[\p{Lu}\d\u0400-\u04ff]/u.test(ch) ? 0.64 : 0.56;
};
const widthOf = (text: string, size: number) => [...text].reduce((w, ch) => w + charWidth(ch), 0) * size;

/** "Ada, Lodi e Bento", "Ada, Lodi e mais 4": as many names as `room` holds. */
function names(all: readonly string[], locale: AppLocale, room: number): string {
  for (let shown = all.length; shown > 0; shown--) {
    const more = all.length - shown;
    const listed = all.slice(0, shown);
    if (more > 0) listed.push(serverText(locale, "notifications.namesMore", { count: String(more) }));
    const text = formatList(locale, listed);
    if (widthOf(text, LINE) <= room || shown === 1) return text;
  }
  return "";
}

export function teamMoments(
  now: TeamNow,
  o: {
    locale: AppLocale;
    timeZone: string;
    /** How wide the words may be, in points. */
    room: number;
    /** How many lines go under the title with these agents in the picture. */
    linesWith: (up: readonly TeamAgent[]) => 1 | 2;
  },
): TeamMoment[] {
  const { locale, timeZone, room } = o;
  const say = (key: string, vars: Record<string, string> = {}) => serverText(locale, `homeTeam.${key}`, vars);
  const hourFormat = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" });
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const tag = localeInfo(locale).intl;
  const clock = new Intl.DateTimeFormat(tag, { timeZone, hour: clockHour(tag), minute: "2-digit" });
  const read = now.at.getTime();

  /** "Ada terminou às 20:54", "ontem às 20:54"; older than that, an invitation. */
  const rest = (at: number) => {
    if (!now.last) return say("see");
    const { name } = now.last;
    const days = Math.round((Date.parse(dayFormat.format(at)) - Date.parse(dayFormat.format(now.last.at))) / AHEAD);
    const key = days === 0 ? "finished" : days === 1 ? "finishedYesterday" : null;
    return key ? say(key, { name, time: clock.format(now.last.at) }) : say("see");
  };

  /** Whoever isn't up, the ones there was something to say of first. */
  const resting = (up: readonly TeamAgent[]) => {
    const told = [...now.waiting, ...now.working, ...now.paused].map((w) => w.agent);
    const all = new Map([...told, ...now.team].map((a) => [a.id, a]));
    for (const { id } of up) all.delete(id);
    return [...all.values()];
  };

  // From the first limit's reset on, one of them may be back at work.
  const back = Math.min(...now.paused.map((p) => p.until?.getTime() ?? read + KNOWN));

  const saying = (at: number): Pick<TeamMoment, "title" | "line" | "up" | "url"> => {
    const age = at - read;
    const { waiting, working, paused } = now;
    const [asker] = waiting;
    if (asker && age < KNOWN) {
      const up = [...waiting, ...working].map((w) => w.agent);
      if (waiting.length > 1) {
        const who = waiting.map((w) => w.agent.name);
        return { title: say("waits", { count: `${who.length}` }), line: names(who, locale, room), up, url: INBOX };
      }
      const { name } = asker.agent;
      const title = say("nameWaits", { name });
      return widthOf(title, TITLE * SHRUNK) <= room
        ? { title, line: asker.line, up, url: asker.url ?? INBOX }
        : { title: say("waits", { count: "1" }), line: name, up, url: asker.url ?? INBOX };
    }
    const [first] = working;
    if (first && age < KNOWN) {
      const up = working.map((w) => w.agent);
      // The time leads: a line cut at its end still says it.
      const when = age < FRESH ? null : clock.format(now.at);
      const seen = (line: string | null) => [when, line].filter(Boolean).join(" · ");
      const { name } = first.agent;
      if (working.length > 1) {
        // What the first one is at, where it is read whole or has a second line; else who they are.
        const doing = room >= WIDE && !when && first.line ? `${name} · ${first.line}` : null;
        const fits = doing && (widthOf(doing, LINE) <= room || o.linesWith(up) === 2);
        const who = working.map((w) => w.agent.name);
        return {
          title: say("working", { count: `${who.length}` }),
          line: fits ? doing : seen(names(who, locale, room - (when ? widthOf(`${when} · `, LINE) : 0))),
          up,
          url: AGENTS,
        };
      }
      const url = first.url ?? AGENTS;
      const title = say("nameWorking", { name });
      return widthOf(title, TITLE * SHRUNK) <= room
        ? { title, line: seen(first.line), up, url }
        : { title: say("working", { count: "1" }), line: seen(name), up, url };
    }
    const [stopped] = paused;
    if (stopped && !asker && !first && at < back) {
      const { name } = stopped.agent;
      const title = say("namePaused", { name });
      if (paused.length > 1 || widthOf(title, TITLE * SHRUNK) > room) {
        const who = paused.map((p) => p.agent.name);
        return {
          title: say("paused", { count: `${who.length}` }),
          line: names(who, locale, room),
          up: [],
          url: AGENTS,
        };
      }
      // Further than a day away, a clock's time says nothing.
      const soon = stopped.until && stopped.until.getTime() - at < AHEAD;
      const line = soon ? say("resumes", { time: clock.format(stopped.until as Date) }) : stopped.line;
      return { title, line, up: [], url: stopped.url ?? AGENTS };
    }
    const quiet = !asker && !first && !stopped;
    if (quiet && now.team.length === 0) return { title: say("team"), line: say("create"), up: [], url: AGENTS };
    return {
      title: say(quiet && age < FRESH ? "quiet" : "team"),
      line: quiet ? rest(at) : say("see"),
      up: [],
      url: AGENTS,
    };
  };

  const light = (at: number) => lightAt(Number(hourFormat.format(at)));
  const turns = new Set([read, read + FRESH, read + KNOWN]);
  if (back < read + AHEAD) turns.add(back);
  for (let at = Math.ceil((read + 1) / QUARTER) * QUARTER; at < read + AHEAD; at += QUARTER) {
    if (light(at) !== light(at - QUARTER) || dayFormat.format(at) !== dayFormat.format(at - QUARTER)) turns.add(at);
  }
  const out: TeamMoment[] = [];
  for (const from of [...turns].sort((a, b) => a - b)) {
    const said = saying(from);
    const width = Math.min(room, Math.max(widthOf(said.title, TITLE), widthOf(said.line, LINE)));
    const lines = widthOf(said.line, LINE) > room ? o.linesWith(said.up) : 1;
    const next = { ...said, width, lines, light: light(from), low: resting(said.up) };
    const before = out.at(-1);
    const same =
      before &&
      before.title === next.title &&
      before.line === next.line &&
      before.light === next.light &&
      before.up.length === next.up.length;
    if (!same) out.push({ from, ...next });
  }
  return out;
}
