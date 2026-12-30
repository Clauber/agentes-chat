import { afterEach, describe, expect, test } from "bun:test";
import { type ApiClient, type SkillAccess, useSkills } from "@agenteschat/client";
import { fakeSkillChangesOf, withRightHand } from "../../../web/test/fake-api";
import { type FakeSkillChanges, teamAccess } from "../../../web/test/fakes/skill-changes";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  field,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  tell,
  type,
  words,
} from "../render";

const { SkillScreen } = await import("../../src/features/skills/SkillScreen");
const { SkillsScreen } = await import("../../src/features/skills/SkillsScreen");
const { SkillVersionScreen } = await import("../../src/features/skills/VersionScreen");
const { writings } = await import("../../src/features/skills/writings");
const { drafts } = await import("../../src/lib/drafts");

const WAS = "# Atendimento\n\nSeja breve e cordial.";
const TEXT = "Text";
const ME = "u-walter";
const JOAO = "u-joao";
const joao = { type: "person", id: JOAO } as const;

let id = "";
afterEach(() => {
  writings.drop(`ask-skill:${id}`);
  drafts.set(`ask-skill:${id}`, "");
  id = "";
});

type Put = Parameters<FakeSkillChanges["put"]>[2];
interface Given {
  /** Texts the person saved in the skill called Atendimento before its page opens, each a version. */
  edits?: string[];
  /** Changes sent before the page opens. */
  puts?: Put[];
  /** Opened from a notice of the change at this place. */
  open?: number;
  /** João answers for the skill, and the person reading holds no right over agents. */
  member?: Partial<SkillAccess>;
  /** What is set on it where the person reading answers for it. */
  mine?: Partial<SkillAccess>;
  changes?: (fake: FakeSkillChanges) => void;
}

/** The page of the skill the team answers customers with. */
async function page({ edits = [], puts = [], open, member, mine, changes }: Given = {}) {
  const state = withRightHand(seedState());
  if (member) meWithRole(state, ["post"]);
  const sent: string[] = [];
  let ready = Promise.resolve();
  const One = () => {
    id = useSkills(ORG_ID).data?.find((s) => s.name === "Atendimento")?.id ?? id;
    return id ? <SkillScreen id={id} change={open === undefined ? undefined : sent[open]} /> : null;
  };
  const server = (api: ApiClient) => {
    const fake = fakeSkillChangesOf.get(api);
    if (!fake) throw new Error("no changes fake");
    changes?.(fake);
    const { list } = api.skills;
    ready = (async () => {
      const care = (await list(ORG_ID)).find((s) => s.name === "Atendimento");
      if (!care) throw new Error("no skill");
      const { update } = api.skills;
      await update(ORG_ID, care.id, {
        responsibleUserId: ME,
        ...(mine ? { access: teamAccess(mine) } : {}),
      } as never);
      for (const [i, body] of edits.entries())
        await api.skills.saveText?.(ORG_ID, care.id, {
          description: care.description,
          body,
          version: care.version + i,
        });
      if (member)
        await api.skills.update(ORG_ID, care.id, { responsibleUserId: JOAO, access: teamAccess(member) } as never);
      for (const put of puts) sent.push((await fake.put(ORG_ID, care.id, put)).id);
      state.calls.length = 0;
    })();
    api.skills.list = async (orgId) => {
      await ready;
      return list(orgId);
    };
  };
  const { api, client } = await show(<One />, { state, server });
  await settle(6);
  const fake = fakeSkillChangesOf.get(api) as FakeSkillChanges;
  return { state, api, client, fake, sent, now: () => api.skills.get(ORG_ID, id) };
}
const suggested = (body: string, over: Put = {}): Put => ({ by: joao, hold: "suggested", after: { body }, ...over });
const CLEAR = suggested("# Atendimento\n\nSeja claro e cordial.");

