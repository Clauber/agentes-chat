import { type PlanStep, scriptLines, spelledOut } from "@agenteschat/adapters/browser-device";
import { readScript } from "@agenteschat/adapters/browser-script";
import type { JudgeAnswer, JudgeQuestion } from "../judge";
import { type PageRow, pageRows, wordsOf } from "./page-lines";

/**
 * What a request spells out of controls that only count up, as the steps of a drum machine (ADR 0341 §7): "the snare on
 * steps 29 to 32", "the kick on every odd one". The calibrated judge says it of each number the words have, while it
 * says where the piece begins, and it is done as the run opens: a model takes seconds to write what is already written.
 */
const MOST = { rows: 10, numbers: 16 };
/**
 * A number that is spelled out comes at 0.99 and 1. A row goes as a whole, and with one of them under this it is left to
 * the agent: a range to be copied elsewhere, or one of which only a part is meant, had some above it and some below.
 * `whole`: "every odd one" was never what it said of a row that wasn't asked for so.
 */
const SURE = { one: 0.99, whole: 0.95 };
/** So sure that on or off isn't all they ask of a row, it is the agent's: "C5 at 4" of a row that is only called Melody. */
const MORE = 0.75;
/** With several rows named, each of them has the number in some part of the words. At least so sure that it is this one's. */
const OF_THIS = 0.5;

const TO = "-|–|—|a|à|ao|até|ate|to|through|thru|until|bis|hasta|al|au";
const NUMBER = String.raw`(?<![\p{L}\d.,:/])(\d{1,4})(?:st|nd|rd|th|[ºª°])?(?![\p{L}\d]|[.,:/]\d)`;
const FROM_TO = new RegExp(`${NUMBER}\\s*(?:${TO})\\s*(?:(?:the|o|el|le|den|dem)\\s+)?${NUMBER}`, "giu");
/** "1,5,9,13": a list, where "1,5" may be a number of its own. */
const LIST = /(?<![\d.,])\d{1,2}(?:,\d{1,2}){2,}(?![\d.,]\d)/g;
/** The numbers in the words, and those between the two ends of a range. */
function numbersIn(piece: string): number[] {
  const words = piece.replace(LIST, (list) => list.replaceAll(",", ", "));
  const all = [...words.matchAll(new RegExp(NUMBER, "giu"))].map(([, n]) => Number(n));
  for (const [, from, to] of words.matchAll(FROM_TO))
    for (let n = Number(from) + 1; n < Number(to) && all.length <= MOST.numbers; n++) all.push(n);
  return [...new Set(all)];
}

const alike = (one: string, other: string) =>
  one === other || (Math.min(one.length, other.length) > 3 && (one.startsWith(other) || other.startsWith(one)));
/** The rows the words name, by a word that others of the page's rows don't have, unless there are few: "step" is every row's. */
function namedIn(rows: PageRow[], words: string[]): PageRow[] {
  const all = rows.map((row) => new Set(wordsOf(`${row.before} ${row.after}`)));
  const own = (word: string) => all.length < 4 || !all.every((name) => name.has(word));
  return rows.filter((_, i) => [...(all[i] ?? [])].some((word) => own(word) && words.some((one) => alike(one, word))));
}

const TASK = "The person sent this request from beside a page, for it to be done there.";
const WHOLE = {
  all: "Every one of them",
  odd: "Every odd one: 1, 3, 5 and so on",
  even: "Every even one: 2, 4, 6 and so on",
  none: "None of these: they name single ones by number, say nothing of this row, or it has to be worked out first",
};
const SAID = {
  all: "On or off is all of it: the row's own name says what they are",
  more: "There is more to it: the words also say what goes at these very ones, as which note, what color or how much, or have it worked out, and the row's own name doesn't say it",
};
const inWhole: Record<string, (n: number) => boolean> = {
  all: () => true,
  odd: (n) => n % 2 === 1,
  even: (n) => n % 2 === 0,
};
const ONE = {
  on: "On: their words place something at this one, by its name and its number, or in a run of numbers it is in",
  off: "Off: their words take away what is at this one",
  none: "Neither: the request says nothing of this one, names another with this number, or it has to be worked out first",
};
const top = (answer: JudgeAnswer | undefined): [option: string, p: number] =>
  Object.entries(answer?.probabilities ?? {}).sort(([, a], [, b]) => b - a)[0] ?? ["none", 0];

