import type { ApiClient } from "@agenteschat/client";
import { wikiSlug } from "@agenteschat/client/lib/wiki";
import type { WikiView } from "@agenteschat/client/lib/wiki-scene";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ADA_ID, ATLAS_ID, type FakeState, ORG_ID } from "../../test/fake-api";
import { dialogOpen, openMenu, press } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Wiki",
  parameters: {
    covers: {
      route: "/org/$orgId/wiki",
      files: [
        "pages/WikiPage.tsx",
        "components/wiki/WikiReader.tsx",
        "components/wiki/WikiImport.tsx",
        "components/WikiGraph.tsx",
        "components/wiki/WikiScene.tsx",
        "components/WikiEditor.tsx",
        "components/wiki/WikiAsk.tsx",
        "components/wiki/WikiActions.tsx",
        "components/wiki/WikiBulk.tsx",
        "components/wiki/WikiFolders.tsx",
        "components/wiki/WikiPlaces.tsx",
        "components/wiki/WikiTree.tsx",
        "components/wiki/WikiProps.tsx",
        "components/wiki/WikiReplace.tsx",
        "components/wiki/WikiRichEditor.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const wiki = `/org/${ORG_ID}/wiki`;
const page = () => within(document.body);

/** The wiki's home: its folders, what was edited lately and what the agents read most. */
export const Home: StoryObj = screen(wiki, {});

/** No pages yet: the suggested structure. */
export const Empty: StoryObj = screen(wiki, {
  prepare: (api) => {
    api.wiki.tree = async () => [];
  },
});

/** Every page in one list, each with its folder. */
export const AllPages: StoryObj = screen(`${wiki}?view=all`, {});

/** A folder's own page: the folder in it and its pages. The one made by hand has none yet. */
const inProcesses = (state: FakeState) => {
  state.wikiFolders = [{ folder: "Processes/On call", made: true, access: null }];
  return state;
};
export const Folder: StoryObj = screen(`${wiki}?folder=Processes`, { state: inProcesses });
export const EmptyFolder: StoryObj = screen(`${wiki}?folder=Processes%2FOn%20call`, { state: inProcesses });

/** A link to a folder renamed since. */
export const FolderGone: StoryObj = screen(`${wiki}?folder=Old%20processes`, {});

/** What can be done with a folder. */
const folderMenu = async (choice?: string) => {
  await openMenu("More actions: Processes");
  if (choice) await press(choice, "menuitem");
};
export const FolderMenu: StoryObj = screen(`${wiki}?folder=Processes`, { play: () => folderMenu() });

export const NewFolder: StoryObj = screen(`${wiki}?folder=Processes`, {
  play: async () => {
    await folderMenu("New folder here");
    await dialogOpen("New folder");
  },
});

/** Rename or move, with the folders one can move it into: never itself. */
export const MoveFolder: StoryObj = screen(`${wiki}?folder=Processes`, {
  play: async () => {
    await folderMenu("Rename or move");
    const dialog = await dialogOpen("Rename or move Processes");
    await userEvent.click(within(dialog).getByRole("combobox"));
    await page().findByRole("listbox", {}, { timeout: 5000 });
  },
});

export const DeleteFolder: StoryObj = screen(`${wiki}?folder=Processes`, {
  play: async () => {
    await folderMenu("Move to trash");
    await dialogOpen();
  },
});

/** Pages picked in a list: the bar that moves or deletes them together. */
const picked = async () => {
  for (const title of ["Deploy", "Onboarding"])
    await userEvent.click(await page().findByRole("checkbox", { name: `Select ${title}` }, { timeout: 5000 }));
  return within(await page().findByRole("toolbar", { name: "Selection" }, { timeout: 5000 }));
};
export const Selected: StoryObj = screen(`${wiki}?folder=Processes`, { play: async () => void (await picked()) });
export const MoveSelected: StoryObj = screen(`${wiki}?folder=Processes`, {
  play: async () => {
    await userEvent.click((await picked()).getByRole("button", { name: "Move" }));
    await dialogOpen("Move 2 pages");
  },
});

/** A page, with its outline and the pages that mention it. */
export const Article: StoryObj = {
  ...screen(`${wiki}/overview`, {}),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/wiki/$slug" } },
};

function diagram(lines: string[], scrolls = false): StoryObj {
  return screen(`${wiki}/overview`, {
    prepare: async (api) => {
      const article = await api.wiki.get(ORG_ID, "overview");
      await api.wiki.update(ORG_ID, "overview", {
        baseVersion: article.version,
        body: ["```mermaid", ...lines, "```"].join("\n"),
      });
    },
    play: async () => {
      const image = await page().findByRole("img", { name: "Diagram" }, { timeout: 10000 });
      await expect(image).toBeVisible();
      if (scrolls && image instanceof HTMLImageElement) {
        await image.decode();
        const card = image.parentElement;
        if (!card) throw new Error("Missing preview card");
        await expect(card.scrollWidth).toBeGreaterThan(card.clientWidth);
        await expect(card.scrollHeight).toBeGreaterThan(card.clientHeight);
        await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
      }
    },
  });
}

export const DiagramPreview = diagram([
  "flowchart TB",
  "  Draft --> Review --> Revisions --> Approval --> Publish --> Notify",
  "  Review --> Verify[Verify documentation and screenshots] --> Approval",
  "  Publish --> Archive[Archive the previous release]",
]);

/** The card scrolls in both directions without widening the article. */
const reviews = ["Desktop", "Mobile", "Accessibility", "Security", "Performance", "Documentation"];
export const LargeDiagram = diagram(
  [
    "flowchart LR",
    ...reviews.flatMap((area) => [
      `  ${area}[${area} review] --> ${area}Check[Check the release candidate]`,
      `  ${area}Check --> ${area}Fix[Resolve outstanding findings] --> ${area}Test[Repeat the affected checks]`,
      `  ${area}Test --> ${area}Sign[Record the review outcome] --> Publish[Publish release notes]`,
    ]),
  ],
  true,
);

/** A page opened for editing. */
export const Editing: StoryObj = screen(`${wiki}/overview`, {
  play: async () => {
    await press(/^Edit/);
    await page().findAllByRole("textbox", { name: "Title" }, { timeout: 5000 });
  },
});

/** On a narrow screen the page list and its search sit in a drawer, opened by a button shown only there. */
const openPagesDrawer = async () => {
  if (!window.matchMedia("(max-width: 900px)").matches) return;
  const [button] = await page().findAllByRole("button", { name: "Pages" }, { timeout: 5000 });
  await userEvent.click(button as HTMLElement);
  await waitFor(() => expect(document.querySelector(".wiki-tree")).toHaveAttribute("data-open"), { timeout: 5000 });
};

/** A page open for editing, then `after`. */
const editing = (after: () => Promise<void>) =>
  screen(`${wiki}/overview`, {
    play: async () => {
      await press(/^Edit/);
      await page().findAllByRole("textbox", { name: "Title" }, { timeout: 5000 });
      await after();
    },
  });

/** The editor's block menu: paragraph, headings, lists, task, callout, code. */
export const BlockMenu: StoryObj = editing(async () => {
  const [block] = await waitFor(
    () => {
      const found = [...document.querySelectorAll<HTMLElement>(".wiki-bar__block")];
      expect(found.length).toBeGreaterThan(0);
      return found;
    },
    { timeout: 5000 },
  );
  await userEvent.click(block as HTMLElement);
  await page().findByRole("menu", {}, { timeout: 5000 });
});

/** Ask an agent to change the page. */
export const AskAgent: StoryObj = editing(async () => {
  await press("Ask an agent");
  await dialogOpen("Ask an agent");
});

/** The page's folder, picked from a search. */
export const FolderPicker: StoryObj = editing(async () => {
  await press(/No folder/);
  await dialogOpen("Folder (optional)");
});

/** A link to a page nobody wrote yet. */
export const MissingPage: StoryObj = screen(`${wiki}/not-written-yet`, {});

/** The map drawn as `view`, as the person last chose it. */
const viewing = (view: WikiView) => (state: FakeState) => {
  for (const org of state.me?.organizations ?? []) org.chatPrefs = { ...org.chatPrefs, wikiView: view };
  return state;
};

/** The graph of linked pages. */
export const Graph: StoryObj = screen(`${wiki}?view=graph`, {
  state: viewing("graph"),
  play: async () => {
    await page().findByRole("img", { name: /Graph with/ }, { timeout: 5000 });
  },
});

const TOPICS = [
  "Product overview",
  "Pricing and plans",
  "Onboarding checklist",
  "Release process",
  "Incident response",
  "On-call rotation",
  "Support playbook",
  "Refund requests",
  "Brand voice",
  "Design tokens",
  "Hiring loop",
  "Interview questions",
  "Quarterly goals",
  "Board update template",
  "Security review",
  "Data retention",
  "Vendor list",
  "Travel policy",
  "Expense reports",
  "Payroll calendar",
  "Customer interviews",
  "Roadmap",
  "Launch checklist",
  "Press kit",
  "Partner program",
  "API style guide",
  "Database migrations",
  "Feature flags",
  "Testing strategy",
  "Code review rules",
  "Glossary",
  "Meeting notes template",
  "Team rituals",
  "Office hours",
  "Holiday calendar",
  "Equipment requests",
  "How every squad runs quarterly planning across time zones",
  "Accessibility checklist",
  "Analytics events",
  "Weekly metrics",
];
const FOLDERS = ["Company", "Engineering", "Finance", "Marketing", "Product", "Support"];

/** 40 pages in six folders, a few linked groups, many pages with no link, long titles; Ada edited one, Atlas read two. */
const manyPages = (api: ApiClient) => {
  const at = (minutes: number) => new Date(Date.parse("2026-12-15T12:00:00.000Z") - minutes * 60_000).toISOString();
  const nodes = TOPICS.map((title, i) => ({
    slug: wikiSlug(title),
    title,
    folder: FOLDERS[i % FOLDERS.length] ?? "",
    tags: [],
    updatedAt: at(60 + i * 30),
    editorAgentId: i === 3 ? ADA_ID : null,
  }));
  const link = (a: number, b: number) => ({ from: nodes[a]?.slug ?? "", to: nodes[b]?.slug ?? "" });
  api.wiki.graph = async () => ({
    nodes,
    reads: [
      { agentId: ATLAS_ID, slug: nodes[0]?.slug ?? "", at: at(2) },
      { agentId: ATLAS_ID, slug: nodes[12]?.slug ?? "", at: at(40) },
    ],
    edges: [
      ...[1, 2, 3, 21, 22, 30].map((i) => link(0, i)),
      link(1, 7),
      link(3, 4),
      link(4, 5),
      link(5, 6),
      link(10, 11),
      link(14, 15),
      link(26, 27),
      link(27, 28),
      link(28, 29),
      link(36, 12),
    ],
  });
};

/** A workspace's graph of 40 pages: a few linked groups, many pages with no link, long titles. */
export const GraphMany: StoryObj = screen(`${wiki}?view=graph`, {
  state: viewing("graph"),
  prepare: manyPages,
  play: async () => {
    await page().findByRole("img", { name: "Graph with 40 pages" }, { timeout: 5000 });
  },
});

/** The same wiki in each of the map's other views: folders in their colours, the agents at the pages they used. */
const mapView = (view: Exclude<WikiView, "graph">, name: string): StoryObj =>
  screen(`${wiki}?view=graph`, {
    state: viewing(view),
    prepare: manyPages,
    play: async () => {
      await page().findByRole("img", { name: `${name} with 40 pages` }, { timeout: 5000 });
    },
  });
/** The default view: the wiki as a brain. */
export const MapBrain = mapView("brain", "Brain");
export const MapTown = mapView("town", "Town");
export const MapLines = mapView("lines", "Lines");
export const MapShelves = mapView("shelves", "Shelves");

/** A page picked from the live feed: its panel, with the pages it links to and the way to open it. */
export const MapPagePanel: StoryObj = screen(`${wiki}?view=graph`, {
  state: viewing("town"),
  prepare: manyPages,
  play: async () => {
    await page().findByRole("img", { name: "Town with 40 pages" }, { timeout: 5000 });
    // A `<summary>`, which has no button role.
    await userEvent.click(await page().findByText("Live", {}, { timeout: 5000 }));
    await press(/Atlas read Product overview/);
    await page().findByRole("button", { name: "Open page" }, { timeout: 5000 });
  },
});

/** The scenes that are not in sight, in the map's ⋯. */
export const MapMoreScenes: StoryObj = screen(`${wiki}?view=graph`, {
  state: viewing("brain"),
  prepare: manyPages,
  play: async () => {
    await page().findByRole("img", { name: "Brain with 40 pages" }, { timeout: 5000 });
    await openMenu("Map view");
  },
});

/** A wiki of one page: its dot in the middle, its name under it. */
export const GraphOne: StoryObj = screen(`${wiki}?view=graph`, {
  state: viewing("graph"),
  prepare: (api) => {
    api.wiki.graph = async () => ({
      nodes: [{ slug: "product-overview", title: "Product overview", folder: "", tags: [] }],
      edges: [],
    });
  },
  play: async () => {
    await page().findByRole("img", { name: "Graph with 1 page" }, { timeout: 5000 });
  },
});

/** The list searched: folders and pages, each page with where it is; then a word that finds none. */
const searching = (words: string, found: string) =>
  screen(wiki, {
    play: async () => {
      await openPagesDrawer();
      const search = await page().findByRole("searchbox", { name: "Search pages" }, { timeout: 5000 });
      await userEvent.type(search, words);
      await expect(await page().findByText(found, {}, { timeout: 5000 })).toBeVisible();
    },
  });
export const Search: StoryObj = searching("pro", "3 results");
export const NoMatch: StoryObj = searching("zzzz-nothing", "0 results");

/** The list's own ⋯: a new folder, import, who uses the wiki. */
export const WikiMenu: StoryObj = screen(wiki, {
  play: async () => {
    await openPagesDrawer();
    await openMenu("More actions: Wiki");
  },
});

/** New page: the editor, its title still to write. */
export const NewPage: StoryObj = screen(wiki, {
  play: async () => {
    await press(/^New page/);
    await page().findAllByRole("textbox", { name: "Title" }, { timeout: 5000 });
  },
});

/** New page asked by a link to a page that does not exist (`?new=`): the editor with its title filled in. */
export const NewPageFromLink: StoryObj = screen(`${wiki}?new=Release%20checklist`, {
  play: async () => {
    await page().findByDisplayValue("Release checklist", {}, { timeout: 5000 });
  },
});

/** The trash, with a page deleted earlier. */
export const Trash: StoryObj = screen(`${wiki}?view=trash`, {
  prepare: async (api) => {
    const old = await api.wiki.create(ORG_ID, {
      title: "Old onboarding",
      folder: "",
      tags: [],
      body: "# Old onboarding\n\nReplaced by [[Onboarding]].",
    });
    await api.wiki.remove(ORG_ID, old.slug);
  },
  play: async () => {
    await expect(await page().findByRole("heading", { name: "Trash" }, { timeout: 5000 })).toBeVisible();
  },
});

/** Every page selected, and Move to trash asks to confirm. */
export const DeleteSelected: StoryObj = screen(`${wiki}?view=all`, {
  play: async () => {
    await userEvent.click(await page().findByRole("checkbox", { name: "Select Deploy" }, { timeout: 5000 }));
    const bar = within(await page().findByRole("toolbar", { name: "Selection" }, { timeout: 5000 }));
    await userEvent.click(await bar.findByRole("checkbox", { name: "Select all" }));
    await userEvent.click(await bar.findByRole("button", { name: "Move to trash" }));
    await dialogOpen();
  },
});

/** Import: Obsidian vaults and GitHub notes. */
export const Import: StoryObj = screen(wiki, {
  play: async () => {
    await openPagesDrawer();
    await openMenu("More actions: Wiki");
    await press(/Import/, "menuitem");
    await dialogOpen();
  },
});

/** Two minutes that disagree: a part of this one, and then all of it, gave way to another page. */
const minutes = async (api: ApiClient) => {
  await api.wiki.create(ORG_ID, {
    title: "Minutes of November 28",
    folder: "Processes",
    body: "> [!replaced]\n> [[Deploy]] · 2026-10-12 · Ana Lima\n\n## Delivery time\n\n> [!replaced] Delivery time\n> [[Onboarding]] · 2026-10-13 · Ana Lima\n\nWe deliver in five working days.\n\n## Who answers customers\n\nSupport answers first.",
  });
};
export const Replaced: StoryObj = {
  ...screen(`${wiki}/${wikiSlug("Minutes of November 28")}`, { prepare: minutes }),
  tags: ["narrow", "long-text"],
};
export const ReplacePage: StoryObj = screen(`${wiki}/${wikiSlug("Minutes of November 28")}`, {
  prepare: minutes,
  play: async () => {
    await openMenu("More actions");
    await press("Replace with another page", "menuitem");
    const dialog = await dialogOpen("Replace Minutes of November 28");
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Page that replaces it" }));
    await userEvent.click(await page().findByRole("option", { name: /^Deploy/ }, { timeout: 5000 }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "What it replaces" }));
    await page().findByRole("option", { name: "Delivery time" }, { timeout: 5000 });
  },
});

const LONG_TITLE =
  "How every squad runs the quarterly planning, retrospectives and incident reviews across all time zones";

/** A page whose title does not fit. */
export const LongTitle: StoryObj = {
  ...screen(`${wiki}/${wikiSlug(LONG_TITLE)}`, {
    prepare: async (api) => {
      await api.wiki.create(ORG_ID, {
        title: LONG_TITLE,
        folder: "",
        tags: ["planning", "process", "a-very-long-tag-name-that-does-not-break"],
        body: "# Planning\n\nA paragraph with an unbreakable string: https://example.com/a/very/long/path/that/keeps/going/and/going/without/any/space/to/wrap/on.",
      });
    },
  }),
  tags: ["long-text"],
};
