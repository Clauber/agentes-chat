import { type Caret, type Typed, textDiff } from "./words";

/** Words the field was given, or came to hold, when (ms), and where the person's caret belongs in them. */
interface Words {
  text: string;
  at: number;
  caret: Caret;
}

/** Whose doing a place the field tells is: where the app asked for its caret, the system's own, or the person's. */
export type Whose = "app" | "system" | "person";

/** By then what the app gave a field, or asked of it, is there, however busy the phone. */
const REACHES_MS = 1000;
/** A tap tells its place right behind the finger that lifts. */
const TAP_MS = 100;
/** How many of the words it was given are kept: the ones it may still hold. */
const KEPT = 8;

const caretAt = (at: number): Caret => ({ start: at, end: at });
const same = (a: Caret, b: Caret | undefined) => a.start === b?.start && a.end === b.end;

/**
 * Where Android moves what is chosen as a field takes other words: to its share of them, and then a caret, as React
 * Native would have it, as far from their end as it was. That is the last one here, where it stays.
 */
function shoved({ start, end }: Caret, was: string, is: string): Caret[] {
  const share = (at: number) =>
    at > 0 && at < was.length ? Math.floor((at * is.length) / was.length) : at && is.length;
  const kept = { start: share(start), end: share(end) };
  return start < end ? [kept] : [kept, caretAt(Math.max(0, start + is.length - was.length))];
}

/**
 * The field one writes in, as the app can know it (ADR 0339). Words given to it are there a moment later, or never when
 * the person typed meanwhile. As they come Android moves its caret by itself, and tells that as it tells the person's
 * moves. This follows which words it may hold, where the caret belongs in them, and whose doing what it tells is: a
 * finger that lifted says so by itself, and any other place is the person's when the system couldn't have made it.
 */