describe("a change that waits for me", () => {
  test("whose, its tests one by one, the text with it marked; Approve puts it in use, with Undo", async () => {
    const { state, sent, now } = await page({
      puts: [
        {
          ...CLEAR,
          check: {
            ok: true,
            by: "ai",
            findings: [],
            why: "Troca breve por claro",
            tests: [{ agentId: ADA_ID, ask: "Meu pedido não chegou", ok: true, why: "Mais direta." }],
            at: new Date().toISOString(),
          },
        },
      ],
    });
    expect(words()).toContain("João wants to change this skill");
    expect(words()).toContain("Troca breve por claro");
    expect(words()).toMatch(/Seja.*breve.*claro.*e cordial\./s);
    expect(words()).not.toContain("Meu pedido não chegou");
    await press("See the tests");
    expect(words()).toContain("Meu pedido não chegou");
    expect(words()).toContain("Mais direta.");
    // What waits is answered first: the glass that asks for another change gives way.
    expect(controls()).not.toContain("Ask Lodi for a change");

    await press("Approve");
    expect(asked(state, "skills.approveChange")).toEqual([[ORG_ID, sent[0], { version: 2 }]]);
    expect((await now()).body).toBe("# Atendimento\n\nSeja claro e cordial.");
    expect(words()).toContain("Atendimento is on version 3.");
    expect(controls()).not.toContain("Approve");
    // A change a person approved waits for them again.
    await press("Undo");
    expect((await now()).body).toBe(WAS);
    expect(controls()).toContain("Approve");
  });

  test("Decline leaves the skill as it was, with Undo", async () => {
    const { state, sent, now } = await page({ puts: [CLEAR] });
    await press("Decline");
    expect(asked(state, "skills.refuseChange")).toEqual([[ORG_ID, sent[0]]]);
    expect(words()).toContain("Change declined.");
    expect(words()).not.toContain("João wants to change this skill");
    expect((await now()).body).toBe(WAS);
    await press("Undo");
    expect(asked(state, "skills.reopenChange")).toEqual([[ORG_ID, sent[0]]]);
    expect(words()).toContain("João wants to change this skill");
  });

  test("Edit starts from its text, and saving approves it as edited", async () => {
    const { state, sent } = await page({ puts: [CLEAR] });
    await press("Edit");
    expect(words()).toContain("With the change from João. Saving approves it.");
    expect(field(TEXT).value).toBe("# Atendimento\n\nSeja claro e cordial.");
    await type(TEXT, "# Atendimento\n\nSeja claro.");
    await press("Save");
    expect(asked(state, "skills.approveChange")).toEqual([
      [ORG_ID, sent[0], { version: 2, text: expect.objectContaining({ body: "# Atendimento\n\nSeja claro." }) }],
    ]);
    expect(asked(state, "skills.saveText")).toEqual([]);
    expect(controls()).not.toContain("Decline");
  });

  test("what the evaluation found stands on it, and a file it brings is read under the text", async () => {
    await page({
      puts: [
        {
          ...CLEAR,
          hold: "found",
          check: {
            ok: false,
            by: "code",
            findings: [
              { kind: "address", value: "https://novo.example.com" },
              { kind: "script", value: "scripts/total.sh" },
            ],
            at: new Date().toISOString(),
          },
          files: [{ path: "scripts/total.sh", before: null, after: "sum", large: false, runs: true }],
        },
      ],
    });
    expect(words()).toContain("New destination: https://novo.example.com.");
    expect(words()).toContain("A file that agents run: scripts/total.sh.");
    expect(words()).toMatch(/scripts\/total\.sh.*new.*\+ sum/s);
    expect(controls()).toContain("Approve");
  });

  test("one that changed the same lines goes in only edited", async () => {
    await page({ puts: [{ ...CLEAR, hold: "outdated", conflict: true }] });
    expect(words()).toContain("The skill changed in the same place");
    expect(controls()).not.toContain("Approve");
    expect(controls().filter((name) => name === "Edit")).toHaveLength(2);
  });

  test("an agent asked for its opinion: never the one that wrote it, and the person still decides", async () => {
    const { state, sent } = await page({
      puts: [{ ...CLEAR, by: { type: "agent", id: ADA_ID } }],
      changes: (fake) => {
        fake.opinion = () => ({ ok: false, why: "Perde o tom cordial." });
      },
    });
    await press("Ask an agent's opinion");
    expect(pressable(/^Ada/)).toBeNull();
    await press(/^Atlas/);
    expect(asked(state, "skills.askOpinion")).toEqual([[ORG_ID, sent[0], ATLAS_ID]]);
    expect(words()).toContain("Atlas wouldn't approve");
    expect(words()).toContain("Perde o tom cordial.");
    expect(controls()).toEqual(expect.arrayContaining(["Approve", "Decline", "Ask another opinion"]));
  });

  const two: Put[] = [
    { ...CLEAR, createdAt: "2026-10-14T10:00:00.000Z" },
    suggested("# Atendimento\n\nSeja formal.", {
      by: { type: "agent", id: ATLAS_ID },
      createdAt: "2026-10-14T12:00:00.000Z",
    }),
  ];
  test("several: the one that waits the longest first, and a press on another shows that one", async () => {
    const { state, sent } = await page({ puts: two });
    expect(words()).toContain("João wants to change this skill");
    await press("Atlas, Also waiting");
    expect(words()).toContain("Atlas wants to change this skill");
    expect(words()).toContain("formal");
    await press("Decline");
    expect(asked(state, "skills.refuseChange")).toEqual([[ORG_ID, sent[1]]]);
    expect(words()).toContain("João wants to change this skill");
  });

  test("a notice opens on its own change", async () => {
    await page({ puts: two, open: 1 });
    expect(words()).toContain("Atlas wants to change this skill");
  });

  test("one decided elsewhere meanwhile says so and goes", async () => {
    const { api, sent } = await page({ puts: [CLEAR] });
    await api.skills.refuseChange?.(ORG_ID, sent[0] ?? "");
    await press("Approve");
    expect(words()).toMatch(/already decided/i);
    expect(controls()).not.toContain("Approve");
  });
});

