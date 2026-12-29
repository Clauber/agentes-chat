import { expect, test } from "bun:test";
import { rowsAsked } from "../src/browser/device-rows";
import type { JudgeAnswer } from "../src/judge";

const BEATS = `Controls:
e1 button "Play"
16 button in a row, "Kick, step 1" to "Kick, step 16", pressed: 1, 5
16 button in a row, "Snare, step 1" to "Snare, step 16"
16 button in a row, "C4, step 1" to "C4, step 16", pressed: 2-4
16 button in a row, "G4, step 1" to "G4, step 16"
Text:
16 button in a row, "Hat, step 1" to "Hat, step 16"`;

/** Answers by the control, the row or the number a question is about. What isn't here isn't in the words. */
type Odds = Record<string, [option: string, p: number]>;
function lines(piece: string, odds: Odds, page = BEATS) {
  const { questions, lines } = rowsAsked(page, piece);
  const asked: string[] = [];
  const answers: Record<string, JudgeAnswer> = {};
  for (const [id, question] of Object.entries(questions)) {
    if (question.type !== "choice") continue;
    const { control, row, task } = question.instructions as Record<string, string | undefined>;
    const about = control ?? row ?? /with the number (\d+)/.exec(task ?? "")?.[1] ?? "";
    asked.push(about);
    const [says, p] = odds[about] ?? ["none", 1];
    const option =
      Object.entries(question.criteria).find(([key, text]) => key === says || text === says)?.[0] ?? "none";
    answers[id] = { probabilities: { [option]: p, ...(option === "none" ? {} : { none: 1 - p }) } };
  }
  return { asked, lines: lines(answers) };
}

test("what a request spells out of a row is ready to be done, without what is so already", () => {
  const said = lines("The kick on every odd step, the snare on 5 and 13, and take the C4 at step 3 away", {
    "Kick, step N": ["odd", 0.97],
    "Snare, step 5": ["on", 1],
    "Snare, step 13": ["on", 0.99],
    "C4, step 3": ["off", 1],
    5: ["Snare, step 5", 1],
    13: ["Snare, step 13", 1],
  });
  expect(said.lines).toEqual(["set Kick, step {3,7-15/2} = on", "set Snare, step {5,13} = on", "set C4, step 3 = off"]);
  // Nothing is asked of a row the words don't name, nor of the page's own text.
  expect(said.asked.filter((about) => /G4|Hat/.test(about))).toEqual([]);
});

test("in lists that go together each number is of one row", () => {
  const on = { "C4, step 7": ["on", 0.99], "G4, step 7": ["on", 0.99], "G4, step 8": ["on", 1] } satisfies Odds;
  const each = lines("C4 and G4 at steps 7 and 8", { ...on, 7: ["C4, step 7", 0.98], 8: ["G4, step 8", 1] });
  expect(each.lines).toEqual(["set C4, step 7 = on", "set G4, step 8 = on"]);
  const both = lines("C4 and G4 at step 7", { ...on, 7: ["several", 0.96] });
  expect(both.lines).toEqual(["set C4, step 7 = on", "set G4, step 7 = on"]);
});

test("a row with something in doubt is left to the agent as a whole", () => {
  const sure = { "Snare, step 9": ["on", 1], "Snare, step 10": ["on", 1] } satisfies Odds;
  expect(lines("The snare of 9 to 11 again", { ...sure, "Snare, step 11": ["on", 0.94] }).lines).toEqual([]);
  const but = lines("The snare on all but 5", { "Snare, step N": ["all", 1], "Snare, step 5": ["off", 1] });
  expect(but.lines).toEqual([]);
});

test("a row they ask more of than on or off is the agent's", () => {
  const page = `Controls:
16 button in a row, "Melody, step 1" to "Melody, step 16"
16 button in a row, "C4, step 1" to "C4, step 16"`;
  const placed = { "Melody, step 1": ["on", 1], "Melody, step 2": ["on", 1], "C4, step 1": ["on", 1] } satisfies Odds;
  const which = { 1: ["C4, step 1", 0.95], 2: ["Melody, step 2", 0.92] } satisfies Odds;
  // The page has no G5: a click on the row that is only called Melody would put another note there.
  const said = "The melody goes C4 and G5 at steps 1 and 2";
  expect(lines(said, { ...placed, ...which, "Melody, step N": ["more", 0.97] }, page).lines).toEqual([
    "set C4, step 1 = on",
  ]);
});

test("only numbers of their own are asked about, with those between the ends of a range", () => {
  const numbers = (piece: string) =>
    lines(piece, {}).asked.flatMap((about) => /^Snare, step (\d+)$/.exec(about)?.[1] ?? []);
  expect(numbers("Snare from the 3rd to the 6th, 1,250 times, at 10:30 in 4/4, on 9.5 and on 40")).toEqual([
    "3",
    "6",
    "4",
    "5",
  ]);
  expect(numbers("snare 2,7,11")).toEqual(["2", "7", "11"]);
});

test("a name that a script reads as something else is left to the agent", () => {
  const page = 'Controls:\n8 checkbox in a row, "Size = 1" to "Size = 8"';
  expect(lines("Size 3", { "Size = 3": ["on", 1] }, page).lines).toEqual([]);
});
