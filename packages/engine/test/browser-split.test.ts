import { expect, test } from "bun:test";
import { divideRequest, type Teammate } from "../src/browser/device-split";
import { ownPartOf } from "../src/browser/page-ref";
import { continuationVerdict } from "../src/continuation";
import { createFakeJudge, type JudgeAnswer } from "../src/judge";

const team = (...all: [name: string, role: string][]): Teammate[] =>
  all.map(([name, role]) => ({ id: name.toLowerCase(), name, role }));
type Odds = Record<string, number>;
type Rules = [RegExp, Odds][];

/**
 * Answers by the first rule that fits the piece, or the agent that looks for its place. No rule: it's everyone's.
 * `on`: of one control of a row, whether its agent's piece asks for it, as "Otto: Kick, step 1". `inside`: the folded
 * part it needs, when that isn't where it begins.
 */
const judge = (whose: Rules, where: Rules = [], on?: RegExp, inside = where) =>
  createFakeJudge((_kind, _id, _state, question): JudgeAnswer => {
    if (question.type !== "choice") return {};
    const { piece, agent, control } = question.instructions as Record<string, string | undefined>;
    if (control) return { probabilities: { [on?.test(`${agent}: ${control}`) ? "on" : "none"]: 1 } };
    if (!agent) return { probabilities: whose.find(([says]) => says.test(piece ?? ""))?.[1] ?? { everyone: 1 } };
    const line = ("none" in question.criteria ? inside : where).find(([who]) => who.test(agent))?.[1] ?? {};
    const options = Object.entries(question.criteria);
    const odds = Object.entries(line).flatMap(([words, p]) => {
      const option = options.find(([, l]) => l.includes(words));
      return option ? [[option[0], p]] : [];
    });
    // What is left of it goes to all the others alike, as a judge that can't tell gives it.
    const rest = (1 - Object.values(line).reduce((sum, p) => sum + p, 0)) / options.length;
    return { probabilities: { ...Object.fromEntries(options.map(([id]) => [id, rest])), ...Object.fromEntries(odds) } };
  });
const shares = async (
  judged: Parameters<typeof divideRequest>[0],
  request: string,
  all: Teammate[],
  page?: string,
): Promise<Record<string, unknown>> =>
  Object.fromEntries(await divideRequest(judged, { orgId: "org", request, team: all, page }));

const BAND = team(["Otto", "Drummer"], ["Lia", "Percussionist"], ["Theo", "Bassist"], ["Nina", "Pianist"]);
const PAGE = `Controls:
e1 link "Bass guitars"
e2 button "Play"
e3 button "Kit"
32 button in a row, "Kick, step 1" to "Kick, step 32"
32 button in a row, "Snare, step 1" to "Snare, step 32"
32 button in a row, "Hi-Hat, step 1" to "Hi-Hat, step 32"
e4 button "Notes" by "Bass Notes"
32 button in a row, "Bass, step 1" to "Bass, step 32"
e5 button "Notes" by "Melody Notes" expanded
32 button in a row, "C4, step 1" to "C4, step 32"
32 button in a row, "B3, step 1" to "B3, step 32"
Text:
e6 button "Kick, not a control"`;

test("a request is cut where the person's own words part, and each agent gets its piece and a place to begin", async () => {
  const jev = judge(
    [
      [/drums/, { Otto: 0.9, Lia: 0.1 }],
      [/bells/, { Lia: 0.8, Otto: 0.2 }],
      [/bass/, { Theo: 1 }],
      [/theme|chords/, { Nina: 1 }],
      [/play/, { nobody: 1 }],
    ],
    [
      [/Otto/, { "Kick, step": 0.9 }],
      [/Lia/, { "Kick, step": 0.5, "Hi-Hat, step": 0.4 }],
      [/Theo/, { "Bass Notes": 0.4, "Bass, step": 0.4 }],
      [/Nina/, { "Melody Notes": 1 }],
    ],
  );
  const request =
    "Write a song, 100 beats a minute, in C major: C, Am, F and G. Light drums with bells on every step, a bass that walks and a theme on top with its chords under it. It is on play already.";
  expect(await shares(jev, request, BAND, PAGE)).toEqual({
    otto: { part: "Light drums", at: "Kick, step 1" },
    lia: { part: "bells on every step", at: "Hi-Hat, step 1" },
    theo: { part: "a bass that walks", at: "Bass, step 1" },
    nina: { part: "a theme on top with its chords under it", at: "Notes @ Melody Notes" },
  });
  // Each agent's own message asks: always the same question, which one answer serves.
  expect(await shares(jev, request, [...BAND].reverse(), PAGE)).toMatchObject({ otto: { part: "Light drums" } });
  const half = jev.calls.length / 2;
  expect(jev.calls.slice(half)).toEqual(jev.calls.slice(0, half) as never);
  // Where a thing goes, said ahead of it, goes with it, and a verse stays whole.
  for (const theme of ["In pattern B, the theme of “Oh what fun, hey, hey”", "High up: a short theme"])
    expect(await shares(jev, `Light drums. ${theme}. A bass that walks`, BAND)).toMatchObject({
      nina: { part: theme },
    });
});

