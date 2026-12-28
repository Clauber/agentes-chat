import { readScript } from "@agenteschat/adapters/browser-script";
import { ACTS_P, PAGE_CRITERIA } from "../auto-model";
import { escapeRegExp } from "../format";
import type { Judge, JudgeAnswer, JudgeQuestion } from "../judge";
import { rowsAsked } from "./device-rows";
import { calledAs, choiceOf, type PageLine, pageLine, pageLines, placesIn, wordsOf } from "./page-lines";

/**
 * What a request itself says of the page it was sent from beside, done as its run opens (ADR 0341 §7): a setting it
 * names, as the key of "a jingle in C major", a number that is a field's own, and the folded part its piece is made in.
 * The calibrated judge tells them in about a tenth of a second, while the message is stored. The person sees the first
 * of what they asked for before a model could have read the page, and what the agent then reads is the page as it is to
 * be worked on: a key changes the names of a melody's rows. Only what the request leaves no doubt of.
 */
export interface Opening {
  /** The request asks for things to be done on the page. */
  acts: boolean;
  /** `set Key = C`, one a setting. */
  lines: string[];
  /** `click Notes @ Bass`: the folded part that an agent alone with the request opens. */
  open?: string;
  /** `set Snare, step {29-32} = on`: what it spells out of the rows in sight, for an agent alone with it. */
  sets?: string[];
}

const MOST = { request: 4_000, fields: 16, numbers: 12, parts: 40, lines: 8 };
/**
 * The person's message waits for this. The judge takes a tenth of a second, and on a busy server its answer has been
 * half a second late: an agent that starts without it spends four on what was already told.
 */
export const ASK_MS = 1_000;
const FOLDED = " collapsed";
/**
 * How sure a folded part has to be, and how much surer than anything else, unless the words it is asked for with say
 * the whole of its name: "the bass notes". `there`: how likely the piece also begins beside its button, asked apart.
 * Every part opened for nothing was under it, as a page's "Pads" for a harmony whose notes are in sight.
 */
const OPENS = { sure: 0.45, times: 2, there: 0.35 };

const TASK = "The person sent this request from beside a page, for it to be done there.";
/**
 * `sure`: how sure to be. A setting's answer counts together with `meantSo`'s. A number that is another thing's, or one
 * to be added to what is there, was never above a field's.
 */
const ASKS = {
  setting: {
    sure: 0.8,
    task: `${TASK} Which of these do their own words ask this setting of the page to be? Go by what the request says, and not by what would suit it.`,
    none: "None: the request doesn't say, or it is about something else than this setting",
  },
  field: {
    sure: 0.96,
    task: `${TASK} Which of the numbers in it is what this field of the page is to hold, as it stands? Go by what the request says of this very field.`,
    none: "None: the request says no value for this field, or one that has to be worked out first",
  },
};
/**
 * Asked beside it of each setting: a request for music that ends "I want to hear the music grow" would have had the
 * button “Music” of a group “What plays” pressed. Of 86 requests, half of them with such a word meant otherwise, six
 * set something wrong without this and at most one with it. Two to four of the 32 asked for are left to the agent.
 */