/**
 * The questions about one piece of a request, or all of it, and the lines their answers come to:
 * `set Snare, step {29-32} = on`. `as`: tells its questions from the ones of other pieces. `agent`: who the piece is of,
 * when several got the request.
 */
export function rowsAsked(page: string, piece: string, { as = "r", agent }: { as?: string; agent?: string } = {}) {
  const rows = namedIn(pageRows(page), wordsOf(piece)).slice(0, MOST.rows);
  const said = numbersIn(piece);
  const numbers = said.length > MOST.numbers ? [] : said;
  const mine = agent ? { agent, piece } : {};
  const called = ({ before, after }: PageRow, n: number | string) => `${before}${n}${after}`;
  const having = (n: number) => rows.filter(({ from, to }) => n >= from && n <= to);
  const questions: Record<string, JudgeQuestion> = {};
  const ask = (key: string, instructions: Record<string, string>, criteria: Record<string, string>) => {
    questions[`${as}${key}`] = { type: "choice", instructions: { ...instructions, ...mine }, criteria };
  };
  for (const [i, row] of rows.entries()) {
    const task = `${TASK} \`row\` is a row of controls on it, numbered from ${row.from} to ${row.to}. Which of them do the person's own words ask to be on? Go by what the request says of this very row, and not by what would suit it.`;
    ask(`${i}`, { task, row: called(row, "N") }, WHOLE);
    const more = `${TASK} \`row\` is a row of controls on it, each of them only on or off. At the ones their words ask for, is that all they ask? What they ask of the rest of the page, or beyond it, doesn't count.`;
    ask(`s${i}`, { task: more, row: called(row, "N") }, SAID);
  }
  for (const n of numbers) {
    const at = having(n);
    for (const row of at) {
      const task = `${TASK} What do the person's own words ask this one control of the page to be? Go by what the request says of this very control, and not by what would suit it.`;
      ask(`${rows.indexOf(row)}_${n}`, { task, control: called(row, n) }, ONE);
    }
    if (at.length < 2) continue;
    const task = `${TASK} These are the controls of the page with the number ${n}. At which of them do the person's own words place something? In lists that go together, as in “A, B and C at 1, 2 and 3”, the first goes with the first, the second with the second and so on.`;
    const each = Object.fromEntries(at.map((row) => [`o${rows.indexOf(row)}`, called(row, n)]));
    ask(`n${n}`, { task }, { ...each, several: "Several of these at once, each of them named", none: "None of these" });
  }

  const linesOf = (row: PageRow, i: number, answers: Record<string, JudgeAnswer>): string[] => {
    if ((answers[`${as}s${i}`]?.probabilities?.more ?? 0) >= MORE) return [];
    const set: Record<string, Set<number>> = { on: new Set(), off: new Set() };
    for (const n of numbers) {
      const [is, p] = top(answers[`${as}${i}_${n}`]);
      const which = answers[`${as}n${n}`]?.probabilities;
      if (is === "on" && which && (which[`o${i}`] ?? 0) + (which.several ?? 0) < OF_THIS) continue;
      if (is === "on" && p < SURE.one) return [];
      if (p >= SURE.one) set[is]?.add(n);
    }
    const [whole, p] = top(answers[`${as}${i}`]);
    const goes = p >= SURE.whole && inWhole[whole];
    // "Every odd one but 5" is for the agent to work out.
    if (goes && set.off?.size) return [];
    if (goes) for (let n = row.from; n <= row.to; n++) if (goes(n)) set.on?.add(n);
    return Object.entries(set).flatMap(([text, those]) => {
      const left = [...those].filter((n) => row.on.includes(n) === (text === "off")).sort((a, b) => a - b);
      const steps: PlanStep[] = left.map((n) => ({ action: "set", on: called(row, n), text }));
      const lines = scriptLines(steps);
      // Read back, it has to be those same steps: a name can hold what a script reads as something else.
      const same = JSON.stringify(spelledOut(readScript(lines.join("\n")).steps)) === JSON.stringify(steps);
      return same ? lines : [];
    });
  };
  return {
    questions,
    lines: (answers: Record<string, JudgeAnswer> | null | undefined) =>
      answers ? rows.flatMap((row, i) => linesOf(row, i, answers)) : [],
  };
}