test("one whose piece is made in a folded part of the page opens that first", async () => {
  const folded = PAGE.replace('"Bass Notes"', '"Bass Notes" collapsed').replace('Kit"', 'Kit" collapsed');
  const jev = judge(
    [
      [/drums/, { Otto: 1 }],
      [/bass/, { Theo: 1 }],
      [/theme/, { Nina: 1 }],
    ],
    [
      [/Otto/, { "Kick, step": 0.9, Kit: 0.1 }],
      [/Theo/, { "Bass, step": 0.5, "Bass Notes": 0.4 }],
      [/Nina/, { "C4, step": 0.7, Kit: 0.3 }],
    ],
    undefined,
    [
      [/Otto/, { None: 0.9 }],
      [/Theo/, { "Bass Notes": 0.9 }],
      [/Nina/, { Kit: 0.9 }],
    ],
  );
  const { otto, theo, nina } = await shares(jev, "Light drums, a bass that walks and a theme on top", BAND, folded);
  expect(theo).toEqual({ part: "a bass that walks", at: "Bass, step 1", open: "click Notes @ Bass Notes" });
  expect(otto).toEqual({ part: "Light drums", at: "Kick, step 1" });
  // What it needs is said to be in one place and its work to begin at another: nothing is opened on a guess.
  expect(nina).toEqual({ part: "a theme on top", at: "C4, step 1" });
  // In two minds, the judge goes by the words when they say the part's whole name.
  const unsure = judge([[/bass/, { Theo: 1 }]], [[/Theo/, { "Bass Notes": 0.5, None: 0.4 }]]);
  const opens = async (request: string) => (await shares(unsure, request, BAND, folded)).theo;
  expect(await opens("Move the bass notes up")).toMatchObject({ open: "click Notes @ Bass Notes" });
  expect(await opens("Move the bass up")).not.toHaveProperty("open");
  // Two need the same part: a second click on what opens it would shut it again.
  const same: Rules = [
    [/Otto/, { "Kick, step": 0.4, "Bass Notes": 0.6 }],
    [/Theo/, { "Bass Notes": 0.9 }],
  ];
  const each: Rules = [
    [/drums/, { Otto: 1 }],
    [/bass/, { Theo: 1 }],
  ];
  const both = await shares(judge(each, same), "Light drums that follow the line, and a bass that walks", BAND, folded);
  expect(both.theo).toHaveProperty("open");
  expect(both.otto).not.toHaveProperty("open");
});

test("what a piece spells out of a row in sight goes with it, to the agent that has it", async () => {
  const jev = judge(
    [
      [/snare/, { Otto: 1 }],
      [/B3/, { Nina: 1 }],
    ],
    [
      [/Otto/, { "Snare, step": 0.9, Kit: 0.8 }],
      [/Nina/, { "B3, step": 0.9 }],
    ],
    /Otto.*: Snare, step (29|3[012])$|Nina.*: B3, step 4$/,
  );
  const request = "A snare on steps 29 to 32, and a B3 at step 4";
  // What is done in sight needs no folded part, unless the words name it.
  expect(await shares(jev, request, BAND, PAGE.replace('Kit"', 'Kit" collapsed'))).toEqual({
    otto: { part: "A snare on steps 29 to 32", at: "Snare, step 1", sets: ["set Snare, step {29-32} = on"] },
    nina: { part: "a B3 at step 4", at: "B3, step 1", sets: ["set B3, step 4 = on"] },
    lia: {},
    theo: {},
  });
});