const meantSo = ({ line, now, values }: Field, request: string): JudgeQuestion => {
  const there = values.flatMap(({ text }) => wordsAround(request, text) ?? []);
  return {
    type: "choice",
    instructions: {
      task: `${TASK} The page has a few values for one thing of it, which \`setting\` names: one of \`values\` always holds. A word of theirs may stand in the request for something else, as “light” does in “a light lunch”. Do the person's own words say what this very setting is to be?`,
      setting: calledAs(line),
      values: values.map(({ text }) => text).join(" | "),
      now: now || "empty",
      ...(there.length ? { in_the_request: there.map((words) => `“${words}”`).join(", ") } : {}),
    },
    criteria: {
      says: "They say it: one of these is asked for as this setting",
      other:
        "They use such a word for something else: a thing to make, to write or to change, or what the work is about",
      none: "They say nothing of it",
    },
  };
};
/** A value as the request has it, or as more than one of it, with the words it stands among. */
function wordsAround(request: string, value: string): string | undefined {
  const found = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}s?(?![\\p{L}\\p{N}])`, "iu").exec(request);
  return found ? around(request, found.index, found[0].length, 40) : undefined;
}
const around = (request: string, at: number, length: number, room = 30) =>
  request.slice(Math.max(0, at - room), at + length + room).replace(/\s+/g, " ");
interface Field {
  as: keyof typeof ASKS;
  line: PageLine;
  now: string;
  /** What it may be given: as the judge reads it, and as it is written there. */
  values: { says: string; text: string }[];
  /** The page has a button for each of its values. */
  buttons?: true;
}

const choice = (instructions: JudgeQuestion["instructions"], all: string[], none: string): JudgeQuestion => ({
  type: "choice",
  instructions,
  criteria: { ...Object.fromEntries(all.map((one, i) => [`o${i}`, one])), none },
});
/** The one it chose, by its place in `all`. `times`: how much surer than the next. */
function chosen(answer: JudgeAnswer | undefined, sure: number, times = 1): number | undefined {
  const [first, next] = Object.entries(answer?.probabilities ?? {}).sort(([, a], [, b]) => b - a);
  if (!first || first[0] === "none" || first[1] < Math.max(sure, times * (next?.[1] ?? 0))) return;
  return Number(first[0].slice(1));
}

/** A field for numbers takes them with a point. One whose sign may stand for thousands is left to the agent. */
function writtenIn(kind: string, number: string) {
  if (!["number", "range", "slider"].includes(kind)) return number;
  return /^\d+([.,]\d{1,2})?$/.test(number) ? number.replace(",", ".") : undefined;
}

function fieldsOf(page: string, request: string): Field[] {
  const numbers = [...request.matchAll(/\d+(?:[.,:]\d+)*/g)].slice(0, MOST.numbers).map(({ 0: number, index }) => {
    return { number, says: `${number}, as in “${around(request, index, number.length)}”` };
  });
  const [settings, fields]: [Field[], Field[]] = [[], []];
  for (const line of pageLines(page).flatMap((text) => pageLine(text) ?? [])) {
    const { kind, holds } = line;
    const [, option = "", options] = /^ = "(.*)" \[(.*)\]$/.exec(holds) ?? [];
    const valued = (all: string[]) => all.flatMap((text) => (text ? [{ says: text, text }] : []));
    if (kind === "select" && options)
      settings.push({ as: "setting", line, now: option, values: valued(options.split(" | ")) });
    const one = choiceOf(line);
    if (one) {
      const called = { ...line, name: one.name, by: "" };
      settings.push({ as: "setting", line: called, now: line.name, values: valued(one.all), buttons: true });
    }
    const [, now = ""] = /^ = "?([\d.,:%+ -]*)"?$/.exec(holds) ?? [];
    if (!["text", "number", "tel", "range", "slider"].includes(kind) || (holds && !now)) continue;
    const values = numbers.flatMap(({ number, says }) => {
      const text = writtenIn(kind, number);
      return text ? [{ says, text }] : [];
    });
    if (values.length) fields.push({ as: "field", line, now, values });
  }
  return [...settings.slice(0, MOST.fields), ...fields.slice(0, MOST.fields)];
}

/** A line of a script, when it reads back as that one step on that control. */
function sound(verb: "set" | "click", line: PageLine, text?: string): string | undefined {
  const said = `${verb} ${calledAs(line)}${text === undefined ? "" : ` = ${text}`}`;
  const { steps, bad } = readScript(said);
  const [step, another] = steps;
  const same = step?.action === verb && step.on === line.name && (step.in ?? "") === line.by && step.text === text;
  return same && !another && !bad && !/[{}]/.test(said) ? said : undefined;
}

/** The parts of a page that are folded, by the buttons that open them, and what it shows of its controls. */
export function foldedIn(lines: string[]) {
  const shut = lines.filter((line) => line.endsWith(FOLDED)).slice(0, MOST.parts);
  return { folded: shut.flatMap((line) => pageLine(line) ?? []), sight: lines.filter((line) => !shut.includes(line)) };
}
/**
 * Which one an agent has to open first. `mine`: its piece of a request that several got. Asked with what is in sight
 * in the state: without it a part is opened for what stands beside its button.
 */
export function whichToOpen(folded: PageLine[], mine?: { agent: string; piece: string }): JudgeQuestion {
  const page =
    "Parts of that page are folded, with these buttons to open them. `in_sight` is what the page shows of its controls now.";
  const task = mine
    ? `The request went to all of these agents at once, and each does their own piece of it on one page. ${page} Which folded part does this agent have to open before anything else, since what its piece is made with is in there and not in sight?`
    : `One agent does this whole request on a page. ${page} Which folded part does the agent have to open before anything else, since what the request is done with is in there and not in sight?`;
  const parts = folded.map(({ kind, name, by }) => `${kind} "${name}"${by ? ` by "${by}"` : ""}`);
  return choice(
    { task, ...mine },
    parts,
    "None: what it needs is in sight, or nothing says that it is in one of these",
  );
}
/**
 * `inSight`: the words place something in rows that the page shows, so only a part they name is opened as well.
 * `begins`: how likely the piece begins beside that button, by the judge's other answer.
 */
export function toOpen(
  folded: PageLine[],
  answer: JudgeAnswer | undefined,
  said: string,
  inSight: boolean,
  begins: (line: PageLine) => number = () => 1,
): string | undefined {
  const line = folded[chosen(answer, OPENS.sure) ?? -1];
  if (!line) return;
  const words = wordsOf(said);
  const named = wordsOf(calledAs(line)).every((word) => words.includes(word));
  const sure = !inSight && begins(line) >= OPENS.there && chosen(answer, OPENS.sure, OPENS.times) !== undefined;
  return named || sure ? sound("click", line) : undefined;
}

/** `alone`: no other agent got the same request. What each of several opens, and does in the rows, goes with its piece. */
export async function openingFor(
  judge: Judge | undefined,
  { orgId, request, page, alone }: { orgId: string; request: string; page: string; alone: boolean },
): Promise<Opening> {
  if (!judge || request.length > MOST.request) return { acts: false, lines: [] };
  const fields = fieldsOf(page, request);
  const { folded, sight } = foldedIn(placesIn(page));
  const ask = (state: Record<string, unknown>, questions: Record<string, JudgeQuestion>) =>
    judge
      .ask({ orgId, kind: "browser_opening", calibrated: true, timeoutMs: ASK_MS, state, questions })
      .catch(() => null);
  const questions = fields.flatMap((field, i) => {
    const { as, line, now, values } = field;
    const { task, none } = ASKS[as];
    const says = values.map((value) => value.says);
    const which = choice({ task, [as]: calledAs(line), now: now || "empty" }, says, none);
    return [[`f${i}`, which] as const, ...(as === "setting" ? [[`m${i}`, meantSo(field, request)] as const] : [])];
  });
  const kind: JudgeQuestion = {
    type: "choice",
    instructions:
      "The person sent this from beside a page open in their browser, which they share with an agent that can use it. What does it ask for?",
    criteria: PAGE_CRITERIA,
  };
  const rows = alone ? rowsAsked(page, request) : undefined;
  const [said, inside, spelled] = await Promise.all([
    ask({ request }, { kind, ...Object.fromEntries(questions) }),
    alone && folded.length ? ask({ request, in_sight: sight }, { open: whichToOpen(folded) }) : null,
    rows && Object.keys(rows.questions).length ? ask({ request }, rows.questions) : null,
  ]);
  if ((said?.kind?.probabilities?.act ?? 0) < ACTS_P) return { acts: false, lines: [] };
  const lines = fields.flatMap(({ as, line, now, values, buttons }, i) => {
    // Both answers together: with the second at 0, no first one is sure enough.
    const meant = as === "setting" ? (said?.[`m${i}`]?.probabilities?.says ?? 0) : 1;
    const { text } = values[chosen(said?.[`f${i}`], ASKS[as].sure / meant) ?? -1] ?? {};
    if (!text || text === now) return [];
    return (buttons ? sound("set", { ...line, name: text, by: line.name }, "on") : sound("set", line, text)) ?? [];
  });
  const sets = rows?.lines(spelled) ?? [];
  const open = toOpen(folded, inside?.open, request, sets.length > 0);
  return {
    acts: true,
    lines: lines.slice(0, MOST.lines),
    ...(open ? { open } : {}),
    ...(sets.length ? { sets } : {}),
  };
}
