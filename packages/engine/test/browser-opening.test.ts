import { expect, test } from "bun:test";
import { openingFor } from "../src/browser/device-opening";
import { createFakeJudge, type JudgeAnswer } from "../src/judge";

const BEATS = `Controls:
e1 text "BPM" = "120"
e2 range "Volume" = 80
e3 select "Key" = "A" [A | C | D]
e4 select "Scale" = "Minor" [Major | Minor]
e5 select "Voice" by "Melody Notes" = "Piano" [Piano | Bell]
e9 select "Beat = pulse" = "3/4" [3/4 | 4/4]
e6 button "Notes" by "Bass Notes" collapsed
e7 button "Export" collapsed
e10 button "Acoustic" pressed, one of "Sound": Acoustic | 808
e11 button "808"
e12 button "Pattern" pressed, one of "What plays": Pattern | Music
e13 button "Music"
32 button in a row, "Kick, step 1" to "Kick, step 32"
Text:
e8 select "Not a control" = "A" [A | C]`;

/** What the judge makes of each control, by its name: the option that starts so, how sure it is, and that it's meant. */
type Odds = Record<string, [says: string, p: number, meant?: number]>;
async function opening(request: string, odds: Odds, { page = BEATS, kind = "act", alone = true } = {}) {
  const asked: string[] = [];
  const judge = createFakeJudge((_kind, id, _state, question): JudgeAnswer => {
    if (question.type !== "choice") return {};
    if (id === "kind") return { probabilities: { [kind]: 1 } };
    const { setting, field } = question.instructions as Record<string, string | undefined>;
    const name = setting ?? field ?? "open";
    const [says, p, meant = 1] = odds[name] ?? ["None", 1];
    if (id.startsWith("m")) return { probabilities: { says: meant, other: 1 - meant } };
    asked.push(name);
    const option = Object.entries(question.criteria).find(([, one]) => one.startsWith(says))?.[0] ?? "missing";
    return { probabilities: { [option]: p, none: 1 - p } };
  });
  return { ...(await openingFor(judge, { orgId: "org", request, page, alone })), asked };
}

test("what a request says of the page's settings and fields is ready to be done, and nothing it leaves in doubt", async () => {
  const song = await opening("A jingle in C major, at 100 beats, 4 bars", {
    BPM: ["100", 0.97],
    Volume: ["4", 0.93],
    Key: ["C", 0.95],
    Scale: ["Major", 0.75],
    "Voice @ Melody Notes": ["Bell", 0.95],
    open: ['button "Notes" by "Bass Notes"', 0.8],
  });
  expect(song.lines).toEqual(["set Key = C", "set Voice @ Melody Notes = Bell", "set BPM = 100"]);
  expect(song.open).toBe("click Notes @ Bass Notes");
  expect(song.asked).not.toContain("Not a control");
  // As it is already, or with a name that a script would read as something else.
  const same = await opening("In A, and in 4/4", {
    Key: ["A", 1],
    "Beat = pulse": ["4/4", 1],
    open: ['button "Export"', 0.5],
  });
  expect(same).toMatchObject({ acts: true, lines: [] });
  expect(same.open).toBeUndefined();
});

test("one of a group's buttons is pressed when the request names it for that group, and not for a word meant otherwise", async () => {
  const { lines } = await opening("An 808 kit in a bell voice. I want to hear the music grow", {
    Sound: ["808", 0.95, 0.9],
    "What plays": ["Music", 0.97, 0.1],
    "Voice @ Melody Notes": ["Bell", 0.95, 0.5],
  });
  expect(lines).toEqual(["set 808 @ Sound = on"]);
});

test("a question about the page, or what has to be worked out first, touches nothing", async () => {
  for (const kind of ["answer", "work_out"])
    expect(await opening("Would C major suit it?", { Key: ["C", 1] }, { kind })).toMatchObject({
      acts: false,
      lines: [],
    });
});

test("a number goes in a field as that field takes it, or is left to the agent", async () => {
  const page = 'Controls:\ne1 text "Price"\ne2 number "Cost"\ne3 number "Stock"';
  const odds: Odds = { Price: ["1.250", 1], Cost: ["74,50", 1], Stock: ["1.250", 1] };
  const { lines } = await opening("Sell it at 1.250, it cost 74,50", odds, { page });
  expect(lines).toEqual(["set Price = 1.250", "set Cost = 74.50"]);
});
