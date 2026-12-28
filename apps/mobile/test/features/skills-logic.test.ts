import { describe, expect, test } from "bun:test";
import type { Skill, SkillDetail } from "@agenteschat/client";
import { skillGroups, skillHistory, skillRowLine } from "../../src/features/skills/logic";
import { translator } from "./fixtures";

await import("../native");
const { writings } = await import("../../src/features/skills/writings");

const ME = "u-walter";

const skill = (over: Partial<Skill> & { name: string }): Skill =>
  ({ id: over.name, description: "", source: "manual", sourceUrl: null, ownerUserId: null, ...over }) as Skill;
const from = (repo: string, name: string, over: Partial<Skill> = {}) =>
  skill({ name, source: "url", sourceUrl: `https://github.com/${repo}/tree/main/${name}`, ...over });
const shape = (groups: ReturnType<typeof skillGroups>) =>
  groups.map((g) => [g.repo ? `${g.key} (repo)` : g.key, g.items.map((s) => s.name)]);

describe("the skills list", () => {
  const all = [
    skill({ name: "Weekly report", weekUses: 2 }),
    skill({ name: "Refunds", weekUses: 9 }),
    skill({ name: "My tone", ownerUserId: ME }),
    skill({ name: "Ana's notes", ownerUserId: "u-ana" }),
    from("acme/skills", "deploy", { weekUses: 1 }),
    from("acme/skills", "review", { weekUses: 5 }),
    from("acme/skills", "triage"),
    from("acme/skills", "release", { ownerUserId: ME }),
    from("other/two", "alone", { weekUses: 4 }),
    from("other/two", "beside", { weekUses: 3 }),
  ];

  test("the team's own come first by use, then one's own, a repository's many together, and others' last", () => {
    expect(shape(skillGroups(all, ME))).toEqual([
      ["team", ["Refunds", "alone", "beside", "Weekly report"]],
      ["mine", ["My tone"]],
      ["acme/skills (repo)", ["review", "deploy", "release", "triage"]],
      ["others", ["Ana's notes"]],
    ]);
  });

  test("what is looked for stands by itself, not behind its repository", () => {
    expect(shape(skillGroups(all, ME, "deploy"))).toEqual([["team", ["deploy"]]]);
    expect(skillGroups(all, ME, "nothing like it")).toEqual([]);
  });

  test("a row says who knows the skill and how much it was used", async () => {
    const t = await translator("pt-BR");
    const ada = { id: "ada", name: "Ada" };
    const line = (over: Partial<Skill>, knowers = [ada], own = false) =>
      skillRowLine(t, "pt-BR", skill({ name: "x", agentIds: [], ...over }), knowers, own);
    expect(line({ weekUses: 5 }, [ada, { id: "teo", name: "Téo" }])).toBe("Ada e Téo · 5 vezes esta semana");
    expect(line({}, [])).toBe("Nenhum agente ainda");
    expect(line({ origin: "agent", ownerAgentId: "ada" })).toBe("Aprendida pela Ada");
    expect(line({}, [ada], true)).toBe("Só sua · Ada");
    // An older server tells how many, not who.
    expect(line({ agentIds: undefined, agentsCount: 2 }, [])).toBe("2 agentes usam");
  });
});

describe("what changed in a skill, from a server that keeps no history", () => {
  const change = (id: string, day: number, over = {}) => ({
    id,
    agentId: "ada",
    at: `2026-10-0${day}T12:00:00.000Z`,
    before: "a",
    after: "b",
    undone: false,
    ...over,
  });
  const told = (s: Pick<SkillDetail, "changes" | "lastUpdate">) =>
    skillHistory(s).map((e) => [e.id, e.kind, e.undoable]);

  test("the agents' changes and the link's last are told together, and only the last one is taken back", () => {
    const changes = [change("c2", 5), change("c1", 1)];
    const link = { fromVersion: 1, at: "2026-10-03T12:00:00.000Z", agentId: null };
    expect(told({ changes, lastUpdate: { fromVersion: 2, at: "2026-10-05T12:00:00.000Z", agentId: "ada" } })).toEqual([
      ["c2", "agent", true],
      ["c1", "agent", false],
    ]);
    expect(told({ changes: [change("c1", 1)], lastUpdate: link })).toEqual([
      [`link-${link.at}`, "link", true],
      ["c1", "agent", false],
    ]);
    expect(told({ changes: [change("c1", 1, { undone: true })], lastUpdate: null })).toEqual([["c1", "agent", false]]);
  });
});

describe("what an agent is writing for somebody", () => {
  test("is there on the way back, changed or not, until it is let go", async () => {
    let write = (_: { who: string[] }) => {};
    const went = writings.begin("teach:a", new Promise<{ who: string[] }>((done) => (write = done)));
    expect(writings.get("teach:a")).toEqual({ at: "writing" });
    write({ who: [] });
    expect(await went).toBe(true);
    writings.change<{ who: string[] }>("teach:a", (d) => ({ who: [...d.who, "ada"] }));
    writings.due("teach:a", true);
    expect(writings.get("teach:a")).toEqual({ at: "written", result: { who: ["ada"] }, due: true });
    writings.drop("teach:a");
    expect(writings.get("teach:a")).toBeUndefined();
  });

  test("let go while it was written, it neither comes back nor complains", async () => {
    let write = (_: string) => {};
    const first = writings.begin("teach:b", new Promise<string>((done) => (write = done)));
    writings.drop("teach:b");
    const second = writings.begin("teach:b", Promise.resolve("the second"));
    write("the first");
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(writings.get<string>("teach:b")).toEqual({ at: "written", result: "the second" });

    const refused = writings.begin("teach:b", Promise.reject(new Error("no")));
    writings.drop("teach:b");
    expect(await refused).toBe(false);
    await expect(writings.begin("teach:b", Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(writings.get("teach:b")).toBeUndefined();
  });
});
