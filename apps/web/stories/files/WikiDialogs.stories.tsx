import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ADA_ID, ORG_ID } from "../../test/fake-api";
import { dialogOpen, openMenu, press } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Wiki dialogs",
  parameters: {
    covers: {
      route: "/org/$orgId/wiki/$slug",
      files: ["components/WikiLinks.tsx", "components/WhoSees.tsx", "components/wiki/WikiAccess.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const wiki = `/org/${ORG_ID}/wiki`;
const page = () => within(document.body);

/** A link to another page, focused: that page's first lines. */
export const LinkPreview: StoryObj = screen(`${wiki}/overview`, {
  play: async () => {
    const links = await page().findAllByRole("link", { name: "Onboarding" }, { timeout: 5000 });
    const link = links.find((a) => a.classList.contains("wiki-link")) ?? (links[0] as HTMLElement);
    // Reached by the keys, as a person tabbing to it: a hover card closes once the pointer leaves for the picture.
    await userEvent.keyboard("{Tab>}");
    link.focus();
    await userEvent.keyboard("{/Tab}");
    await page().findByRole("dialog", { name: "Preview of Onboarding" }, { timeout: 5000 });
    await page().findByText(/The first week's steps/, {}, { timeout: 5000 });
  },
});

/** Who sees a new page: everyone, only me, or some people. */
export const WhoSeesNewPage: StoryObj = screen(`${wiki}?new=Release%20checklist`, {
  play: async () => {
    await page().findByDisplayValue("Release checklist", {}, { timeout: 5000 });
    const [who] = await page().findAllByRole("button", { name: /^Who sees it/ }, { timeout: 5000 });
    await userEvent.click(who as HTMLElement);
    await dialogOpen();
  },
});

/** Only João, who edits, and Ada, who reads. */
const limited: Prepare = async (api) => {
  await api.wiki.setFolderAudience(ORG_ID, "Processes", {
    audience: { roleIds: [], userIds: ["u-joao"] },
    agentIds: [ADA_ID],
    editors: null,
    agentEditorIds: [],
  });
};
type Prepare = NonNullable<NonNullable<Parameters<typeof screen>[1]>["prepare"]>;

/** Opens the access of what is on the page, and chooses one of its own. */
const access = async (own?: string) => {
  await press(/^Access:/);
  await dialogOpen();
  if (own) await press(own, "radio");
};
const choose = async (who: string, level: string) => {
  const track = await page().findByRole("radiogroup", { name: `What ${who} can do` }, { timeout: 5000 });
  await userEvent.click(within(track).getByRole("radio", { name: level }));
};

/** A page like its folder's: who has access, in words, and the way to the folder. */
export const PageAccess: StoryObj = screen(`${wiki}/deploy`, { prepare: limited, play: () => access() });

/** A page's own access, in a limited folder: what the folder doesn't let is off. */
export const PageOwnAccess: StoryObj = screen(`${wiki}/deploy`, {
  prepare: limited,
  play: () => access("Set on this page"),
});

/** Everyone edits it: nobody to add. */
export const PageOpenAccess: StoryObj = screen(`${wiki}/glossary`, { play: () => access() });

/** Who may be given access: roles, people and agents. */
export const PageAccessAdding: StoryObj = screen(`${wiki}/glossary`, {
  play: async () => {
    await access("Set on this page");
    await choose("Everyone", "No access");
    await userEvent.click(await page().findByRole("combobox", { name: /^Give access/ }, { timeout: 5000 }));
    await page().findByRole("option", { name: /^Admin/ }, { timeout: 5000 });
  },
});

/** Someone who only reads the wiki: who has access, and nothing to change. */
export const PageAccessReader: StoryObj = screen(`${wiki}/deploy`, {
  state: (state) => {
    for (const org of state.me?.organizations ?? []) Object.assign(org, { role: "member", permissions: [] });
    return state;
  },
  prepare: limited,
  play: () => access(),
});

/** A folder's access with all agents lowered to View: the agent that wrote most of its pages stays with Edit. */
export const FolderAccess: StoryObj = screen(`${wiki}?folder=Processes`, {
  prepare: (api) => {
    api.wiki.folderAudience = async () => ({ own: null, above: null, writerAgentId: ADA_ID });
  },
  play: async () => {
    await access("Set on this folder");
    await choose("All agents", "View");
    await page().findByText("Wrote most of these pages", {}, { timeout: 5000 });
  },
});

/** The access of the two pages of Processes, picked in its list. */
const bothPages = async () => {
  for (const box of await page().findAllByRole("checkbox", { name: /^Select / }, { timeout: 5000 }))
    await userEvent.click(box);
  await press("Access");
  await dialogOpen("Access to 2 pages");
};

/** One access for the pages picked. */
export const PagesAccess: StoryObj = screen(`${wiki}?folder=Processes`, { play: bothPages });

/** One of the two is limited, the other everyone's. */
const apart: Prepare = async (api) => {
  await api.wiki.audience(ORG_ID, "deploy", {
    audience: { roleIds: [], userIds: ["u-joao"] },
    agentIds: [ADA_ID],
    editors: null,
    agentEditorIds: [],
  });
};

/** Pages picked whose accesses differ: nothing chosen, and nothing to save until one is. */
export const PagesAccessApart: StoryObj = screen(`${wiki}?folder=Processes`, { prepare: apart, play: bothPages });

/** The same pages, one access for all of them being chosen. */
export const PagesAccessChosen: StoryObj = screen(`${wiki}?folder=Processes`, {
  prepare: apart,
  play: async () => {
    await bothPages();
    await press(/^The same for all/, "radio");
  },
});

/** A page moved into a limited folder: who opens it there. */
export const MoveAccess: StoryObj = screen(`${wiki}/glossary`, {
  prepare: limited,
  play: async () => {
    await openMenu("More actions");
    await press("Rename or move", "menuitem");
    await dialogOpen("Rename or move Glossary");
    await userEvent.click(await page().findByRole("combobox", { name: "Inside" }, { timeout: 5000 }));
    await userEvent.click(await page().findByRole("option", { name: "Processes" }, { timeout: 5000 }));
    await page().findByText(/^Access changes too/, {}, { timeout: 5000 });
  },
});
