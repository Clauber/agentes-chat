import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { type ApiClient, ApiError, type SkillDetail, useSkills } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { teamAccess } from "../../../web/test/fakes/skill-changes";
import { skillJustInstalled } from "../../pictures/skills";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  meWithRole,
  ORG_ID,
  phone,
  press,
  Stacked,
  seedState,
  settle,
  show,
  swipeBack,
  tell,
  toPress,
  type,
  words,
} from "../render";

const { SkillScreen } = await import("../../src/features/skills/SkillScreen");
const { writings } = await import("../../src/features/skills/writings");
const { drafts } = await import("../../src/lib/drafts");
const { haptics } = await import("../../src/ui/haptics");
const { router } = await import("../../src/ui/navigation");

const ASK = "Ask Lodi for a change";

let id = "";
afterEach(() => {
  writings.drop(`ask-skill:${id}`);
  drafts.set(`ask-skill:${id}`, "");
  id = "";
});

interface Given {
  state?: ReturnType<typeof seedState>;
  teach?: boolean;
  server?: (api: ApiClient) => void;
}

/** The page of a seeded skill, by its name; `elsewhere` saves its text from another place meanwhile. */
async function page(name: string, { state = withRightHand(seedState()), teach = false, server }: Given = {}) {
  const One = () => {
    id = useSkills(ORG_ID).data?.find((s) => s.name === name)?.id ?? id;
    return id ? <SkillScreen id={id} teach={teach} /> : null;
  };
  const { api } = await show(<One />, { state, ...(server ? { server } : {}) });
  await settle(3);
  const now = () => api.skills.get(ORG_ID, id);
  const elsewhere = async (body: string) => {
    const { description, version } = await now();
    await api.skills.saveText?.(ORG_ID, id, { description, body, version });
  };
  return { api, state, elsewhere, body: async () => (await now()).body };
}

/** The reader only uses it, as the server says of who may not change it. */
const onlyUsed = (api: ApiClient) => {
  const { get } = api.skills;
  api.skills.get = async (orgId, skill) => ({
    ...(await get(orgId, skill)),
    access: teamAccess({ everyone: "use" }),
    you: { level: "use", manages: false, answers: false },
  });
};

