import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ADA_ID, fakeSkillChangesOf, NOW, ORG_ID } from "../../test/fake-api";
import { dialogOpen, openMenu, press } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Skills",
  parameters: {
    covers: {
      route: "/org/$orgId/skills/",
      files: [
        "components/skills/SkillsPage.tsx",
        "components/skills/SkillAgentsDialog.tsx",
        "components/skills/TeachSkillDialog.tsx",
        "components/Skills.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const skills = `/org/${ORG_ID}/skills`;
const page = () => within(document.body);

/** What the team knows: each skill, where it came from and how many agents use it. */
export const List: StoryObj = screen(skills, {});

/** The skills couldn't be read: what happened and Try again, never an empty library. */
export const ListFailed: StoryObj = screen(skills, {
  prepare: (api) => {
    api.skills.list = async () => {
      throw new Error("offline");
    };
  },
});

/** No skill yet. */
export const Empty: StoryObj = screen(skills, {
  prepare: (api) => {
    api.skills.list = async () => [];
  },
});

/** What one agent knows and what it could learn. */
export const ForAgent: StoryObj = screen(`${skills}?for=${ADA_ID}`, {});

/** A search that finds nothing. */
export const NoResults: StoryObj = screen(skills, {
  play: async () => {
    const [search] = await page().findAllByRole("searchbox", { name: "Search skills" }, { timeout: 5000 });
    await userEvent.type(search as HTMLElement, "zzzz-nothing");
    await page().findByText(/Nothing found for/, {}, { timeout: 5000 });
  },
});

/** Teach something new: from a GitHub link, a .zip or written here. */
export const Teach: StoryObj = screen(`${skills}?teach=1`, {
  play: async () => {
    await dialogOpen();
  },
});

/** Install a skill someone already wrote, from its GitHub link. */
export const Install: StoryObj = screen(skills, {
  play: async () => {
    await openMenu(/^More actions$/);
    await press("Bring from a GitHub link", "menuitem");
    await dialogOpen();
  },
});

/** Changes that wait for the person, over the list: whose, what they do, and Review. */
export const Waiting: StoryObj = screen(skills, {
  prepare: async (api) => {
    const [review, weekly] = await api.skills.list(ORG_ID);
    const changes = fakeSkillChangesOf.get(api);
    if (!review || !weekly || !changes) throw new Error("no skills");
    await changes.put(ORG_ID, review.id, {
      by: { type: "person", id: "u-joao" },
      hold: "suggested",
      check: { ok: true, by: "ai", findings: [], why: "Asks for the tests before the diff", at: NOW.toISOString() },
      createdAt: new Date(NOW.getTime() - 3 * 3_600_000).toISOString(),
    });
    for (const minutes of [50, 20])
      await changes.put(ORG_ID, weekly.id, {
        by: { type: "agent", id: ADA_ID },
        hold: "found",
        check: {
          ok: false,
          by: "code",
          findings: [{ kind: "address", value: "https://reports.example.com" }],
          at: NOW.toISOString(),
        },
        createdAt: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
      });
  },
});

/** A skill's ⋯ in the list: its agents, its access and Edit. */
export const RowMenu: StoryObj = screen(skills, {
  play: async () => {
    await openMenu(/PR review$/);
  },
});

/** "Agents" from a skill's ⋯: who has it, over the list. */
export const RowAgents: StoryObj = screen(skills, {
  play: async () => {
    await openMenu(/PR review$/);
    await press("Agents", "menuitem");
    await dialogOpen();
  },
});

/** An update waiting from a skill's link: what each side changed, marked in the text. */
export const LinkUpdate: StoryObj = screen(skills, {
  prepare: async (api) => {
    const [review] = await api.skills.list(ORG_ID);
    if (review) await api.skills.updateFromSource?.(ORG_ID, review.id);
  },
  play: async () => {
    const [first] = await page().findAllByRole("link", { name: /PR review/ }, { timeout: 5000 });
    await userEvent.click(first as HTMLElement);
    await page().findByRole("radiogroup", {}, { timeout: 5000 });
  },
});
