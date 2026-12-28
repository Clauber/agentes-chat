import { expect, test } from "bun:test";
import {
  type BrowserAnswer,
  type BrowserCommand,
  badStep,
  browserCommand,
  browserPlan,
  browserSite,
  DEVICE_LIMITS,
  inFewWords,
  PLAN_STEPS,
  type PlanDriver,
  PlanFeed,
  type PlanStep,
  runSteps,
  scriptLines,
  spelledOut,
} from "../src/browser-device";
import { readScript } from "../src/browser-script";

test("personal browser sites are web pages, the agent's allowlist matches whole hosts", () => {
  for (const url of [
    "data:text/plain,hello",
    "javascript:alert(1)",
    "chrome://settings",
    "file:///etc",
    "https://me:secret@example.com/",
    "https://",
    "https://*/",
    "https://%2a.example.com",
    "https://exam\nple.com",
    "https://site.example.com\\@example.com",
    "about:blank",
  ]) {
    expect(browserSite(url)).toBeNull();
  }
  const domains = ["*.example.com", "example.org"];
  expect(browserSite("https://example.com/home", domains)?.origin).toBe("https://example.com");
  expect(browserSite("http://shop.EXAMPLE.COM:3000/", domains)?.origin).toBe("http://shop.example.com:3000");
  expect(browserSite("https://foo.example.org", domains)).toBeNull();
  expect(browserSite("https://badexample.com/", domains)).toBeNull();
  expect(browserSite("https://example.com.evil.example/", domains)).toBeNull();
  expect(browserSite("http://localhost:8080")?.port).toBe("8080");
});

test("a page action is closed over known verbs, handles, keys and limits", () => {
  const at = { tab: "first", ref: "view-2" };
  expect(browserCommand({ ...at, action: "click", code: "extra" })).toEqual({ ...at, action: "click" });
  expect(browserCommand({ ...at, action: "press", key: "Enter" })).toMatchObject({ key: "Enter" });
  expect(browserCommand({ ...at, action: "fill", text: "" })).toMatchObject({ text: "" });
  expect(browserCommand({ ...at, action: "drag", to: "Done" })).toEqual({ ...at, action: "drag", to: "Done" });
  const play = { tab: "first", action: "play", text: "1: C4 | D4", tempo: 120, beats: 3, piece: "one", band: ["bia"] };
  expect(browserCommand({ ...play, tempos: 1, tempo: 120, band: ["bia", 4, "#all"] })).toEqual(play as BrowserCommand);
  for (const value of [
    null,
    { action: "eval" },
    { action: "open", url: "file:///" },
    { action: "read" },
    { tab: "first", action: "scroll", pixels: 0.1 },
    { ...at, action: "press", key: "Ctrl+V" },
    { ...at, action: "click", ref: "#send" },
    { ...at, action: "drag" },
    { ...at, action: "drag", to: "A".repeat(241) },
    { ...at, action: "fill", text: "A".repeat(DEVICE_LIMITS.input + 1) },
    { tab: "first", action: "play" },
    { tab: "first", action: "play", tempo: 9_000 },
    { tab: "first", action: "play", text: "C4 ".repeat(DEVICE_LIMITS.input), tempo: 120 },
  ]) {
    expect(browserCommand(value)).toBeNull();
  }
});

test("a personal browser command can request a critical review but cannot mark an action safe", () => {
  const click = { action: "click", tab: "one", ref: "control" } as const;
  for (const risk of ["payment", "access", "destruction", "disclosure"] as const) {
    expect(browserCommand({ ...click, risk, approved: true })).toEqual({ ...click, risk });
  }
  for (const risk of [false, "safe", "off", "", null, ["access"]])
    expect(browserCommand({ ...click, risk })).toBeNull();
  expect(browserCommand({ ...click, skipApproval: true })).toEqual(click);
});

