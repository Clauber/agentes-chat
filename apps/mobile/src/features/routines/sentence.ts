import { formatWallTime, keepWhole } from "@agenteschat/client/lib/format";
import { routineZoneNote } from "@agenteschat/client/lib/routines";
import type { TFunction } from "i18next";
import { presetOf, type RecurrenceRule, ruleSentence } from "./rule";

/**
 * A routine as the sentence it is (ADR 0339): "Toda quarta às 09:00, Nilo conta no #geral, só quando tiver novidade".
 * Each language has it whole, with its gaps in the order and between the marks that language wants. Here it is cut into
 * its plain words and its parts, which one reads and changes by pressing them. No React Native.
 */

/** What a routine's sentence says of it. `when`: its days and its hour in one, where they can't be told apart. */
export type SentencePart = "when" | "days" | "time" | "agent" | "where" | "report";

/** A stretch of the sentence: plain words, or one of its parts. */
export interface Piece {
  text: string;
  part?: SentencePart;
}

/** Stands round a gap's name while the words are put together: no language writes it. */
const MARK = "\u0001";

/** A translated sentence with its gaps filled: `say` is given what to write in each gap, and answers the whole. */
export function fillSentence<Gap extends string>(
  say: (gaps: Record<Gap, string>) => string,
  gaps: Record<Gap, readonly Piece[]>,
): Piece[] {
  const names = Object.keys(gaps) as Gap[];
  const marked = Object.fromEntries(names.map((name) => [name, `${MARK}${name}${MARK}`])) as Record<Gap, string>;
  return say(marked)
    .split(MARK)
    .flatMap((bit, i): readonly Piece[] => (i % 2 === 1 ? (gaps[bit as Gap] ?? []) : bit ? [{ text: bit }] : []));
}

const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** What two texts both end with. */
function sharedEnd(a: string, b: string): string {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return a.slice(a.length - n);
}

/**
 * What a language writes between the days and the hour: ", às " after most of them, " às " after one day of the week,
 * whose seven sentences hold it (it is what they share, from its first space on).
 */
export function hourJoints(t: TFunction): string[] {
  const before = (words: string) => words.split(MARK, 1)[0] ?? "";
  const shared = WEEK.map((day) => before(t(`teamWeek.every.${day}`, { time: MARK }))).reduce(sharedEnd);
  const at = shared.indexOf(" ");
  return [`, ${before(t("recurrence.s.at", { times: MARK }))}`, ...(at < 0 ? [] : [shared.slice(at)])];
}

/** A "when" cut at its hour: the days, what joins them, the hour, and what is said after it. Whole where it can't be. */
export function whenPieces(text: string, clock: string, joints: readonly string[]): Piece[] {
  const at = text.lastIndexOf(clock);
  const before = at < 0 ? "" : text.slice(0, at);
  const joint = joints.find((words) => words && before.length > words.length && before.endsWith(words));
  if (joint === undefined) return [{ text, part: "when" }];
  const after = text.slice(at + clock.length);
  return [
    { text: before.slice(0, before.length - joint.length), part: "days" },
    { text: joint },
    { text: clock, part: "time" },
    ...(after ? [{ text: after }] : []),
  ];
}

/** When a rule runs: its days and its hour apart where it has one of each, else all of it as one part. */
export function rulePieces(t: TFunction, locale: string, rule: RecurrenceRule): Piece[] {
  // The zone's name, said when it isn't this phone's, wraps among the other words.
  const zone = routineZoneNote(rule.timezone, locale).replaceAll("\u00a0", " ");
  const text = `${ruleSentence(t, locale, rule, new Date(), false)}${zone}`;
  const [time] = rule.times;
  if (!time || presetOf(rule) === "custom") return [{ text, part: "when" }];
  return whenPieces(text, keepWhole(formatWallTime(locale, time)), hourJoints(t));
}

/** The sentence as a screen reader says it, and as it is written where nothing in it is pressed. */
export const sentenceText = (pieces: readonly Piece[]) => pieces.map((piece) => piece.text).join("");

/**
 * What stands together on a line: a word, or a part with what touches it ("#geral,"), so no line begins with a comma.
 * A part always may begin one, which is where the languages written with no spaces turn.
 */
export function sentenceBoxes(pieces: readonly Piece[]): Piece[][] {
  const boxes: Piece[][] = [];
  let touches = false;
  for (const piece of pieces) {
    if (piece.part) {
      boxes.push([piece]);
      touches = true;
      continue;
    }
    for (const [i, word] of piece.text.split(" ").entries()) {
      if (i > 0) touches = false;
      if (!word) continue;
      const last = boxes.at(-1);
      if (touches && last) last.push({ text: word });
      else boxes.push([{ text: word }]);
      touches = true;
    }
  }
  return boxes;
}