test("nobody is left with nothing while a colleague has two, and the only piece is done together", async () => {
  const equal = team(["Ana", "Assistant"], ["Caio", "Assistant"]);
  const both: Rules = [[/flat|boat/, { Ana: 0.6, Caio: 0.3 }]];
  expect(await shares(judge(both), "Find a flat for four, and a trip by boat", equal)).toEqual({
    ana: { part: "a trip by boat" },
    caio: { part: "Find a flat for four" },
  });
  expect(await shares(judge(both), "Find a flat for four", equal)).toEqual({
    ana: { part: "Find a flat for four" },
    caio: { part: "Find a flat for four" },
  });
});

test("one thing at two places is one piece, and one of another kind of work doesn't do it too", async () => {
  const jev = judge([
    [/clap|beat/, { Lia: 0.5, Nina: 0.4 }],
    [/drum/, { Otto: 1 }],
  ]);
  const said = "a clap on the second and on the fourth beat";
  expect(await shares(jev, `Make it happier. We need ${said}, and a drum fill`, BAND)).toEqual({
    lia: { part: `We need ${said}` },
    otto: { part: "a drum fill" },
    theo: {},
    nina: {},
  });
  // Unless the person said both their names.
  const both = "Lia and Nina, a clap";
  expect(await shares(jev, `${both}. Otto, a drum fill`, BAND)).toMatchObject({
    lia: { part: both },
    nina: { part: both },
  });
});

test("how a thing is goes with what to do about it, and what is said of the whole is nobody's own", async () => {
  const film = team(["Bia", "Colorist"], ["Otto", "Sound designer"]);
  const jev = judge([
    [/dark/, { nobody: 0.6, Bia: 0.4 }],
    [/brighten/, { Bia: 1 }],
    [/music/, { Otto: 1 }],
    [/fades/, { Bia: 0.5, Otto: 0.45 }],
  ]);
  const request =
    "It is for the guests. The photos are dark, brighten them. The music starts low, and fades at the end.";
  expect(await shares(jev, request, film)).toEqual({
    bia: { part: "The photos are dark, brighten them" },
    otto: { part: "The music starts low, and fades at the end" },
  });
});

test("an agent whose piece nobody named still learns where its own role begins, when that is sure", async () => {
  const where: Rules = [
    [/Otto/, { "Kick, step": 0.8 }],
    [/Lia/, { Play: 0.2 }],
    [/Nina/, { "C4, step": 0.9 }],
  ];
  expect(
    await shares(judge([[/theme/, { Nina: 1 }]], where), "A Christmas song with a theme on top", BAND, PAGE),
  ).toEqual({
    otto: { at: "Kick, step 1" },
    lia: {},
    theo: {},
    nina: { part: "a theme on top", at: "C4, step 1" },
  });
});

test("with nobody to tell, no request is divided", async () => {
  const jev = judge([[/drums/, { Otto: 1 }]]);
  expect(await shares(undefined, "Light drums", BAND)).toEqual({});
  expect(await shares(jev, "Light drums", BAND.slice(0, 1))).toEqual({});
  expect(await shares(jev, "Light drums. ".repeat(400), BAND)).toEqual({});
  expect(jev.calls).toEqual([]);
  const broken = { name: "off", ask: () => Promise.reject(new Error("no key")) };
  expect(await shares(broken, "Light drums", BAND)).toEqual({});
});

test("an agent done with its piece is judged by it, however long the request it came from is", async () => {
  let read = "";
  const judged = createFakeJudge((_kind, _id, state) => {
    read = String((state as { request: string }).request);
    return "done";
  });
  const request = `Make a song. ${"Everything in C major. ".repeat(200)}A bass that walks.`;
  const meta = { own: { part: "A bass that walks." }, team: [{ name: "Lia", role: "Percussionist" }] };
  const turn = { orgId: "org", agentId: "a", runId: "r", means: [], tried: [], runKind: "conversation" as const };
  await continuationVerdict(judged, { ...turn, request: ownPartOf(request, meta), reply: "The bass walks." });
  expect(read).toContain("A bass that walks.");
  expect(read).toContain("Lia (Percussionist)");
});
