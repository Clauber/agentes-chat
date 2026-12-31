import { beforeAll, describe, expect, test } from "bun:test";
import { en } from "@agenteschat/i18n/en";
import i18next from "i18next";
import type { SkillAccess, SkillChange, SkillEvent } from "../src/api/types";
import {
  agentsSkillLevel,
  openSkillChanges,
  skillAccessPatch,
  skillAccessRows,
  skillChangeLine,
  skillChangeTitle,
  skillLevelOf,
  skillReaders,
  skillReview,
  skillSavesText,
  skillsToDecide,
  skillVersionRows,
  skillVersionText,
  skillViewer,
  withSkillLevel,
} from "../src/lib/skill-changes";

const i18n = i18next.createInstance();
const t = i18n.t.bind(i18n) as typeof i18n.t;
beforeAll(() =>
  i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } }),
);

const people: Record<string, string> = { marina: "Marina", julia: "Júlia", rafael: "Rafael" };
const agents: Record<string, string> = { lodi: "Lodi", nina: "Nina", bento: "Bento" };
const names = {
  me: "marina",
  person: (id: string) => people[id] ?? "?",
  agent: (id: string) => agents[id] ?? "?",
  role: (id: string) => (id === "sales" ? "Sales" : null),
};
const nobody = { userIds: [], roleIds: [] };
const access = (over: Partial<SkillAccess> = {}): SkillAccess => ({
  everyone: "suggest",
  editors: nobody,
  suggesters: nobody,
  users: nobody,
  agents: null,
  approverAgentId: null,
  approverRoleId: null,
  ...over,
});
const change = (over: Partial<SkillChange> = {}): SkillChange => ({
  id: "c1",
  skillId: "s1",
  number: 1,
  kind: "edit",
  status: "waiting",
  hold: "suggested",
  by: { type: "person", id: "julia" },
  viaAgentId: null,
  words: null,
  check: { ok: true, by: "ai", findings: [], why: "Posts earlier", at: "2026-12-28T10:00:00Z" },
  baseVersion: 3,
  fromVersion: null,
  appliedVersion: null,
  opinions: [],
  decidedByUserId: null,
  decidedByAgentId: null,
  decidedAt: null,
  note: null,
  createdAt: "2026-12-28T10:00:00Z",
  mine: false,
  mayDecide: true,
  ...over,
});
const said = (c: SkillChange) => skillReview(t, c, names).map((l) => [l.tone, l.title, l.text]);

test("what waits for the reader on the list: the one that waits the longest first, whatever its skill", () => {
  const skill = (id: string, createdAt: string | null) => ({
    id,
    nextToDecide: createdAt ? change({ id: `c-${id}`, createdAt }) : null,
  });
  const all = [skill("new", "2026-12-28T10:00:00Z"), skill("none", null), skill("old", "2026-12-20T10:00:00Z")];
  expect(skillsToDecide(all).map((w) => w.change.id)).toEqual(["c-old", "c-new"]);
});

test("what saving does: at once for who answers for it, once checked for who edits, once approved for the rest", () => {
  const says = (
    you: { level: "edit" | "suggest"; answers: boolean },
    s: Partial<Parameters<typeof skillSavesText>[1]> = {},
    theirs: Pick<SkillChange, "by"> | null = null,
  ) =>
    skillSavesText(
      t,
      { agentIds: ["lodi", "nina"], responsibleUserId: "rafael", access: access(), ...s },
      you,
      names,
      theirs,
    );
  const responsible = { level: "edit", answers: true } as const;
  const editor = { level: "edit", answers: false } as const;
  const suggester = { level: "suggest", answers: false } as const;
  expect(says(responsible)).toBe("In use by Lodi and Nina as soon as you save.");
  expect(says(responsible, { agentIds: [] })).toBe("No agent uses it yet.");
  expect(says(editor)).toBe("In use as soon as it passes the check.");
  expect(says(suggester)).toBe("Rafael approves it before it's in use.");
  expect(says(suggester, { access: access({ approverAgentId: "bento" }) })).toBe(
    "Bento approves it before it's in use.",
  );
  expect(says(suggester, { responsibleUserId: null })).toBe("Someone approves it before it's in use.");
  expect(says(responsible, {}, { by: { type: "person", id: "julia" } })).toBe(
    "With the change from Júlia. Saving approves it.",
  );
});

test("a version's text: the server's, or what the history kept of it", () => {
  const now = { description: "When asked.", body: "Now" };
  const kept = {
    before: { description: "Before.", body: "One" },
    after: { description: "After.", body: "Two" },
    files: [],
  };
  expect(skillVersionText(now, { before: "x", after: "y" }, kept)).toEqual(kept);
  expect(skillVersionText(now, { before: "x", after: "y" }, null)).toEqual({
    before: { description: "When asked.", body: "x" },
    after: { description: "When asked.", body: "y" },
    files: [],
  });
  // The first one it had has nothing before it.
  expect(skillVersionText(now, { before: null, after: null }, undefined)).toMatchObject({ before: null, after: now });
});