describe("changing a skill someone else answers for", () => {
  const write = async (what: string, body: string, send: string) => {
    await press(what);
    await type(TEXT, body);
    await press(send);
  };

  test("a suggestion waits for who answers for it, and its author edits it or takes it back", async () => {
    const { now } = await page({ member: {} });
    await press("Edit");
    expect(words()).toContain("João approves it before it's in use.");
    await type(TEXT, "# Atendimento\n\nSeja breve, cordial e claro.");
    await press("Send for approval");
    expect(words()).toContain("Your change is waiting for João");
    expect(words()).toContain("It passed the check");
    expect((await now()).body).toBe(WAS);
    // One change of one's own at a time, and no deciding it oneself.
    expect(controls().filter((name) => /^Edit$|Approve|Ask Lodi/.test(name))).toEqual(["Edit"]);

    await write("Edit", "# Atendimento\n\nSeja claro.", "Send for approval");
    expect((await now()).open).toHaveLength(1);
    await press("Take back");
    expect(words()).toContain("You took your change back.");
    expect(controls()).toContain("Edit");
    await press("Undo");
    expect(words()).toContain("Your change is waiting for João");
  });

  test("asked of the right hand, it is a suggestion too", async () => {
    const { state } = await page({ member: {} });
    await press("Ask Lodi for a change");
    await type("Ask Lodi for a change", "Add the hours");
    await press("Send");
    await settle(4);
    expect(words()).toContain("João approves it before it's in use.");
    await press("Send for approval");
    expect(asked(state, "skills.saveText").at(-1)?.[2]).toMatchObject({ words: "Add the hours" });
    expect(words()).toContain("Your change is waiting for João");
  });

  test("who edits is live once it passes; one that fails comes back to them with why", async () => {
    const { now } = await page({
      member: { everyone: "edit" },
      changes: (fake) => {
        fake.evaluate = (_c, after) =>
          after.body.includes("grite")
            ? {
                ok: false,
                findings: [{ kind: "test" }],
                tests: [{ agentId: ADA_ID, ask: "Meu pedido não chegou", ok: false, why: "A resposta ficou ríspida." }],
              }
            : { ok: true };
      },
    });
    await press("Edit");
    expect(words()).toContain("In use as soon as it passes the check.");
    await type(TEXT, "# Atendimento\n\nSempre grite.");
    await press("Save");
    expect(words()).toContain("Your change came back");
    expect(words()).toContain("Ada did worse with it");
    expect(words()).toContain("A resposta ficou ríspida.");
    expect((await now()).body).toBe(WAS);

    await write("Edit", "# Atendimento\n\nSeja claro.", "Save");
    expect(words()).toContain("Atendimento is on version 3.");
    expect(words()).not.toContain("Your change came back");
    expect((await now()).body).toBe("# Atendimento\n\nSeja claro.");
  });

  test("one still being evaluated says so, and how it ends is said here", async () => {
    const { client, fake, now } = await page({
      member: { everyone: "edit" },
      changes: (f) => {
        f.evaluate = () => null;
      },
    });
    await write("Edit", "# Atendimento\n\nSeja claro.", "Save");
    expect(words()).toContain("Checking your change");
    expect(controls()).toContain("Take back");
    expect(controls()).not.toContain("Edit");
    const [change] = (await now()).open ?? [];
    fake.evaluate = () => ({ ok: true });
    await fake.settle(ORG_ID, change?.id ?? "");
    await tell(() => void client.refetchQueries());
    await settle(6);
    expect(words()).not.toContain("Checking your change");
    expect(words()).toContain("Atendimento is on version 3.");
    expect(controls()).toContain("Edit");
  });
});

