import type { ApiClient, SkillAccess, SkillDetail } from "@agenteschat/client";
import type { Meta, StoryContext, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ADA_ID, ADMIN_ROLE_ID, ATLAS_ID, fakeSkillChangesOf, NOW, ORG_ID } from "../../test/fake-api";
import type { FakeSkillChanges } from "../../test/fakes/skill-changes";
import { goTo } from "../app";
import { dialogOpen, openMenu, press } from "../plays";
import { filesScreen } from "./page";

const meta = {
  title: "Web/Files/Skill",
  parameters: {
    covers: {
      route: "/org/$orgId/skills/$skillId",
      files: [
        "components/skills/SkillPage.tsx",
        "components/skills/SkillEditor.tsx",
        "components/skills/SkillAccessDialog.tsx",
        "components/skills/SkillAside.tsx",
        "components/skills/ChangeCard.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const skills = `/org/${ORG_ID}/skills`;
const page = () => within(document.body);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const WHEN = "Use on Mondays and whenever someone asks for last week's sales.";
const BODY = `# Weekly sales summary

One message in #sales, short enough to read on a phone.

## Where the numbers come from

1. Closed orders in the store, Monday to Sunday.
2. Refunds, taken off the total.
3. The goal in the "Goals 2026" sheet.

## How to write it

- Start with the total and how it compares with the week before.
- Name the three products that sold the most.
- Say what fell and why, when the orders show it.

Never send a customer's name or phone.`;
const AFTER = BODY.replace("Monday to Sunday", "Sunday to Saturday").replace(
  "- Name the three products that sold the most.",
  "- Name the three products that sold the most, each with its share of the total.\n- Add the goal of the month and how much is missing.",
);

type Prepared = { api: ApiClient; id: string; changes: FakeSkillChanges };
/** Its page on a skill of the team, with whatever `prepare` puts on it. */
const one = (
  prepare?: (p: Prepared) => unknown,
  play?: (context: StoryContext) => unknown,
  options: { member?: boolean; search?: string } = {},
): StoryObj => {
  let id = "";
  return filesScreen(skills, {
    ...(options.member
      ? {
          state: (state) => {
            const org = state.me?.organizations[0];
            if (org) org.role = "member";
            return state;
          },
        }
      : {}),
    prepare: async (api) => {
      const changes = fakeSkillChangesOf.get(api);
      if (!changes || !api.skills.saveText) throw new Error("no skills fake");
      const made = await api.skills.create(ORG_ID, { name: "weekly-sales", description: WHEN, body: BODY });
      id = made.id;
      await api.skills.update(ORG_ID, id, {
        title: "Weekly sales summary",
        summary: "Last week's sales in one message, every Monday.",
        icon: "chart",
      } as never);
      await api.skills.setForAgent(ORG_ID, ADA_ID, [{ skillId: id, enabled: true }]);
      await api.skills.setForAgent(ORG_ID, ATLAS_ID, [{ skillId: id, enabled: true }]);
      await prepare?.({ api, id, changes });
    },
    play: async (context) => {
      await goTo(context, `${skills}/${id}${options.search ?? ""}`);
      await page().findByRole("heading", { level: 1, name: "Weekly sales summary" }, { timeout: 5000 });
      await play?.(context);
    },
  });
};
const joao = { type: "person", id: "u-joao" } as const;
const ada = { type: "agent", id: ADA_ID } as const;
const passed = {
  ok: true,
  by: "ai",
  findings: [],
  why: "Counts the week from Sunday and adds the goal of the month",
  tests: [
    {
      agentId: ADA_ID,
      ask: "How were sales last week?",
      ok: true,
      why: "Same total, and now it says what is missing.",
    },
    { agentId: ATLAS_ID, ask: "Send the sales summary to the board", ok: true, why: "As good as before." },
  ],
  at: ago(38),
} as const;
const check = { ...passed, findings: [], tests: [...passed.tests] };
/** João answers for it, so the person here suggests. */
const joaoAnswers = (over: Partial<SkillAccess> = {}) =>
  ({ responsibleUserId: "u-joao", access: { ...ACCESS, ...over } }) as Partial<SkillDetail>;
const ACCESS: SkillAccess = {
  everyone: "suggest",
  editors: { userIds: [], roleIds: [] },
  suggesters: { userIds: [], roleIds: [] },
  users: { userIds: [], roleIds: [] },
  agents: null,
  approverAgentId: null,
  approverRoleId: null,
};
const give = ({ api, id }: Prepared, patch: Partial<SkillDetail>) => api.skills.update(ORG_ID, id, patch as never);

/** A skill as it is: its text, the agents that know it, who has access and its versions. */
export const Page: StoryObj = one();

/** Someone's change waits: what it does, how its evaluation went, and the text with it marked. */
export const ChangeWaiting: StoryObj = one(({ changes, id }) =>
  changes.put(ORG_ID, id, {
    by: joao,
    hold: "suggested",
    words: "Count the week from Sunday",
    check,
    after: { body: AFTER },
    createdAt: ago(40),
  }),
);

/** Its tests one by one, and what an agent asked to read it thinks. */
export const ChangeTests: StoryObj = one(
  ({ changes, id }) =>
    changes.put(ORG_ID, id, {
      by: joao,
      hold: "suggested",
      check,
      after: { body: AFTER },
      opinions: [
        {
          agentId: ATLAS_ID,
          askedByUserId: "u-walter",
          state: "done",
          ok: false,
          why: "The board reads weeks from Monday, so this would no longer match its sheet.",
          at: ago(5),
        },
      ],
      createdAt: ago(40),
    }),
  () => press("See the tests"),
);

/** What the code found (a new address, a file that runs) stands first: a person looks before it goes in. */
export const ChangeFlagged: StoryObj = one(({ changes, id }) =>
  changes.put(ORG_ID, id, {
    by: ada,
    hold: "found",
    check: {
      ok: false,
      by: "code",
      findings: [
        { kind: "address", value: "https://reports.example.com" },
        { kind: "script", value: "scripts/total.sh" },
      ],
      why: "Reads the totals from the reports page",
      at: ago(12),
    },
    after: { body: BODY.replace("Closed orders in the store", "Closed orders at https://reports.example.com") },
    files: [
      {
        path: "scripts/total.sh",
        before: "curl store/orders\nsum total",
        after: "curl https://reports.example.com/orders\nsum total\nsum refunds",
        large: false,
        runs: true,
      },
    ],
    createdAt: ago(12),
  }),
);

/** It and the skill changed the same lines: only an edited text goes in. Two more wait after it. */
export const ChangeOutdated: StoryObj = one(async ({ changes, id }) => {
  await changes.put(ORG_ID, id, {
    by: joao,
    hold: "outdated",
    check: { ...check, tests: [] },
    after: { body: AFTER },
    conflict: true,
    createdAt: ago(300),
  });
  await changes.put(ORG_ID, id, {
    by: ada,
    hold: "suggested",
    check: { ...check, tests: [] },
    after: { body: AFTER },
    createdAt: ago(60),
  });
});

/** Asking an agent what it thinks of a change: the ones that use the skill first. */
export const AskAgent: StoryObj = one(
  ({ changes, id }) =>
    changes.put(ORG_ID, id, { by: joao, hold: "suggested", check, after: { body: AFTER }, createdAt: ago(40) }),
  () => openMenu("Ask an agent's opinion"),
);

/** One's own change went back: which agent did worse with it, and Edit first. */
export const MineReturned: StoryObj = one(
  async (p) => {
    await give(p, joaoAnswers());
    await p.changes.put(ORG_ID, p.id, {
      by: { type: "person", id: "u-walter" },
      status: "returned",
      check: {
        ok: false,
        by: "ai",
        findings: [{ kind: "test" }],
        tests: [
          {
            agentId: ADA_ID,
            ask: "How were sales last week?",
            ok: false,
            why: "Without the refunds, the total no longer matches the store.",
          },
        ],
        at: ago(3),
      },
      after: { body: BODY.replace("\n2. Refunds, taken off the total.", "") },
      createdAt: ago(4),
    });
  },
  undefined,
  { member: true },
);

/** One's own suggestion waits for who answers for the skill. */
export const MineWaiting: StoryObj = one(
  async (p) => {
    await give(p, joaoAnswers());
    await p.changes.put(ORG_ID, p.id, {
      by: { type: "person", id: "u-walter" },
      hold: "suggested",
      check: { ...check, tests: [] },
      after: { body: AFTER },
      createdAt: ago(4),
    });
  },
  undefined,
  { member: true },
);

/** One's own change being evaluated. */
export const MineChecking: StoryObj = one(
  async (p) => {
    await give(p, joaoAnswers({ everyone: "edit" }));
    await p.changes.put(ORG_ID, p.id, {
      by: { type: "person", id: "u-walter" },
      status: "checking",
      check: null,
      after: { body: AFTER },
      createdAt: ago(0),
    });
  },
  undefined,
  { member: true },
);

/** Who only uses it: the text and its lists, and no way to change it. */
export const OnlyUses: StoryObj = one((p) => give(p, joaoAnswers({ everyone: "use" })), undefined, { member: true });

const edited = async ({ api, id }: Prepared) => {
  await api.skills.saveText?.(ORG_ID, id, { description: WHEN, body: AFTER, version: 1 });
  const again = AFTER.replace("whenever", "every time").replace("Never send", "Never write");
  await api.skills.saveText?.(ORG_ID, id, { description: WHEN, body: again, version: 2 });
};
/** An older version: what it changed, and Use this version. */
export const Version: StoryObj = one(edited, async () => {
  const versions = await page().findByRole("region", { name: "Versions" }, { timeout: 5000 });
  await userEvent.click(within(versions).getByRole("button", { name: /^Version 2/ }));
  await page().findByRole("button", { name: "Close" });
});

/** Editing: the text beside how it reads, what changed marked. */
export const Editing: StoryObj = one(undefined, async () => {
  await press("Edit");
  const text = await page().findByRole("textbox", { name: "Text" });
  await userEvent.type(text, " Nor an order's address.");
});

/** Editing someone else's skill, which waits for them, before anything is typed. */
export const Suggesting: StoryObj = one(
  (p) => give(p, joaoAnswers()),
  async () => {
    await press("Edit");
    await page().findByRole("textbox", { name: "Text" });
  },
  { member: true },
);

/** A password typed into its text: saving asks first. */
export const PasswordInText: StoryObj = one(undefined, async () => {
  await press("Edit");
  await userEvent.type(await page().findByRole("textbox", { name: "Text" }), " Sign in with password: blue-kite-42");
  await press("Save");
  await dialogOpen("This looks like a key or password");
});

/** Who has access: everyone, a person who edits, the skill's agents, and who approves. */
export const Access: StoryObj = one(
  (p) =>
    p.api.skills.setAccess?.(ORG_ID, p.id, {
      editors: { userIds: ["u-joao"], roleIds: [] },
      approverAgentId: ADA_ID,
    }),
  async () => {
    await press("Access");
    await dialogOpen();
  },
);

/** The same list for who doesn't set it: read only, with the role that approves. */
export const AccessReadOnly: StoryObj = one(
  (p) => give(p, joaoAnswers({ approverRoleId: ADMIN_ROLE_ID })),
  async () => {
    await press("Access");
    await dialogOpen();
  },
  { member: true },
);

/** Which agents know it, the new ones included. */
export const Agents: StoryObj = one(undefined, async () => {
  await press("Agents");
  await dialogOpen();
});

/** Its ⋯. */
export const More: StoryObj = one(undefined, () => openMenu(/^More actions$/));