describe("a skill's page", () => {
  test("its agents, who has access and its versions, each list opening on the whole of it", async () => {
    const { state } = await page("Atendimento");
    expect(controls()).toEqual(
      expect.arrayContaining([
        "Agents",
        "Access",
        "You, Responsible",
        "Everyone, Edits with approval",
        "Version 2, in use",
      ]),
    );
    await press("Agents");
    await press(/^Atlas/);
    expect(asked(state, "skills.setForAgent").at(-1)?.slice(1)).toEqual([ATLAS_ID, [{ skillId: id, enabled: true }]]);
    await press("New agents");
    expect(asked(state, "skills.update").at(-1)).toEqual([ORG_ID, id, { defaultForNewAgents: true }]);
    await press("Close");
    expect(controls()).toContain("Atlas, Not used yet");
  });

  test("an agent's last times open where they were, and a conversation the reader isn't in only says so", async () => {
    await page("Revisão de PR");
    await press(/^Ada, 12 times this week/);
    expect(words()).toContain("Recent uses by Ada");
    expect(controls()).toContain("In a conversation you don't see, Ada in a conversation · now (off)");
    await press(/“revisa o PR do login”/);
    expect(phone.opened.at(-1)).toMatch(/^\/chat\//);
  });

  test("an update waiting for a choice is chosen with the change in sight, and the choice is taken back", async () => {
    const { state } = await page("Revisão de PR");
    await press("More options");
    await press("Update from link");
    await press("Show change");
    expect(words()).toMatch(/What changed in the link.*Rode o lint\./s);
    expect(words()).toMatch(/scripts\/lint\.sh.*\+ biome check \./s);
    await press("Keep the agents' version");
    expect(asked(state, "skills.dismissUpdate")).toEqual([[ORG_ID, id]]);
    expect(controls()).not.toContain("Show change");
    expect(words()).toContain("Kept the agents' version");
    await press("Undo");
    expect(asked(state, "skills.reopenUpdate")).toEqual([[ORG_ID, id]]);
    expect(controls()).toContain("Show change");
  });

  test("one just brought in asks who will know it, unless somebody already does", async () => {
    const { state } = await page("Relatório semanal", { teach: true });
    await press(/^Ada/);
    expect(asked(state, "skills.setForAgent").at(-1)?.slice(1)).toEqual([ADA_ID, [{ skillId: id, enabled: true }]]);
    await press("Close");
    expect(controls()).toContain("Ada, Not used yet");
    await page("Revisão de PR", { teach: true });
    expect(controls()).toContain("Edit");
  });

  /** What the tray that asks who will know it says under its title. */
  const WHO = "Who knows how to do";

  test("one just brought in is given to everyone at once, or to all but one", async () => {
    const { state } = await page("Relatório semanal", { teach: true });
    expect(words()).toContain(WHO);
    await press("All agents");
    const given = asked(state, "skills.setForAgent");
    expect(given.map(([, agentId]) => agentId).sort()).toEqual(state.agents.map((a) => a.id).sort());
    await press(/^Ada/);
    expect(asked(state, "skills.setForAgent").at(-1)?.slice(1)).toEqual([ADA_ID, [{ skillId: id, enabled: false }]]);
    await press("Close");
    expect(controls()).toContain("Atlas, Not used yet");
    expect(controls()).not.toContain("Ada, Not used yet");
  });

  test("everyone leaves the right hand as it is for whoever isn't an administrator, who reads why", async () => {
    const state = withRightHand(seedState(), { canManage: true, canEdit: true, canWrite: false });
    await page("Relatório semanal", { state, teach: true });
    expect(words()).toContain("Only admins change this, because Lodi follows it with everyone");
    expect(() => toPress(/^Lodi/)).toThrow();
    await press("All agents");
    const given = asked(state, "skills.setForAgent").map(([, agentId]) => agentId);
    expect(given.sort()).toEqual(state.agents.flatMap((a) => (a.id === LODI_ID ? [] : [a.id])).sort());
  });

  test("one agent the server refuses goes back alone, and the others stay", async () => {
    const { state } = await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        const { setForAgent } = api.skills;
        api.skills.setForAgent = async (orgId, agentId, skills) => {
          if (agentId === ADA_ID) throw new ApiError(403, "forbidden", "Not yours");
          return setForAgent(orgId, agentId, skills);
        };
      },
    });
    await press("All agents");
    const chosen = [...document.querySelectorAll("[aria-selected=true]")].map((el) => el.getAttribute("aria-label"));
    expect(chosen).toContain("Atlas, Ops");
    expect(chosen.filter((name) => /^(All agents|Ada)/.test(name ?? ""))).toEqual([]);
    expect(asked(state, "skills.setForAgent").length).toBe(state.agents.length - 1);
  });

  test.each<[string, string, Partial<SkillDetail>, Given]>([
    ["somebody the reader can't see knows it", "Relatório semanal", { agentIds: ["agent-hidden"] }, {}],
    ["it is one's own", "Relatório semanal", { ownerUserId: "u-walter" }, {}],
    ["it wasn't just installed", "Relatório semanal", {}, { teach: false }],
  ])("nothing is asked when %s", async (_, name, over, given) => {
    await page(name, {
      teach: true,
      ...given,
      server: (api) => {
        const { get } = api.skills;
        api.skills.get = async (orgId, skill) => ({ ...(await get(orgId, skill)), ...over });
      },
    });
    expect(words()).toContain("Decisões, entregas e pendências.");
    expect(words()).not.toContain(WHO);
  });

  test("nothing is asked of who may not decide it, nor before the skill says who knows it now", async () => {
    const state = seedState();
    meWithRole(state, ["post"]);
    await page("Relatório semanal", { state, teach: true, server: onlyUsed });
    expect(words()).not.toContain(WHO);
    let answer = () => {};
    await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        const { get } = api.skills;
        api.skills.get = async (orgId, skill) => {
          await new Promise<void>((done) => {
            answer = done;
          });
          return { ...(await get(orgId, skill)), agentIds: [ADA_ID] };
        };
      },
    });
    expect(words()).not.toContain(WHO);
    await tell(() => answer());
    await settle(3);
    expect(controls()).toContain("Ada, Not used yet");
    expect(words()).not.toContain(WHO);
  });

  test("a server from before a skill said who knows it isn't taken for nobody", async () => {
    let answer = () => {};
    await show(<SkillScreen id="skill-new" teach />, {
      server: (api) => {
        skillJustInstalled(api);
        const { get, list } = api.skills;
        api.skills.get = async (orgId, skill) => ({ ...(await get(orgId, skill)), agentIds: undefined });
        // Only its list says how many do, and it comes last.
        api.skills.list = async (orgId) => {
          await new Promise<void>((done) => {
            answer = done;
          });
          return (await list(orgId)).map((s) => ({ ...s, agentIds: undefined, agentsCount: 1 }));
        };
      },
    });
    expect(words()).toContain("Read what was merged since the last release.");
    expect(words()).not.toContain(WHO);
    await tell(() => answer());
    await settle(3);
    expect(words()).not.toContain(WHO);
  });

  test("a tray opened before the skill's answer came isn't taken away by the question", async () => {
    let answer = () => {};
    await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        const { get } = api.skills;
        api.skills.get = async (orgId, skill) => {
          await new Promise<void>((done) => {
            answer = done;
          });
          return get(orgId, skill);
        };
      },
    });
    await press("More options");
    await press(/^Rename/);
    await tell(() => answer());
    await settle(3);
    expect(words()).not.toContain(WHO);
    expect(controls()).toContain("Save");
  });

  test("a tray opened again while everyone is still being saved keeps the order of the touches", async () => {
    let first = () => {};
    const held = new Promise<void>((done) => {
      first = done;
    });
    const atlas: boolean[] = [];
    await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        const { setForAgent } = api.skills;
        api.skills.setForAgent = async (orgId, agentId, skills) => {
          if (agentId === ATLAS_ID) atlas.push(skills[0]?.enabled === true);
          else await held;
          return setForAgent(orgId, agentId, skills);
        };
      },
    });
    await press("All agents");
    await press("Close");
    await press("Agents");
    await press(/^Atlas/);
    await press(/^Atlas/);
    await tell(() => first());
    await settle(5);
    expect(atlas).toEqual([true, true, false]);
    const chosen = [...document.querySelectorAll("[aria-selected=true]")].map((el) => el.getAttribute("aria-label"));
    expect(chosen).toContain("Ada, Dev");
    expect(chosen).not.toContain("Atlas, Ops");
  });

  test("a save that never gets an answer gives up, and holds none that comes later", async () => {
    // The tray's wait passes at once.
    const wait = globalThis.setTimeout;
    const soon = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) =>
      wait(run, ms === 30_000 ? 0 : ms)) as typeof setTimeout);
    const saved: string[] = [];
    let dead = true;
    try {
      await page("Relatório semanal", {
        teach: true,
        server: (api) => {
          const { setForAgent } = api.skills;
          api.skills.setForAgent = async (orgId, agentId, skills) => {
            saved.push(agentId);
            if (dead) await new Promise(() => {});
            return setForAgent(orgId, agentId, skills);
          };
        },
      });
      await press("All agents");
      await settle(3);
      expect(saved).toHaveLength(1);
      expect([...document.querySelectorAll("[aria-selected=true]")]).toHaveLength(0);
      dead = false;
      await press(/^Atlas/);
      await settle(3);
      expect(saved.at(-1)).toBe(ATLAS_ID);
      const chosen = [...document.querySelectorAll("[aria-selected=true]")].map((el) => el.getAttribute("aria-label"));
      expect(chosen).toEqual(["Atlas, Ops"]);
    } finally {
      soon.mockRestore();
    }
  });

  test("everyone refused is said once", async () => {
    let asks = 0;
    await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        api.skills.setForAgent = async () => {
          asks += 1;
          throw new ApiError(403, "forbidden", "Not yours");
        };
      },
    });
    const failed = spyOn(haptics, "error");
    await press(/^Ada/);
    const once = failed.mock.calls.length;
    expect([asks, once > 0]).toEqual([1, true]);
    await press("All agents");
    expect(asks).toBeGreaterThan(2);
    expect(failed).toHaveBeenCalledTimes(once + 1);
    failed.mockRestore();
  });

  test("an agent touched again and again ends as the server last took it", async () => {
    let first = true;
    let refuse = () => {};
    const { state } = await page("Relatório semanal", {
      teach: true,
      server: (api) => {
        const { setForAgent } = api.skills;
        api.skills.setForAgent = async (...args) => {
          if (!first) return setForAgent(...args);
          first = false;
          await new Promise<void>((done) => {
            refuse = done;
          });
          throw new ApiError(500, "internal", "Try again");
        };
      },
    });
    for (let taps = 0; taps < 3; taps++) await press(/^Ada/);
    await tell(() => refuse());
    await settle();
    // On (refused), off, on.
    expect(asked(state, "skills.setForAgent").map((call) => call.at(-1))).toEqual([
      [{ skillId: id, enabled: false }],
      [{ skillId: id, enabled: true }],
    ]);
    expect(toPress(/^Ada/).getAttribute("aria-selected")).toBe("true");
  });

  test("nothing is asked over another page, only once one is back", async () => {
    let answer = () => {};
    const state = seedState();
    const One = () => {
      id = useSkills(ORG_ID).data?.find((s) => s.name === "Relatório semanal")?.id ?? id;
      return id ? <SkillScreen id={id} teach /> : null;
    };
    await show(<Stacked first={<One />} screens={{ "/drive": () => <div>Drive</div> }} />, {
      state,
      server: (api) => {
        const { get } = api.skills;
        api.skills.get = async (orgId, skill) => {
          await new Promise<void>((done) => {
            answer = done;
          });
          return get(orgId, skill);
        };
      },
    });
    await tell(() => router.push("/drive" as never));
    await tell(() => answer());
    await settle(3);
    expect(document.body.textContent).not.toContain(WHO);
    await swipeBack();
    expect(words()).toContain(WHO);
  });

  test("who may not change it reads it, and may only take a copy", async () => {
    const state = seedState();
    meWithRole(state, ["post"]);
    await page("Relatório semanal", { state, server: onlyUsed });
    expect(words()).toContain("Decisões, entregas e pendências.");
    expect(controls().filter((name) => /^Edit$|Ask Lodi/.test(name))).toEqual([]);
    await press("Access");
    expect(words()).toContain("Uses");
    expect(controls().filter((name) => /Save|Add a person/.test(name))).toEqual([]);
    await press("Close");
    await press("More options");
    expect(controls()).toEqual(["Download .zip"]);
  });

  test("one that was taken out meanwhile says so", async () => {
    await page("Atendimento", {
      server: (api) => {
        api.skills.get = () => Promise.reject(new ApiError(404, "not_found", "No such skill"));
      },
    });
    expect(words()).toContain("This skill isn't here");
    expect(controls()).toEqual([]);
  });
});