test("a step that lists names is one step for each, in order, and any other name stays as the page wrote it", () => {
  const on = (name: string) => spelledOut([{ action: "click", on: name }]).map((s) => s.on);
  expect(on("Kick, step {1,3,5-7}")).toEqual([1, 3, 5, 6, 7].map((n) => `Kick, step ${n}`));
  expect(on("{C4,E4}, step {1,2}")).toEqual(["C4, step 1", "C4, step 2", "E4, step 1", "E4, step 2"]);
  expect(on("Kick, step {1-7/2,8}")).toEqual([1, 3, 5, 7, 8].map((n) => `Kick, step ${n}`));
  expect(on("Kick, step {15}")).toEqual(["Kick, step 15"]);
  expect(on("Row {4-2,7-1/3}")).toEqual([4, 3, 2, 7, 4, 1].map((n) => `Row ${n}`));
  for (const name of ["Save", "{draft}", "Go to {a-b}"]) expect(on(name)).toEqual([name]);
  expect(on("{1-9999}, {1-9999}").length).toBeGreaterThan(PLAN_STEPS);
  const by = { action: "click", ref: "e1", on: "{1,2}" } as const;
  expect(spelledOut([by])).toEqual([by]);
});

test("the same thing done to controls in a row reads as one line", () => {
  expect(inFewWords(["Clicked “A”.", "Clicked “B”.", "Filled “C”.", "Clicked “D”."])).toEqual([
    "Clicked “A”, “B”.",
    "Filled “C”.",
    "Clicked “D”.",
  ]);
  const steps = (row: string, ...all: number[]) => all.map((n) => `“${row}, step ${n}”`);
  const said = [...steps("Kick", 1, 5, 6, 7, 9), ...steps("Snare", 5)].map((name) => `Clicked ${name}.`);
  const [on] = steps("Snare", 13);
  expect(inFewWords([...said, `${on} is on already: Mel turned it on.`, "Set “Key” to C."])).toEqual([
    "Clicked “Kick, step {1,5-7,9}”, “Snare, step 5”.",
    "“Snare, step 13” is on already: Mel turned it on.",
    "Set “Key” to C.",
  ]);
  // Whichever of its numbers a name differs in.
  const cells = ["1,4", "2,4", "3,4", "3,5", "2,6", "4,6", "6,6", "8,6", "9,6"].map(
    (cell) => `Clicked “${cell}” in Roll.`,
  );
  expect(inFewWords(cells)).toEqual(["Clicked “{1-3},4”, “3,5”, “{2-8/2,9},6” in Roll."]);
  // What a list in a script reads back as the same names.
  const names = (on: string) => spelledOut([{ action: "click", on }]).map((step) => step.on);
  expect(names("Kick, step {1,5-7,9}")).toHaveLength(5);
  expect(names("{2-8/2,9},6")).toEqual(["2,6", "4,6", "6,6", "8,6", "9,6"]);
});

test("a key with no control named goes to the one just written in", () => {
  const fill: PlanStep = { action: "fill", on: "Volume", text: "-12" };
  const enter: PlanStep = { action: "press", key: "Enter" };
  expect(spelledOut([fill, enter])[1]).toEqual({ ...enter, on: "Volume" });
  expect(spelledOut([{ ...fill, on: undefined, ref: "e7" }, enter])[1]).toEqual({ ...enter, ref: "e7" });
  expect(badStep(spelledOut([enter]))).toBe(0);
});

test("a plan runs as it is written, each step as soon as it comes, and ends with it", async () => {
  const did: string[] = [];
  const steps = (...names: string[]): PlanStep[] => names.map((on) => ({ action: "click", on }));
  const plan = browserPlan({ action: "plan", tab: "one", steps: steps("A"), open: true });
  if (!plan) throw new Error("no plan");
  const feed = new PlanFeed(plan.steps, plan.open);
  const end = Date.now() + 5_000;
  const answer = runSteps(
    {
      step: async (step, tab, { behind, open }) => {
        did.push(`${step.on} ${behind} ${open}`);
        const ok = step.on !== "C";
        return { answer: { ok, text: ok ? `Clicked “${step.on}”.` : "Not there." }, tab };
      },
      look: async () => ({ ok: true, text: "the page" }),
      left: () => end - Date.now(),
    },
    plan,
    feed,
  );
  await Bun.sleep(5);
  expect(did).toEqual(["A 0 true"]);
  feed.add(steps("B", "C", "D"), true);
  expect(await answer).toEqual({
    ok: false,
    text: "Clicked “A”, “B”.\nStopped at click “C”: Not there.\nThe steps after it didn't run.\nthe page",
    partly: true,
  });
  expect(did).toEqual(["A 0 true", "B 2 true", "C 1 true"]);
});

