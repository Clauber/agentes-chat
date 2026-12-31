import type {
  WikiFolderState,
  WikiGitConflictDetail,
  WikiGitFolder,
  WikiGitPreview,
  WikiGitRun,
  WikiGitSync,
} from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor, within } from "storybook/test";
import { ADA_ID, ATLAS_ID, NOW, ORG_ID } from "../../test/fake-api";
import { storyI18n } from "../app";
import { onPage } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Wiki Git sync",
  parameters: {
    covers: {
      route: "/org/$orgId/wiki",
      files: [
        "pages/WikiPage.tsx",
        "components/wiki/WikiGitSync.tsx",
        "components/wiki/WikiGitPage.tsx",
        "components/wiki/WikiGitCompare.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const conflict: WikiGitConflictDetail = {
  id: "ab5722b3-d5b3-4a46-89ca-2730dc8ce262",
  path: "processes/onboarding.md",
  title: "Onboarding",
  pageId: "23901805-0244-451a-b350-28638ceab3db",
  kind: "content",
  at: at(3),
  wikiBy: { type: "agent", id: ATLAS_ID, at: at(130) },
  gitBy: { name: "Rita Prado", at: at(70) },
  revision: "4".repeat(64),
  baseBody: null,
  wikiBody: `Request access in the team channel.

## First week

Meet the people you will work with and read the glossary.

- Set your computer up
- Open your first task
- Join the weekly call

## First deployment

Follow the release checklist. Deploy before 4 pm, never on a Friday.`,
  gitBody: `Request access in the team channel.

## First week

Meet the people you will work with and read the glossary.

- Set your computer up
- Open your first task
- Join the weekly call

## First deployment

Follow the release checklist. Deploy before noon, never on a Friday.
Ask someone to watch the graphs with you.`,
};
const active: WikiGitSync = {
  id: "f1320e55-d166-4d1e-ae01-7e0ea0bf0862",
  folder: "",
  limited: false,
  sharesLimited: false,
  connectionId: "conn-gh",
  host: "github",
  repoPath: "acme/handbook",
  url: "https://github.com/acme/handbook",
  branch: "main",
  directory: "docs/wiki",
  enabled: true,
  intervalMinutes: 15,
  lastSyncedAt: at(3),
  nextSyncAt: at(-12),
  lastCommit: "c20df235a01f34645",
  lastError: null,
  failingSince: null,
  running: false,
  pendingCount: 0,
  pending: [],
  conflicts: [],
};
/** Each area of the wiki in a repository of its own. */
const several: WikiGitSync[] = [
  active,
  {
    ...active,
    id: "0c9a4f7e-2a55-4d0b-8a53-0f8a5c1f6f10",
    folder: "Processes",
    repoPath: "acme/product-notes",
    url: "https://github.com/acme/product-notes",
    directory: "processes",
    conflicts: [conflict],
  },
  {
    ...active,
    id: "58d2c1f0-9f0e-4b9e-8f0b-6f4e1f2a7b31",
    folder: "Finance/Contracts",
    repoPath: "acme/engineering",
    url: "https://github.com/acme/engineering",
    directory: ".",
    limited: true,
  },
];

/** Folders made by hand, one of them for part of the team. */
const folders: WikiFolderState[] = [
  {
    folder: "Finance",
    made: true,
    access: {
      folder: "Finance",
      audience: { roleIds: [], userIds: [ADA_ID] },
      agentIds: [ATLAS_ID],
      editors: null,
      agentEditorIds: [],
    },
  },
  { folder: "Finance/Contracts", made: true, access: null },
  { folder: "Marketing", made: true, access: null },
];

/** What it did: agents, people here and one who is only in the repository, and a failure that lasted. */
const run = (id: string, minutes: number, did: Partial<WikiGitRun>): WikiGitRun => ({
  id,
  at: at(minutes),
  lastAt: at(minutes),
  times: 1,
  userId: null,
  pulled: 0,
  pushed: 0,
  moved: 0,
  conflicts: 0,
  commit: null,
  error: null,
  files: [],
  ...did,
});
const runs: WikiGitRun[] = [
  run("one", 3, {
    pushed: 2,
    pulled: 1,
    commit: "c20df235a01f34645",
    files: [
      { way: "out", path: "infra/fleet.md", slug: "fleet", title: "Fleet", by: { type: "agent", id: ATLAS_ID } },
      { way: "out", path: "infra/backups.md", slug: "backups", title: "Backups", by: { type: "agent", id: ATLAS_ID } },
      {
        way: "in",
        path: "guides/first-day.md",
        slug: "first-day",
        title: "First day",
        by: { type: "git", name: "Rita Prado" },
      },
    ],
  }),
  run("two", 64, {
    pushed: 1,
    commit: "9ab1d07e55c2a9e14",
    files: [
      { way: "out", path: "glossary.md", slug: "glossary", title: "Glossary", by: { type: "person", id: "u-walter" } },
    ],
  }),
  run("three", 230, { error: "wiki.git_sync_failed", times: 3, lastAt: at(200) }),
  run("four", 1500, {
    pulled: 4,
    files: ["filas", "cache", "local", "tests"].map((name) => ({
      way: "in" as const,
      path: `decisions/${name}.md`,
      slug: null,
      title: null,
      by: { type: "git" as const, name: "Rita Prado" },
    })),
  }),
];
const some = (count: number, paths: string[], folder = "") => ({
  count,
  some: paths.map((title) => ({
    title,
    path: folder ? `${folder}/${title.toLowerCase().replaceAll(" ", "-")}.md` : "",
  })),
});
const preview: WikiGitPreview = {
  sent: some(36, ["Fleet", "Backups", "Release queue", "Plans and prices", "Who does what"], "infra"),
  received: some(11, ["First day", "Local environment", "Database"], "guides"),
  differ: some(3, ["Support rules", "Backups and recovery", "API style guide"]),
  kept: some(2, ["Refunds", "Costs by customer"]),
  leaves: null,
  limited: false,
};

/** What acme/handbook has, its default branch first. */
const branches: Record<string, WikiGitFolder[]> = {
  main: [
    { path: ".", notes: 214 },
    { path: "docs", notes: 143 },
    { path: "docs/wiki", notes: 86 },
    { path: "docs/wiki/processes", notes: 31 },
    { path: "examples", notes: 2480 },
    { path: "src", notes: 0 },
  ],
  "docs/wiki-review": [{ path: ".", notes: 12 }],
  "release/2026-12": [{ path: ".", notes: 214 }],
};

type Step =
  | "app"
  | "repositories"
  | "repository"
  | "advanced"
  | "branches"
  | "newBranch"
  | "folders"
  | "newFolder"
  | "emptyRepository"
  | "noRepository"
  | "check"
  | "compare"
  | "menu"
  | "disconnect"
  | "switch"
  | "run"
  | "failed"
  | "merge"
  | "wikiFolder"
  | "limited"
  | "others";

/** The setup's own moments: the repository picked, then what each list says. */
async function setup(step: Step | undefined, t: ReturnType<typeof storyI18n>["t"], dialog: ReturnType<typeof within>) {
  const body = within(document.body);
  const wait = { timeout: 8000 };
  const repository = await dialog.findByRole("combobox", { name: t("wiki.gitSync.repository") }, wait);
  if (step === "app") await dialog.findByRole("button", { name: t("githubApp.connectAccount") }, wait);
  if (!step || step === "app") return;
  if (step === "wikiFolder" || step === "limited") {
    await userEvent.click(dialog.getByRole("combobox", { name: t("wiki.gitSync.wikiFolder") }));
    const finance = await body.findByRole("option", { name: /^Finance(?! \/)/ }, wait);
    if (step === "wikiFolder") return;
    await userEvent.click(finance);
  }
  await userEvent.click(repository);
  const handbook = await body.findByRole("option", { name: "acme/handbook" }, wait);
  if (step === "repositories") return;
  await userEvent.click(handbook);
  if (step === "noRepository") {
    await dialog.findByText(t("wiki.gitSync.repositoryUnavailable"), undefined, wait);
    return;
  }
  // The branches are read before anything can be previewed.
  const see = await dialog.findByRole("button", { name: t("wiki.gitSync.seeChanges") }, wait);
  await waitFor(() => {
    if (see.hasAttribute("disabled")) throw new Error("the branches are still loading");
  }, wait);
  if (step === "emptyRepository" || step === "repository") return;
  if (step === "check" || step === "limited") {
    await userEvent.click(see);
    const [first] = await body.findAllByText(t("wiki.gitSync.planSent"), undefined, wait);
    if (first) await userEvent.click(first);
    return;
  }
  await userEvent.click(dialog.getByText(t("connectorUse.advanced")));
  const branch = await dialog.findByRole("combobox", { name: t("wiki.gitSync.branch") }, wait);
  if (step === "advanced") return;
  const folder = step === "folders" || step === "newFolder";
  await userEvent.click(folder ? dialog.getByRole("combobox", { name: t("wiki.gitSync.directory") }) : branch);
  if (step === "folders") await body.findByRole("option", { name: /docs\/wiki\/processes/ }, wait);
  if (step === "newBranch" || step === "newFolder") {
    const name = folder ? "docs/handbook" : "wiki";
    const search = t(folder ? "wiki.gitSync.searchFolder" : "wiki.gitSync.searchBranch");
    await userEvent.type(await body.findByRole("combobox", { name: search }, wait), name);
    const create = t(folder ? "wiki.gitSync.createFolder" : "wiki.gitSync.createBranch", {
      folder: name,
      branch: name,
    });
    const option = await body.findByRole("option", { name: new RegExp(create) }, wait);
    if (step === "newBranch") await userEvent.click(option);
  }
}

function flow(given: WikiGitSync | WikiGitSync[] | null, step?: Step): StoryObj {
  const syncs = given ? [given].flat() : [];
  // One of several is opened from the list, where the address names it.
  const sync = Array.isArray(given) ? undefined : syncs[0];
  return screen(`/org/${ORG_ID}/wiki${given ? "?view=git" : ""}`, {
    state: (state) => {
      state.gitSyncs = syncs;
      state.gitConflict = conflict;
      state.gitPreview =
        step === "limited" ? { ...preview, limited: true, leaves: { repoPath: "acme/handbook", count: 12 } } : preview;
      state.wikiFolders = folders;
      state.gitRuns = sync?.lastError
        ? [run("now", 41, { error: sync.lastError, times: 3, lastAt: at(11) }), ...runs.slice(1)]
        : runs;
      state.gitBranches = step === "noRepository" ? null : step === "emptyRepository" ? {} : branches;
      const github = state.connections.find((c) => c.connector === "github");
      if (step === "app" && github) github.authType = "github_app";
      state.githubRepos = {
        connected: true,
        truncated: false,
        accounts: [
          {
            host: "github",
            hostLabel: "GitHub",
            prefix: "acme",
            login: "acme",
            type: "Organization",
            repositories: ["handbook", "design-system", "engineering", "product-notes"].map((name) => ({
              name,
              owner: "acme",
              fullName: `acme/${name}`,
              private: true,
              updatedAt: at(60),
            })),
          },
        ],
        elsewhere: [],
      };
      return state;
    },
    play: async (context) => {
      const { t } = storyI18n(context);
      const body = within(document.body);
      const wait = { timeout: 8000 };
      const button = (key: string, values: Record<string, string> = {}) =>
        body.findByRole("button", { name: String(t(key as never, values as never)) }, wait);
      if (given && !sync && step !== "wikiFolder") {
        await body.findByRole("heading", { name: t("wiki.gitSync.connectedFolders") }, wait);
        return;
      }
      if (!sync) {
        if (given) await userEvent.click(await button("wiki.gitSync.connectFolder"));
        else {
          // The sync's row at the foot of the list, which a narrow screen keeps in a drawer.
          await body.findByRole("heading", { name: t("wiki.homeTitle", { org: "Acme" }) }, wait);
          if (window.matchMedia("(max-width: 900px)").matches)
            await userEvent.click(body.getByRole("button", { name: t("wiki.tree") }));
          await userEvent.click(await onPage(".wiki-tree__foot button"));
        }
        const dialog = await body.findByRole("dialog", { name: t("wiki.gitSync.title") }, wait);
        await setup(step, t, within(dialog));
        return;
      }
      await button("wiki.gitSync.syncNow");
      if (step === "run") {
        const [latest] = await body.findAllByText(t("wiki.gitSync.commit", { commit: "c20df23" }), undefined, wait);
        const line = latest?.closest("details")?.querySelector("summary");
        if (line) await userEvent.click(line);
      }
      if (step === "failed") await userEvent.click(body.getByRole("radio", { name: t("wiki.gitSync.showFailed") }));
      if (step === "menu" || step === "disconnect") {
        await userEvent.click(await button("wiki.gitSync.more"));
        const disconnect = await body.findByRole("menuitem", { name: t("wiki.gitSync.disconnect") }, wait);
        if (step === "disconnect") {
          await userEvent.click(disconnect);
          await button("wiki.gitSync.disconnect");
        }
      }
      if (step === "advanced" || step === "switch") await userEvent.click(body.getByText(t("connectorUse.advanced")));
      if (step === "switch") {
        const branch = await body.findByRole("combobox", { name: t("wiki.gitSync.branch") }, wait);
        await waitFor(() => {
          if (branch.hasAttribute("disabled")) throw new Error("the branches are still loading");
        }, wait);
        await userEvent.click(branch);
        await userEvent.click(await body.findByRole("option", { name: "docs/wiki-review" }, wait));
        await body.findByText(t("wiki.gitSync.planSent"), undefined, wait);
      }
      if (step === "compare" || step === "merge") {
        await userEvent.click(await button("wiki.gitSync.compareOne", { title: conflict.title }));
        const join = await button("wiki.gitSync.joinBoth");
        if (step === "merge") {
          await userEvent.click(join);
          await body.findByRole("textbox", { name: t("wiki.gitSync.finalVersion") }, wait);
        }
      }
    },
  });
}
export const Setup = flow(null);
export const Repositories = flow(null, "repositories");
/** All it asks for: the wiki's folder and the repository. The rest works as it is, folded. */
export const RepositoryPicked: StoryObj = { ...flow(null, "repository"), tags: ["narrow"] };
export const AdvancedSettings: StoryObj = { ...flow(null, "advanced"), tags: ["narrow", "long-text"] };
/** The branches the repository has, its default one first. */
export const Branches = flow(null, "branches");
/** A name the repository doesn't have: the form says where the branch starts. */
export const NewBranch: StoryObj = { ...flow(null, "newBranch"), tags: ["narrow", "long-text"] };
/** The folders of the branch, each with the files that would come in. One over the limit can't be picked. */
export const Folders = flow(null, "folders");
export const NewFolder = flow(null, "newFolder");
export const EmptyRepository = flow(null, "emptyRepository");
export const RepositoryUnavailable = flow(null, "noRepository");
/** GitHub through the app alone: why others are missing, and the way to an account that has them. */
export const ThroughTheApp = flow(null, "app");
/** What a first connection would do, before anything is written. */
export const BeforeConnecting: StoryObj = { ...flow(null, "check"), tags: ["narrow", "long-text"] };
/** The sync's own page: where the wiki goes and what already went. */
export const UpToDate: StoryObj = { ...flow(active), tags: ["narrow", "long-text"] };
/** The branch, the folder and how often, under the line that says them. */
export const ConnectedAdvanced: StoryObj = { ...flow(active, "advanced"), tags: ["narrow", "long-text"] };
/** One sync opened: its files, who changed each and its commit. */
export const OneRun = flow(active, "run");
export const Failures = flow(active, "failed");
export const Actions = flow(active, "menu");
/** Only when someone asks. */
export const Manual = flow({ ...active, enabled: false, nextSyncAt: null });
export const Pending = flow({
  ...active,
  pendingCount: 12,
  pending: [
    { id: "one", folder: "Processes", title: "Deploy" },
    { id: "two", folder: "", title: "Overview" },
  ],
});
export const FailedPush: StoryObj = {
  ...flow({ ...active, lastError: "wiki.git_push_failed", failingSince: at(41) }),
  tags: ["narrow", "long-text"],
};
/** The branch was deleted in the repository: the page says so and asks where the wiki goes now. */
export const BranchGone: StoryObj = {
  ...flow({
    ...active,
    branch: "docs-2026",
    lastError: "wiki.git_branch_missing",
    failingSince: at(41),
  }),
  tags: ["narrow", "long-text"],
};
/** Another branch, picked in place: what the switch would do comes first. */
export const SwitchBranch = flow(active, "switch");
export const NeedsReview: StoryObj = {
  ...flow({
    ...active,
    conflicts: [
      conflict,
      {
        ...conflict,
        id: "7d0e3a4f-51b7-4f7a-9d3a-2f0f6b1c8e55",
        title: "Backups and recovery",
        kind: "deleted",
        gitBy: null,
      },
    ],
  }),
  tags: ["narrow", "long-text"],
};
export const Compare: StoryObj = {
  ...flow({ ...active, conflicts: [conflict] }, "compare"),
  tags: ["narrow", "long-text"],
};
export const ManualMerge = flow({ ...active, conflicts: [conflict] }, "merge");
export const Disconnect = flow(active, "disconnect");
/** Each folder with its own repository, what waits for a choice first. */
export const SeveralFolders: StoryObj = { ...flow(several), tags: ["narrow", "long-text"] };
/** Which folder goes: the ones that already do say where, and can't be picked again. */
export const ChooseFolder = flow(several, "wikiFolder");
/** A folder only part of the team sees: who reads the repository will read it too. */
export const LimitedFolder: StoryObj = { ...flow(null, "limited"), tags: ["narrow", "long-text"] };
/** Limited after it was connected: its pages stopped going, and someone decides. */
export const LimitedSince = flow({ ...active, folder: "Finance", limited: true });