describe("a change asked in one's own words", () => {
  const ask = async (said: string) => {
    await press(ASK);
    await type(ASK, said);
    await press("Send");
    await settle(4);
  };

  test("nothing changes until it is read and applied, and it is taken back from what is said", async () => {
    const { state, body } = await page("Relatório semanal");
    const was = await body();
    await ask("Add the sales");
    expect(words()).toContain("You asked: “Add the sales”");
    expect(await body()).toBe(was);
    await press("Save");
    expect(asked(state, "skills.saveText").at(-1)?.[2]).toMatchObject({ words: "Add the sales", version: 1 });
    expect(await body()).toBe(`${was}\n\nAdd the sales`);
    expect(controls()).toContain(ASK);
    await press("Undo");
    expect(await body()).toBe(was);
  });

  test("closed, it waits in the glass until it is applied", async () => {
    await page("Relatório semanal");
    await ask("Add the sales");
    await press("Close");
    await press(/^Lodi suggests a change/);
    expect(words()).toContain("You asked: “Add the sales”");
  });

  test("the skill changed meanwhile: it stays, and is applied over what the skill says by then", async () => {
    const { elsewhere, body } = await page("Relatório semanal");
    const was = await body();
    await ask("Add the sales");
    await elsewhere("Theirs.");
    await press("Save");
    expect(await body()).toBe("Theirs.");
    await press("Save");
    expect(await body()).toBe(`${was}\n\nAdd the sales`);
    expect(controls()).toContain(ASK);
  });

  test("a text that would stay the same is said, and what was asked is there to say in another way", async () => {
    await page("Relatório semanal", {
      server: (api) => {
        api.skills.propose = async (orgId, skill) => {
          const { description, body, version } = await api.skills.get(orgId, skill);
          return { description, body, version };
        };
      },
    });
    await ask("Make it better");
    expect(words()).toContain("The text would stay the same.");
    expect(words()).not.toContain("You asked:");
    expect(controls()).toContain("Draft: Make it better");
  });
});