test("one of a series that isn't on the page is left out, and nothing that may count on it runs", async () => {
  const run = async (missing: RegExp, ...steps: PlanStep[]) => {
    const did: string[] = [];
    const { text } = await runSteps(
      {
        step: async ({ action, on = action }, tab, { row = "new" }) => {
          if (missing.test(on)) return { answer: { ok: false, text: "It isn't there." }, absent: true, tab };
          did.push(`${on} ${row}`);
          return { answer: { ok: true, text: `Clicked “${on}”.` }, tab };
        },
        look: async () => ({ ok: true, text: "the page" }),
        left: () => 5_000,
      },
      { action: "plan", steps: spelledOut(steps) },
    );
    return { did, text };
  };
  const click = (on: string): PlanStep => ({ action: "click", on });
  const wait: PlanStep = { action: "wait", text: "team", team: true };
  expect(await run(/A3/, click("A3, step {1,5}"), click("C4, step {1,2}"), click("A3, step 9"), wait)).toEqual({
    did: ["C4, step 1 absent", "C4, step 2 done", "wait new"],
    text: "Not on the page, so nothing was done there: “A3, step {1,5,9}”.\nClicked “C4, step {1,2}”, “wait”.",
  });
  const none = await run(/A3/, click("A3, step {1,5}"), wait);
  expect(none).toMatchObject({ did: [], text: expect.stringContaining("Stopped at click “A3, step 5”") });
  const other = await run(/Row 3/, click("Row {2,3}"), click("Delete"));
  expect(other).toMatchObject({ did: ["Row 2 new"], text: expect.stringContaining("Stopped at click “Row 3”") });
});

test("a plan that failed says whether it did anything first: only looking is nothing", async () => {
  const run = (plan: PlanStep[], opens?: true) =>
    runSteps(
      {
        step: async ({ on }) => ({
          answer: on === "Gone" ? { ok: false, text: "Not there." } : { ok: true, text: `Did ${on}.` },
        }),
        look: async () => ({ ok: true, text: "the page" }),
        left: () => 5_000,
      },
      { action: "plan", tab: "one", steps: plan, opens },
    );
  const name: PlanStep = { action: "set", on: "Name", text: "Ada" };
  const gone: PlanStep = { action: "click", on: "Gone" };
  expect(await run([name, gone])).toMatchObject({ ok: false, partly: true, text: expect.stringContaining("the page") });
  // Whoever opens a turn reads the page after it.
  expect((await run([name, gone], true)).text).toBe("Did Name.\nStopped at click “Gone”: Not there.");
  for (const plan of [[{ action: "read" as const }, gone], [name]])
    expect(await run(plan)).not.toHaveProperty("partly");
});

test("a plan whose time is over before its agent wrote all of it says so", async () => {
  const end = Date.now() + 30;
  const cut = await runSteps(
    {
      step: async ({ on }) => ({ answer: { ok: true, text: `Clicked “${on}”.` } }),
      look: async () => ({ ok: true, text: "the page" }),
      left: () => end - Date.now(),
    },
    { action: "plan", tab: "one", steps: [{ action: "click", on: "A" }], open: true },
  );
  expect(cut).toEqual({
    ok: false,
    partly: true,
    text: "Clicked “A”.\nOut of time. Send the steps that are left.",
  });
});

test("a step can wait for what the next one names, or for the end of the plan", async () => {
  const feed = new PlanFeed([{ action: "click", on: "Notes" }], true);
  const next: (string | undefined)[] = [];
  const end = Date.now() + 5_000;
  const answer = runSteps(
    {
      step: async (_, tab, { after, coming }) => {
        next.push(after, await coming());
        return { answer: { ok: true, text: "" }, tab };
      },
      look: async () => ({ ok: true, text: "" }),
      left: () => end - Date.now(),
    },
    { action: "plan", steps: feed.steps },
    feed,
  );
  await Bun.sleep(5);
  feed.add([{ action: "set", on: "Sound", text: "Bell" }], true);
  await Bun.sleep(5);
  feed.add([], false);
  await answer;
  expect(next).toEqual([undefined, "Sound", undefined, undefined]);
});

