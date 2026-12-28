import { afterEach, describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, useSkills } from "@agenteschat/client";
import { withRightHand } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { SkillScreen } = await import("../../src/features/skills/SkillScreen");
const { writings } = await import("../../src/features/skills/writings");
const { drafts } = await import("../../src/lib/drafts");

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

describe("a skill's page", () => {
  test("where it was used opens there, and a conversation the reader isn't in only says so", async () => {
    await page("Revisão de PR");
    expect(controls()).toContain("Who knows it, Ada");
    expect(words()).toContain("In a conversation you don't see");
    expect(controls().filter((name) => name.includes("In a conversation you don't see"))).toEqual([]);
    await press(/“revisa o PR do login”/);
    expect(phone.opened.at(-1)).toMatch(/^\/chat\//);
  });

  test("the last change opens on what it changed, and is taken back there", async () => {
    const { state, body } = await page("Atendimento");
    await press(/Ada improved it$/);
    expect(words()).toContain("Seja breve e cordial.");
    await press("Undo");
    expect(asked(state, "skills.undoUpdate")).toEqual([[ORG_ID, id]]);
    expect(await body()).toBe("# Atendimento\n\nSeja cordial.");
    expect(words()).toContain("Atendimento is back as it was.");
    await press(/Ada improved it, undone$/);
    expect(controls()).not.toContain("Undo");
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
    await press("Undo");
    expect(asked(state, "skills.reopenUpdate")).toEqual([[ORG_ID, id]]);
    expect(controls()).toContain("Show change");
  });

  test("one just brought in asks who will know it, unless somebody already does", async () => {
    const { state } = await page("Relatório semanal", { teach: true });
    await press(/^Ada/);
    expect(asked(state, "skills.setForAgent").at(-1)?.slice(1)).toEqual([ADA_ID, [{ skillId: id, enabled: true }]]);
    await press("Close");
    expect(controls()).toContain("Who knows it, Ada");
    await page("Revisão de PR", { teach: true });
    expect(controls()).toContain("Edit");
  });

  test("who may not change it reads it, and may only take a copy", async () => {
    const state = seedState();
    meWithRole(state, ["post"]);
    await page("Relatório semanal", { state });
    expect(words()).toContain("Decisões, entregas e pendências.");
    expect(controls()).toEqual(["More options"]);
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
    await press("Apply as v2");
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
    await press("Apply as v2");
    expect(await body()).toBe("Theirs.");
    await press("Apply as v3");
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