describe("the list", () => {
  test("it opens on what waits for me, and a press goes straight to the change", async () => {
    let change = "";
    const state = seedState();
    let put = Promise.resolve();
    await show(<SkillsScreen />, {
      state,
      server: (api) => {
        const { list } = api.skills;
        put = (async () => {
          id = (await list(ORG_ID)).find((s) => s.name === "Atendimento")?.id ?? "";
          const sent = await fakeSkillChangesOf
            .get(api)
            ?.put(ORG_ID, id, { ...CLEAR, words: "Troque breve por claro" });
          change = sent?.id ?? "";
        })();
        api.skills.list = async (orgId) => {
          await put;
          return list(orgId);
        };
      },
    });
    expect(words()).toMatch(/Waiting for you.*Atendimento.*Team/s);
    await press(/^Atendimento, João: /);
    expect(phone.opened.at(-1)).toBe(`/settings/skills/${id}?change=${change}`);
  });

  test("who may only suggest on a team skill is offered that, and nothing that changes it", async () => {
    const state = seedState();
    meWithRole(state, ["post"]);
    await show(<SkillsScreen />, {
      state,
      server: (api) => {
        const { list } = api.skills;
        api.skills.list = async (orgId) =>
          (await list(orgId)).map((s) => ({
            ...s,
            responsibleUserId: JOAO,
            you: { level: "suggest", manages: false, answers: false },
          }));
      },
    });
    await press(/^Atendimento/, { hold: 600 });
    expect(controls()).toEqual(["Edit"]);
  });
});

