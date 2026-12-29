import { afterEach, describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type Skill } from "@agenteschat/client";
import { withRightHand } from "../../../web/test/fake-api";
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
  type,
  words,
} from "../render";

const { SkillsScreen } = await import("../../src/features/skills/SkillsScreen");
const { writings } = await import("../../src/features/skills/writings");
const { drafts } = await import("../../src/lib/drafts");

const TEACH = "Teach something new";
const WROTE = "Here's what I wrote. Check it before saving.";
const KEEP = `teach:${ORG_ID}`;

afterEach(() => {
  writings.drop(KEEP);
  drafts.set(KEEP, "");
});

/** Skills listed beside the workspace's own. */
const also = (more: (all: Skill[]) => Partial<Skill>[]) => (api: ApiClient) => {
  const { list } = api.skills;
  api.skills.list = async (orgId) => {
    const all = await list(orgId);
    return [...all, ...more(all).map((s, i) => ({ ...all[0], id: `more-${i}`, sourceUrl: null, ...s }) as Skill)];
  };
};
const repo = (names: string[]) =>
  names.map((name) => ({ name, title: name, sourceUrl: `https://github.com/acme/kit/tree/main/${name}`, weekUses: 0 }));

describe("the list", () => {
  test("a skill says who knows it and how much it was used, the most used first, and a press opens it", async () => {
    await show(<SkillsScreen />);
    const rows = controls().filter((name) => /^(Revisão de PR|Atendimento|Relatório)/.test(name));
    expect(rows).toEqual([
      "Revisão de PR, Ada · 12 times this week",
      "Atendimento, No agent yet · 3 times this week",
      "Relatório semanal, No agent yet",
    ]);
    await press(/^Revisão de PR/);
    expect(phone.opened.at(-1)).toMatch(/^\/settings\/skills\/skill/);
  });

  test("held, it is taught to another agent there and then", async () => {
    const { state } = await show(<SkillsScreen />);
    await press(/^Revisão de PR/, { hold: 600 });
    await press("Teach another agent");
    await press(/^Atlas/);
    const [, agentId, skills] = asked(state, "skills.setForAgent").at(-1) ?? [];
    expect([agentId, skills]).toEqual([ATLAS_ID, [expect.objectContaining({ enabled: true })]]);
    await press("Close");
    expect(controls()).toContain("Revisão de PR, Ada and Atlas · 12 times this week");
  });

  test("one's own stand apart, and somebody else's is only taken out", async () => {
    const { state } = await show(<SkillsScreen />, {
      server: also(() => [
        { name: "tone", title: "My tone", ownerUserId: "u-walter", weekUses: 0 },
        { name: "notes", title: "João's notes", ownerUserId: "u-joao", weekUses: 0 },
      ]),
    });
    const said = words();
    const at = ["TeamRevisão de PR", "Only mineMy tone", "Others' personal skills", "João's notes"].map((w) =>
      said.indexOf(w),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    await press(/^João's notes/);
    expect(controls()).toContain("Remove");
    expect(controls()).not.toContain("Edit the text");
    await press("Remove");
    await press("Remove");
    expect(asked(state, "skills.remove").at(-1)?.[1]).toBe("more-1");
  });

  test("a repository's skills are one line that opens to them, and the search finds one inside it", async () => {
    await show(<SkillsScreen />, { server: also(() => repo(["deploy", "triage", "release", "changelog"])) });
    expect(controls()).toContain("acme/kit, 4");
    expect(words()).not.toContain("triage");
    await press("acme/kit, 4");
    expect(controls()).toContain("triage, Ada");
    await press("acme/kit, 4");
    await press("Search skills");
    await type("Search skills", "triage");
    expect(controls()).toContain("triage, Ada");
    expect(words()).not.toContain("Atendimento");
  });
});

describe("teaching something new", () => {
  const teach = async (said = "Refunds go back within 7 days") => {
    await press(TEACH);
    await type(TEACH, said);
    await press("Send");
    await settle(4);
  };

  test("said in one's words, it comes written, is given to who will know it, and opens once saved", async () => {
    const { state } = await show(<SkillsScreen />, { state: withRightHand(seedState()) });
    await teach();
    expect(asked(state, "skills.draft").at(-1)?.[1]).toMatchObject({ words: "Refunds go back within 7 days" });
    expect(words()).toContain("Quando chegar um pedido de reembolso.");
    expect(words()).toContain("Confira se o pedido está dentro de 7 dias.");
    // Its name heads the text too: said once.
    expect(words().match(/Reembolsos/g)).toHaveLength(1);
    // What it needs that whoever is picked doesn't have yet.
    expect(words()).not.toContain("use E-mail yet");
    await press("Ada");
    expect(words()).toContain("Ada doesn't use E-mail yet.");
    await press("Save and teach");
    expect(asked(state, "skills.saveDraft").at(-1)?.[1]).toMatchObject({ name: "reembolsos", agentIds: [ADA_ID] });
    expect(phone.opened.at(-1)).toMatch(/^\/settings\/skills\/skill/);
    expect(words()).toContain("Reembolsos is ready. Ada knows it.");
    expect(controls()).toContain(TEACH);
  });

  test("what is still wrong is said in words, and it is written again in place", async () => {
    const { state } = await show(<SkillsScreen />, { state: withRightHand(seedState()) });
    await teach();
    await press("Adjust");
    await type(/^Adjust/, "Copy the finance team");
    await press("Adjust");
    await settle(4);
    expect(asked(state, "skills.draft").at(-1)?.[1]).toMatchObject({ change: "Copy the finance team" });
    expect(words()).toContain("Copy the finance team");
  });

  test("refused, the words are back in the glass with the reason", async () => {
    await show(<SkillsScreen />, {
      server: (api) => {
        api.skills.draft = async () => {
          throw new ApiError(502, "skill.draft_failed", "The AI didn't answer");
        };
      },
    });
    await teach();
    expect(pressable(/Refunds go back within 7 days$/)).toBeTruthy();
    expect(writings.get(KEEP)).toBeUndefined();
  });

  test("with no AI to write it, the way to connect one", async () => {
    await show(<SkillsScreen />, {
      server: (api) => {
        api.skills.draft = async () => {
          throw new ApiError(400, "skill.draft_no_ai", "No AI to write with");
        };
      },
    });
    await teach();
    await press("Connect an AI");
    expect(phone.opened.at(-1)).toBe("/connect-ai");
  });

  test("one may go on elsewhere while it is written: it waits in the glass", async () => {
    let write = () => {};
    await show(<SkillsScreen />, {
      state: withRightHand(seedState()),
      server: (api) => {
        const draft = api.skills.draft;
        api.skills.draft = async (...asked) => {
          await new Promise<void>((done) => (write = done));
          return draft?.(...asked) as never;
        };
      },
    });
    await teach();
    expect(words()).toContain("Lodi is writing…");
    const Elsewhere = () => null;
    await show(<Elsewhere />);
    write();
    await settle(4);
    await show(<SkillsScreen />, { state: withRightHand(seedState()) });
    await press(new RegExp(`^${WROTE}`));
    expect(words()).toContain("Quando chegar um pedido de reembolso.");
  });

  test("a password in what was written is asked about before anyone can read it", async () => {
    const { state } = await show(<SkillsScreen />, {
      server: (api) => {
        const draft = api.skills.draft;
        api.skills.draft = async (...said) => {
          const written = await draft?.(...said);
          return { ...written, body: "1. Sign in with password: Tr0ub4dor&3xyz\n2. Answer." } as never;
        };
      },
    });
    await teach();
    await press("Save");
    expect(asked(state, "skills.saveDraft")).toEqual([]);
    expect(words()).toContain("Tr0ub4dor&3xyz");
  });

  test("who doesn't manage agents teaches their own", async () => {
    const state = seedState();
    meWithRole(state, []);
    await show(<SkillsScreen />, { state });
    await teach();
    expect(asked(state, "skills.draft").at(-1)?.[1]).toMatchObject({ personal: true });
    await press("Save");
    expect(asked(state, "skills.saveDraft").at(-1)?.[1]).toMatchObject({ personal: true });
  });

  test("from the bar while something is looked for, the glass goes from the search to it", async () => {
    await show(<SkillsScreen />, { server: also(() => repo(["deploy", "triage", "release", "changelog"])) });
    await press("Search skills");
    await type("Search skills", "triage");
    await press("New");
    await press(TEACH);
    expect(field(TEACH)).toBeTruthy();
    expect(words()).toContain("Atendimento");
  });
});