export function followField(android: boolean) {
  /** The newest first. */
  let given: Words[] = [];
  /** Where it last said its caret is, and before that. */
  let told: Caret[] = [];
  /** Where the app asked for its caret lately, and when. */
  let asked: { place: Caret; at: number }[] = [];
  /** How many of the words it was given would have moved its caret, had they come before it last told. */
  let unheard = 0;
  /** When a finger last lifted from it, until its place is told. */
  let tapped = Number.NEGATIVE_INFINITY;

  const newest = () => given[0];
  const lately = (now: number) => asked.filter(({ at }) => now - at <= REACHES_MS);

  /**
   * What it held before it came to say `next`. Words given while the person types may not reach it: the system leaves
   * them aside, and tells what was typed over the ones before. Taken for a change of the newest, that would take out
   * what someone else had just written. So it is the one `next` changes least: nothing is told of a field that didn't
   * change.
   */
  const heldBefore = (next: string, now: number): string => {
    let base = newest()?.text ?? next;
    let least = Number.POSITIVE_INFINITY;
    for (const [i, { text }] of given.entries()) {
      // One given over a while ago is there no more.
      if (now - (given[i - 1]?.at ?? now) > REACHES_MS) break;
      const change = textDiff(text, next);
      const size = change ? change.remove + change.insert.length : least;
      if (size < least) [base, least] = [text, size];
    }
    return base;
  };

  /** Where its caret may be by the system's doing, or the app's before the person moved it. */
  const astray = (now: number): Caret[] => {
    const settled = given.findIndex(({ at }) => now - at > REACHES_MS);
    const held = [...(settled < 0 ? given : given.slice(0, settled + 1))].reverse();
    const asks = lately(now).map(({ place }) => place);
    // On a busy phone it is asked before the words that place is in are there: past their end it is at their end.
    const within = (text: string) => (place: Caret) => ({
      start: Math.min(place.start, text.length),
      end: Math.min(place.end, text.length),
    });
    const places = [...told.slice(0, 1), ...asks];
    let moved: Caret[][] = [];
    for (const [i, { text }] of held.entries()) {
      const before = held[i - 1];
      if (!before) continue;
      const early = asks.map(within(before.text));
      // Whatever it last told may have been in any of them.
      const from = [...moved.flatMap((way) => way.slice(-1)), ...told, ...early];
      moved = from.map((place) => shoved(place, before.text, text));
      places.push(...early, ...moved.flat());
    }
    return places;
  };

  /** The system told that place: of the words not heard of, how many are newer than the first ones to put it there. */
  const unheardAfter = (place: Caret): number => {
    for (let i = Math.min(unheard, given.length - 1) - 1; i >= 0; i--) {
      const [is, was] = [given[i], given[i + 1]];
      if (!is || !was) continue;
      const moved = told.flatMap((from) => shoved(from, was.text, is.text));
      if ([is.caret, ...moved].some((to) => same(place, to))) return i;
    }
    return 0;
  };

  return {
    /** The newest words, and the person's caret in them. */
    newest,
    /** A field comes with these words. Android's has its caret at their end, wherever it was asked to be. */
    comes: (text: string, caret: Caret = caretAt(text.length), now = Date.now()) => {
      given = [{ text, at: now, caret }];
      told = [caretAt(text.length)];
      asked = [];
      unheard = 0;
    },
    /** It is given other words, with the person's caret there. */
    takes: (text: string, caret: Caret, now = Date.now()) => {
      const [at] = told;
      const was = newest()?.text;
      if (at && was !== undefined && shoved(at, was, text).some((place) => !same(place, at))) unheard++;
      given = [{ text, at: now, caret }, ...given].slice(0, KEPT);
    },
    /** Where its caret is to be put, now that the app asks. */
    asks: (now = Date.now()): Caret | undefined => {
      const place = newest()?.caret;
      if (place) asked = [...lately(now), { place, at: now }];
      return place;
    },
    /** A finger lifted from it: the place it tells next is where the person pointed, whatever else it could be. */
    taps: (now = Date.now()) => {
      tapped = now;
    },
    /** The person typed, and it holds `next`: over what, and where. `belongs` says next where their caret is. */
    typed: (next: string, now = Date.now()): Typed => {
      const was = heldBefore(next, now);
      const at = android ? told[0] : undefined;
      // Wherever that was, the field's caret is behind what was typed. What was asked of it before is left aside.
      if (at) told = [caretAt(at.end + next.length - was.length)];
      given = [{ text: next, at: now, caret: caretAt(next.length) }];
      asked = [];
      unheard = 0;
      return { was, next, at };
    },
    /** Where the person's caret belongs now, in any words it may hold. */
    belongs: (where: (text: string) => Caret) => {
      given = given.map(({ text, at }) => ({ text, at, caret: where(text) }));
    },
    /** It tells its caret is there, in these words where its system says which (iOS). Whose doing, and in which words. */
    tells: (at: Caret, text?: string, now = Date.now()): { whose: Whose; said: string } => {
      // Whatever it is given it tells of as that comes, when it moves its caret: until then it holds the ones before.
      const recent = given.filter((words) => now - words.at <= REACHES_MS).length;
      const said = text ?? given[Math.min(unheard, recent, given.length - 1)]?.text ?? "";
      const pointed = now - tapped < TAP_MS;
      tapped = Number.NEGATIVE_INFINITY;
      const current = (pointed ? said : (text ?? newest()?.text)) === newest()?.text;
      const last = newest();
      if (last && current && same(at, last.caret)) {
        // Whatever it was given before is in. The newest may still be on their way, and so what was asked with them.
        told = [at];
        given = given.slice(0, 2);
        unheard = 0;
        return { whose: "app", said: last.text };
      }
      const system = android && !pointed && astray(now).some((place) => same(at, place));
      // A tap says nothing of the words still on their way, nor does the caret behind what was just typed.
      if (system && !same(at, told[0])) unheard = unheardAfter(at);
      told = system ? [at, ...told.slice(0, 1)] : [at];
      return { whose: system ? "system" : "person", said };
    },
  };
}
