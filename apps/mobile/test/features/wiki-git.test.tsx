import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type WikiGitConflictDetail, type WikiGitSync } from "@agenteschat/client";
import {
  asked,
  type FakeState,
  meWithRole,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { WikiGitSyncScreen } = await import("../../src/features/wiki/git/WikiGitSyncScreen");
const { WikiGitConnectScreen } = await import("../../src/features/wiki/git/WikiGitConnect");
const { WikiGitJoinScreen } = await import("../../src/features/wiki/git/WikiGitJoin");
const { WikiScreen } = await import("../../src/features/wiki/WikiScreen");

const repositories = ["handbook", "engineering"].map((name) => ({
  name,
  owner: "acme",
  fullName: `acme/${name}`,
  private: true,
  updatedAt: null,
}));
const whole: WikiGitSync = {
  id: "sync",
  folder: "",
  limited: false,
  sharesLimited: false,
  connectionId: "conn-gh",
  host: "github",
  repoPath: "acme/handbook",
  url: "https://github.com/acme/handbook",
  branch: "trunk",
  directory: "wiki",
  intervalMinutes: 5,
  enabled: true,
  running: false,
  lastError: null,
  failingSince: null,
  lastCommit: "abcdef123",
  lastSyncedAt: "2026-10-14T13:41:00Z",
  nextSyncAt: null,
  pendingCount: 0,
  pending: [],
  conflicts: [],
};
const processes: WikiGitSync = { ...whole, id: "processes", folder: "Processos", repoPath: "acme/engineering" };
const conflict: WikiGitConflictDetail = {
  id: "conflict",
  pageId: "guide",
  path: "guide.md",
  title: "Guia",
  kind: "content",
  at: "2026-10-14T13:43:00Z",
  wikiBy: { type: "person", id: "u-rui", at: "2026-10-14T12:43:00Z" },
  gitBy: { name: "Rita Prado", at: "2026-10-14T13:03:00Z" },
  revision: "b".repeat(64),
  wikiBody: "From the wiki",
  gitBody: "Written in Git",
  baseBody: "Base",
};
const nothing = { count: 0, some: [] };

const seed = (over: Partial<FakeState> = {}) =>
  seedState({
    gitConflict: conflict,
    githubRepos: {
      connected: true,
      truncated: false,
      accounts: [{ login: "acme", host: "github", type: "Organization", repositories }],
    },
    gitBranches: {
      trunk: [
        { path: ".", notes: 4 },
        { path: "docs", notes: 3 },
        { path: "wiki", notes: 9 },
      ],
      next: [{ path: ".", notes: 1 }],
    },
    ...over,
  });
const sent = (state: FakeState) => asked(state, "wiki.configureGitSync").map(([, input]) => input);

describe("connecting", () => {
  async function connecting(over?: Partial<FakeState>, folder?: string) {
    const state = seed(over);
    await show(<WikiGitConnectScreen {...(folder ? { folder } : {})} />, { state });
    await press(/^Repository/);
    await press("acme/handbook");
    return state;
  }

  test("nothing is sent until the person saw what would go, and said to connect", async () => {
    const state = await connecting({
      gitPreview: {
        sent: { count: 36, some: [{ path: "processos/deploy.md", title: "Deploy" }] },
        received: nothing,
        differ: nothing,
        kept: nothing,
        leaves: null,
        limited: false,
      },
    });
    await press("Advanced settings");
    await press(/^Folder in the repository/);
    expect(words()).toContain("3 Markdown files");
    await press(/^docs/);
    await press(/^Branch/);
    await press("next");
    await press("See preview");
    expect(sent(state)).toEqual([]);
    await press(/^Go to the repository/);
    expect(words()).toContain("processos/deploy.md");
    expect(words()).toContain("and 35 more");
    await press("Back");
    await press("Connect");
    expect(sent(state)).toMatchObject([{ folder: "", branch: "next", directory: "docs" }]);
    expect(sent(state)[0]).not.toHaveProperty("createBranch");
  });

  test("a branch that isn't there is named by hand, never one Git refuses, and says where it starts", async () => {
    const state = await connecting();
    await press("Advanced settings");
    await press(/^Branch/);
    await press("New branch");
    await type("New branch", "wiki sync");
    await press("Continue");
    expect(words()).toContain("Check the branch name");
    await type("New branch", "wiki");
    await press("Continue");
    expect(words()).toContain("acme/handbook has no branch wiki yet. It starts from trunk when you connect.");
    await press("See preview");
    await press("Connect");
    expect(sent(state)).toMatchObject([{ branch: "wiki", createBranch: true }]);
  });

  test("one folder that only part of the team sees goes only after the person read who else will", async () => {
    const state = await connecting(
      { gitPreview: { sent: nothing, received: nothing, differ: nothing, kept: nothing, leaves: null, limited: true } },
      "Processos",
    );
    await press("See preview");
    expect(words()).toContain("Whoever reads acme/handbook will read these pages.");
    await press("Connect");
    expect(sent(state)).toMatchObject([{ folder: "Processos", shareLimited: true }]);
  });

  test("a folder that has its repository isn't offered again", async () => {
    await show(<WikiGitConnectScreen />, { state: seed({ gitSyncs: [whole, processes] }) });
    expect(pressable("See preview")).toBeNull();
    await press(/^Wiki folder/);
    expect(words()).toContain("Goes to acme/handbook");
    expect(pressable(/^Processos/)).toBeNull();
  });
});

describe("a connected wiki", () => {
  const at = (sync: Partial<WikiGitSync>, over: Partial<FakeState> = {}) => {
    const state = seed({ gitSyncs: [{ ...whole, ...sync }], ...over });
    return show(<WikiGitSyncScreen />, { state });
  };

  test("another branch shows what the change does before anything goes", async () => {
    const { state } = await at({});
    await press("Advanced settings");
    await press(/^Branch/);
    await press("next");
    expect(words()).toContain("Nothing has changed yet.");
    expect(sent(state)).toEqual([]);
    await press("Switch");
    expect(sent(state)).toMatchObject([{ branch: "next", directory: "wiki", folder: "", intervalMinutes: 5 }]);
  });

  test("a branch deleted in the repository stops the sync, and another is picked right there", async () => {
    const { state } = await at({ branch: "gone", lastError: "wiki.git_branch_missing" });
    expect(words()).toContain("acme/handbook no longer has the branch gone.");
    expect(pressable("Sync now")).toBeNull();
    await press("Choose a branch");
    await press("next");
    await press("Switch");
    expect(sent(state)).toMatchObject([{ branch: "next", directory: "wiki" }]);
  });

  test("a folder limited after it was connected waits for a yes", async () => {
    const { state } = await at(
      { folder: "Processos", limited: true },
      { gitPreview: { sent: nothing, received: nothing, differ: nothing, kept: nothing, leaves: null, limited: true } },
    );
    await press("See preview");
    await press("Send");
    expect(sent(state)).toMatchObject([{ folder: "Processos", branch: "trunk", shareLimited: true }]);
  });

  test("with several folders, what waits for a choice comes first and each opens its own", async () => {
    const state = seed({ gitSyncs: [whole, { ...processes, conflicts: [conflict] }] });
    await show(<WikiGitSyncScreen />, { state });
    expect(words().indexOf("Guia")).toBeLessThan(words().indexOf("Connected folders"));
    await press(/^Processos/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/wiki-git-sync", params: { sync: "processes" } });
  });

  test("who doesn't take care of the connections reads that, with nothing of the sync", async () => {
    const state = seed({ gitSyncs: [whole] });
    meWithRole(state, ["edit_wiki"]);
    await show(<WikiGitSyncScreen />, { state });
    expect(words()).not.toContain("acme/handbook");
    expect(asked(state, "wiki.gitSyncs")).toEqual([]);
  });
});

describe("a page that changed on both sides", () => {
  const both = () => seed({ gitSyncs: [{ ...whole, conflicts: [conflict] }] });

  test("shows the two, and the one that stays is the one pressed", async () => {
    const state = both();
    await show(<WikiGitSyncScreen />, { state });
    await press(/^Guia/);
    expect(words()).toContain("From the wiki");
    expect(words()).toContain("Written in Git");
    await press("Keep repository version");
    expect(asked(state, "wiki.resolveGitConflict")).toEqual([
      [expect.anything(), "conflict", { choice: "git", revision: conflict.revision }],
    ]);
  });

  test("a file deleted there takes its page to the trash only when that is what one presses", async () => {
    const state = both();
    state.gitConflict = { ...conflict, kind: "deleted", gitBody: "" };
    await show(<WikiGitSyncScreen />, { state });
    await press(/^Guia/);
    expect(pressable("Keep repository version")).toBeNull();
    await press("Move page to trash");
    expect(asked(state, "wiki.resolveGitConflict")).toHaveLength(1);
  });

  test("joined by hand, what was written is kept when either side changes again", async () => {
    const state = both();
    let refuse = true;
    const newer = { ...conflict, revision: "c".repeat(64), gitBody: "Written in Git again" };
    await show(<WikiGitJoinScreen id="conflict" />, {
      state,
      server: (api: ApiClient) => {
        const { resolveGitConflict } = api.wiki;
        api.wiki.gitConflict = async () => (refuse ? conflict : newer);
        api.wiki.resolveGitConflict = async (...args) => {
          if (!refuse) return resolveGitConflict(...args);
          refuse = false;
          throw new ApiError(409, "wiki.git_conflict_changed", "");
        };
      },
    });
    await type("Final Markdown", "Both of them");
    await press("Save");
    await settle();
    expect(words()).toContain("Written in Git again");
    await press("Combine versions");
    await press("Save");
    expect(asked(state, "wiki.resolveGitConflict")).toEqual([
      [expect.anything(), "conflict", { choice: "merge", revision: newer.revision, body: "Both of them" }],
    ]);
  });
});

test("the wiki says when its sync waits for someone, and that leads there", async () => {
  await show(<WikiScreen />, { state: seed({ gitSyncs: [{ ...whole, conflicts: [conflict] }] }) });
  await press(/1 conflict/);
  expect(phone.opened.at(-1)).toEqual({ pathname: "/wiki-git-sync", params: {} });
});