describe("whose change it is and where it stands", () => {
  const skill = { responsibleUserId: "marina", access: access() };
  test("for who decides it, who asks for what", () => {
    expect(skillChangeTitle(t, skill, change(), names)).toBe("Júlia wants to change this skill");
    expect(skillChangeTitle(t, skill, change({ by: { type: "agent", id: "bento" } }), names)).toBe(
      "Bento wants to change this skill",
    );
    expect(skillChangeTitle(t, skill, change({ fromVersion: 2 }), names)).toBe("Júlia wants to go back to version 2");
  });
  test("for its author, who it waits for: the agent that approves, unless it was left to the person", () => {
    const mine = { mine: true, mayDecide: false };
    expect(skillChangeTitle(t, skill, change(mine), names)).toBe("Your change is waiting for Marina");
    const byAgent = { ...skill, access: access({ approverAgentId: "lodi" }) };
    expect(skillChangeTitle(t, byAgent, change(mine), names)).toBe("Your change is waiting for Lodi");
    // A role reads whatever waits, unless it is gone since: the person is who is left.
    for (const [approverRoleId, who] of [
      ["sales", "Sales"],
      ["gone", "Marina"],
    ] as const)
      expect(
        skillChangeTitle(
          t,
          { ...skill, access: access({ approverRoleId }) },
          change({ ...mine, hold: "found" }),
          names,
        ),
      ).toBe(`Your change is waiting for ${who}`);
    for (const hold of ["found", "agent", "unchecked"] as const)
      expect(skillChangeTitle(t, byAgent, change({ ...mine, hold }), names)).toBe("Your change is waiting for Marina");
    expect(skillChangeTitle(t, { ...skill, responsibleUserId: null }, change(mine), names)).toBe(
      "Your change is waiting for approval",
    );
    expect(skillChangeTitle(t, skill, change({ ...mine, status: "returned" }), names)).toBe("Your change came back");
  });
});

describe("what was found about it", () => {
  test("passed, by whom it was tried", () => {
    expect(said(change())).toEqual([["ok", "It passed the check", "Addresses, permissions and files stay the same."]]);
    const tests = ["nina", "nina", "bento"].map((agentId) => ({ agentId, ask: "how was the week?", ok: true }));
    const [line] = said(change({ check: { ok: true, by: "ai", findings: [], tests, at: "" } }));
    expect(line?.[2]).toContain("Nina and Bento");
  });
  test("something for a person to look at is said beside a check that otherwise couldn't run", () => {
    const findings = [
      { kind: "address" as const, value: "https://example.com" },
      { kind: "script" as const, value: "post.sh" },
    ];
    expect(
      said(change({ hold: "found", check: { ok: false, by: "code", findings, unchecked: true, at: "" } })),
    ).toEqual([
      ["look", "The check found something", "New destination: https://example.com. A file that agents run: post.sh."],
      ["look", "No AI could check it", "Read it before you approve."],
    ]);
  });
  test("failed: each agent it broke, else what the reading says", () => {
    const tests = [
      { agentId: "nina", ask: "how was the week?", ok: false, why: "It no longer compares." },
      { agentId: "bento", ask: "the newsletter?", ok: true },
    ];
    const back = { status: "returned" as const, hold: null, mine: true, mayDecide: false };
    expect(
      said(change({ ...back, check: { ok: false, by: "ai", findings: [{ kind: "test" }], tests, at: "" } })),
    ).toEqual([["bad", "Nina did worse with it", "It no longer compares. “how was the week?”"]]);
    expect(
      said(
        change({
          ...back,
          check: { ok: false, by: "ai", findings: [{ kind: "meaning" }], why: "Skips approval.", at: "" },
        }),
      ),
    ).toEqual([["bad", "It didn't pass the check", "Skips approval."]]);
  });
  test("an agent asked, and the one that approves when it left it to the person", () => {
    const opinions = [
      { agentId: "nina", askedByUserId: "marina", state: "done" as const, ok: false, why: "Too short.", at: "" },
      { agentId: "lodi", askedByUserId: null, state: "done" as const, ok: false, why: "Not sure.", at: "" },
      { agentId: "bento", askedByUserId: "marina", state: "reading" as const, at: "" },
    ];
    expect(said(change({ opinions })).slice(1)).toEqual([
      ["look", "Nina wouldn't approve", "Too short."],
      ["look", "Lodi left it for you", "Not sure."],
      ["busy", "Bento is reading it", null],
    ]);
  });
});