describe("a skill's versions", () => {
  /** The version called `name`, opened from the skill's page. */
  const open = async (given: Given, name: string) => {
    const got = await page(given);
    await press(name);
    const event = new URLSearchParams(String(phone.opened.at(-1)).split("?")[1]).get("version") ?? "";
    const { skills } = got.api;
    await show(<SkillVersionScreen id={id} event={event} />, {
      state: got.state,
      server: (api) => void Object.assign(api.skills, skills),
    });
    await settle(4);
    return got;
  };

  test("an older one shows what it changed, and is brought back as a new one", async () => {
    const got = await open({ edits: ["Um texto.", "Dois textos."] }, "Version 3");
    expect(words()).toContain("Walter edited the text");
    expect(words()).toContain("Um texto.");
    await press("Use this version");
    expect(asked(got.state, "skills.restoreVersion")).toEqual([[ORG_ID, id, 3]]);
    expect((await got.now()).body).toBe("Um texto.");
    expect(words()).toContain("Atendimento is back to the text of version 3.");
    expect(phone.back).toBe(1);
  });

  test("the one in use says what it changed, and is undone there", async () => {
    const got = await open({}, "Version 2, in use");
    expect(words()).toContain("Ada improved it");
    await press("Undo");
    expect(asked(got.state, "skills.undoUpdate")).toEqual([[ORG_ID, id]]);
    expect((await got.now()).body).toBe("# Atendimento\n\nSeja cordial.");
  });

  test("who only suggests sends it for approval", async () => {
    const got = await open({ edits: ["Um texto.", "Dois textos."], member: {} }, "Version 3");
    await press("Request this version");
    expect((await got.now()).open).toEqual([expect.objectContaining({ kind: "restore", mine: true })]);
    expect((await got.now()).body).toBe("Dois textos.");
  });
});

describe("who has access to a skill", () => {
  const level = async (who: string, to: string) => {
    await press(new RegExp(`^${who}, `));
    await press(to);
  };

  test("what everyone may do, a person who edits, who approves: only what changed is sent", async () => {
    const { state } = await page();
    await press("Access");
    expect(words()).toContain("Who edits with approval waits for you.");
    await level("Everyone", "Uses");
    await press("Add a person or a role");
    await press(/^João/);
    await press("Back");
    await level("João", "Edits");
    await press(/^Who approves/);
    await press("Atlas");
    expect(words()).toContain("Who edits with approval waits for Atlas.");
    await press("Save");
    expect(asked(state, "skills.setAccess")).toEqual([
      [ORG_ID, id, { everyone: "use", editors: { userIds: [JOAO], roleIds: [] }, approverAgentId: ATLAS_ID }],
    ]);
    expect(controls()).toEqual(
      expect.arrayContaining(["You, Responsible", "Atlas, Approves", "Everyone, Uses", "João, Edits"]),
    );
  });

  test("a role approves in the agent's place, and the list says so", async () => {
    const { state } = await page({ mine: { approverAgentId: ATLAS_ID } });
    await press("Access");
    await press(/^Who approves/);
    await press(/^Admin/);
    expect(words()).toContain("Who edits with approval waits for Admin.");
    await press("Save");
    expect(asked(state, "skills.setAccess")).toEqual([
      [ORG_ID, id, { approverAgentId: null, approverRoleId: "role-admin" }],
    ]);
    expect(controls()).toContain("Admin, Approves");
  });

  test("passed on, the other person answers for it, and whoever did still edits it", async () => {
    const { state } = await page();
    await press("Access");
    await press("Add a person or a role");
    await press(/^João/);
    await press("Back");
    await level("João", "Responsible");
    await press("Save");
    expect(asked(state, "skills.setAccess").at(-1)?.[2]).toEqual({
      responsibleUserId: JOAO,
      editors: { userIds: [ME], roleIds: [] },
    });
    expect(words()).toContain("João is now responsible for Atendimento.");
    expect(controls()).toEqual(expect.arrayContaining(["João, Responsible", "You, Edits"]));
  });

  test("closed with something chosen, it asks first", async () => {
    const { state } = await page();
    await press("Access");
    await level("Everyone", "Doesn't see it");
    expect(words()).toContain("Only visible to the roles and people on the list.");
    await press("Close");
    await press("Discard");
    expect(asked(state, "skills.setAccess")).toEqual([]);
    expect(controls()).toContain("Everyone, Edits with approval");
  });
});