test("steps read back as the lines they were written in", () => {
  const lines = [
    "click Kick, step {1,5-7}",
    "set Sound @ Tune = Bell",
    "press Enter @ Tempo",
    "read Tune",
    "drag Card {1,2} @ To do to Done",
    'select text "Good morning" to "all of you."',
    "add Notes = Two lines\\nof {1,2}",
    'replace "gain {1,2}" to "end" @ Song = gain 3',
    "click Clip 4",
    "click Clip 4",
    "click Save",
    "play 1: C4 E4 | G4:2",
    "stop playing",
    "tempo 90",
  ];
  expect(scriptLines(spelledOut(readScript(lines.join("\n")).steps))).toEqual(lines);
});

test("its agent is answered once what is left is sure, and after that hears only of what came to nothing", async () => {
  const run = async (fails: string, more: Partial<PlanDriver> = {}) => {
    const did: string[] = [];
    const told: BrowserAnswer[] = [];
    const end = await runSteps(
      {
        step: async ({ on = "" }) => {
          await Bun.sleep(80);
          did.push(on);
          return {
            answer: on === fails ? { ok: false, text: "Not there." } : { ok: true, text: `Clicked “${on}”.` },
            tab: "one",
          };
        },
        look: async (_tab, _room, going) => ({ ok: true, text: going ? "The page so far" : "The page" }),
        left: () => 5_000,
        ahead: async (from) => (from < 1 ? 0 : "The rest is sure."),
        ...more,
      },
      { action: "plan", steps: ["Notes", "A", "B", "C", "D"].map((on) => ({ action: "click", on, tab: "one" })) },
      undefined,
      (answer) => told.push(answer),
    );
    return { did, told, end };
  };
  const first = { ok: true, going: true, text: "Clicked “Notes”.\nThe rest is sure.\nThe page so far" };
  expect(await run("")).toMatchObject({ told: [first], end: { ok: true, text: "" } });
  expect(await run("C")).toMatchObject({
    told: [first],
    end: {
      ok: false,
      text: "Clicked “A”, “B”.\nStopped at click “C”: Not there.\n1 more step didn't run.\nThe page",
    },
  });
  // What opens a turn may change what the page is made of: only its last switches are left to be done after the answer.
  const opening = async (steps: PlanStep[]) => {
    let done = 0;
    const told: number[] = [];
    const step = async () => {
      await Bun.sleep(80);
      done++;
      return { answer: { ok: true, text: "Done." }, tab: "one" };
    };
    const look = async () => ({ ok: true, text: "The page" });
    await runSteps(
      { step, look, left: () => 5_000, ahead: async () => "The rest is sure." },
      { action: "plan", steps, opens: true },
      undefined,
      () => told.push(done),
    );
    return told;
  };
  const set = (on: string, text: string): PlanStep => ({ action: "set", on, text, tab: "one" });
  const [settings, kicks] = [[set("Steps", "32"), set("Key", "C")], [1, 2, 3, 4, 5].map((n) => set(`Kick ${n}`, "on"))];
  expect(await opening(settings)).toEqual([]);
  const [after = 0] = await opening([...settings, ...kicks]);
  expect(after).toBeGreaterThanOrEqual(2);
  expect(after).toBeLessThan(5);
  expect(await opening([...settings, ...kicks.slice(0, 1)])).toEqual([2]);
  const { end } = await run("", { wrong: async () => "It says no." });
  expect(end).toMatchObject({ ok: false, text: "Clicked “A”, “B”, “C”, “D”.\nIt says no.\nThe page" });
  // What the page has to show first, or nobody can tell, is waited for.
  expect(await run("", { ahead: async (from) => from })).toMatchObject({
    told: [],
    end: { ok: true, text: "Clicked “Notes”, “A”, “B”, “C”, “D”.\nThe page" },
  });
  // One that was done and changed nothing doesn't keep the others from it, and is told apart.
  const step: PlanDriver["step"] = async ({ on }) => {
    await Bun.sleep(80);
    const stuck = on === "B";
    const text = `Clicked “${on}”${stuck ? " twice, and it stays off" : ""}.`;
    return { answer: { ok: true, text }, tab: "one", stuck };
  };
  expect((await run("", { step })).end).toEqual({ ok: true, text: "Clicked “B” twice, and it stays off." });
  // Written to follow lines that came to nothing, these don't run.
  expect(await run("", { ready: async () => ({ ok: false, text: "Stopped at A." }) })).toEqual({
    did: [],
    told: [],
    end: { ok: false, text: "Stopped at A.\nNothing of what you wrote after that was done." },
  });
});