test("the line under a change's title: when, then its summary, which a list trades for what there is to look at", () => {
  const c = change({ createdAt: new Date().toISOString() });
  expect(skillChangeLine(t, "en", c)).toBe("Now · Posts earlier");
  expect(skillChangeLine(t, "en", c, "New destination")).toBe("Now · New destination");
  expect(skillChangeLine(t, "en", change({ createdAt: c.createdAt, check: null }))).toBe("Now");
});

test("who to ask: the agents that use it first, never its author nor one that already answered", () => {
  const all = ["lodi", "nina", "bento", "tom"].map((id) => ({ id }));
  const c = change({
    by: { type: "agent", id: "bento" },
    opinions: [{ agentId: "nina", askedByUserId: "marina", state: "done", ok: true, at: "" }],
  });
  expect(skillReaders(all, { agentIds: ["tom", "bento"] }, c).map((a) => a.id)).toEqual(["tom", "lodi"]);
});

test("a skill's open changes: the reader's own apart, the rest from the one waiting longest", () => {
  const own = change({ id: "own", mine: true, mayDecide: false, status: "returned" });
  const late = change({ id: "late", createdAt: "2026-12-28T12:00:00Z" });
  const early = change({ id: "early", createdAt: "2026-12-27T12:00:00Z" });
  const { mine, waiting } = openSkillChanges({ open: [late, own, early] });
  expect(mine?.id).toBe("own");
  expect(waiting.map((c) => c.id)).toEqual(["early", "late"]);
});

describe("access", () => {
  test("someone is on one list at a time, and only what changed is saved", () => {
    const was = access({ editors: { userIds: ["julia"], roleIds: [] } });
    const julia = { kind: "person" as const, id: "julia" };
    const now = withSkillLevel(was, julia, "suggest");
    expect(skillLevelOf(now, julia)).toBe("suggest");
    expect(now.editors.userIds).toEqual([]);
    expect(skillLevelOf(withSkillLevel(now, julia, null), julia)).toBeUndefined();
    expect(skillAccessPatch(was, now)).toEqual({
      editors: nobody,
      suggesters: { userIds: ["julia"], roleIds: [] },
    });
    expect(skillAccessPatch({ ...was, responsibleUserId: "marina" }, { ...was, responsibleUserId: "julia" })).toEqual({
      responsibleUserId: "julia",
    });
  });
  test("its rows: who answers for it, the agent that approves, everyone, then who is named; a role gone is left out", () => {
    const a = access({
      approverAgentId: "lodi",
      editors: { userIds: ["julia"], roleIds: ["sales", "gone"] },
    });
    const rows = (over: object) =>
      skillAccessRows(t, { responsibleUserId: "marina", access: a, ...over }, names).map((r) => [r.name, r.level]);
    expect(rows({})).toEqual([
      ["You", "Responsible"],
      ["Lodi", "Approves"],
      ["Everyone", "Edits with approval"],
      ["Júlia", "Edits"],
      ["Sales", "Edits"],
    ]);
    expect(rows({ responsibleUserId: null, access: access({ everyone: "none" }) })).toEqual([
      ["Who manages agents", "Responsible"],
    ]);
    expect(rows({ ownerUserId: "marina" })).toEqual([["You", "Only visible to you"]]);
  });
  test("the agents' level follows the workspace until the skill has its own", () => {
    expect(agentsSkillLevel({ agents: null }, true)).toBe("edit");
    expect(agentsSkillLevel({ agents: null }, false)).toBe("use");
    expect(agentsSkillLevel({ agents: "use" }, true)).toBe("use");
  });
  test("an older server: who manages agents changes a team skill, a personal one is its person's", () => {
    expect(skillViewer({}, "marina", false)).toEqual({ level: "use", manages: false, answers: false });
    expect(skillViewer({}, "marina", true).answers).toBe(true);
    expect(skillViewer({ ownerUserId: "julia" }, "marina", true).answers).toBe(false);
  });
});

test("versions: the one in use says so once, one taken back too, one from before versions reads as what happened", () => {
  const event = (id: string, over: Partial<SkillEvent>): SkillEvent => ({
    id,
    at: "2026-12-28T10:00:00Z",
    kind: "edited",
    by: { type: "person", id: "julia" },
    words: null,
    before: "a",
    after: "b",
    undoable: false,
    undone: false,
    ...over,
  });
  const rows = skillVersionRows(
    t,
    "en",
    {
      version: 7,
      history: [
        event("e4", { version: 7, kind: "undone" }),
        event("e3", { version: 6, undone: true }),
        event("e2", { version: null }),
        event("e1", { version: null, kind: "created", before: null, after: null }),
      ],
    },
    names,
  );
  expect(rows.map((r) => [r.name, r.current, r.readable])).toEqual([
    ["Version 7", true, true],
    ["Version 6", false, true],
    ["Júlia edited the text", false, true],
    ["Júlia made it", false, false],
  ]);
  expect(rows[0]?.end).toBe("in use");
  expect(rows[1]?.end).toBe("undone");
});
