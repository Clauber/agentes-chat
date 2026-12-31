import { expect, test } from "bun:test";
import type { Connection, GitHostAccount, WikiGitSync } from "../src/api/types";
import {
  branchToCreate,
  folderToCreate,
  gitAccountName,
  syncBranches,
  syncFolders,
  syncRepositories,
  syncState,
  teamGitAccounts,
  wikiGitSides,
} from "../src/lib/wiki-git-sync";

function account(host: string | undefined, fullName: string): GitHostAccount {
  return {
    host,
    login: "workspace",
    type: "Organization",
    repositories: [{ fullName, private: true, name: "guide", owner: "workspace", updatedAt: null }],
  };
}

test("the wiki repository list is scoped to the selected host and accepts older listings", () => {
  const github = account(undefined, "workspace/guide");
  const gitlab = account("gitlab", "gitlab:team/docs/guide");
  const listing = {
    connected: true,
    truncated: false,
    accounts: [github, account("github", "workspace/guide")],
    elsewhere: [gitlab, account("bitbucket", "bitbucket:team/guide")],
  };
  expect(syncRepositories("github", listing)).toEqual(["workspace/guide"]);
  expect(syncRepositories("gitlab", listing)).toEqual(["team/docs/guide"]);
  expect(syncRepositories("bitbucket", listing)).toEqual(["team/guide"]);
  expect(syncRepositories("git", listing)).toEqual([]);
  expect(syncRepositories("github", undefined)).toEqual([]);
});

test("only active team accounts appear, without duplicated labels", () => {
  const team: Connection = {
    id: "team",
    label: "GitHub",
    connector: "github",
    revokedAt: null,
    accountLabel: null,
    serverUrl: "https://github.com",
    authType: "oauth",
    tokenExpiresAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    ownerUserId: null,
  };
  expect(
    teamGitAccounts([
      team,
      { ...team, ownerUserId: "private" },
      { ...team, revokedAt: "now" },
      { ...team, status: "needs_reconnect" },
      { ...team, connector: "mail" },
    ]),
  ).toEqual([team]);
  expect(gitAccountName(team)).toBe("GitHub");
  expect(gitAccountName({ ...team, accountLabel: "workspace" })).toBe("GitHub · workspace");
});

test("the default branch leads the list, and only a name Git takes and nobody has can be created", () => {
  expect(syncBranches({ defaultBranch: "trunk", branches: ["zeta", "alpha", "trunk"] })).toEqual([
    "trunk",
    "alpha",
    "zeta",
  ]);
  expect(syncBranches({ defaultBranch: null, branches: [] })).toEqual([]);
  expect(branchToCreate(" docs/wiki ", ["main"])).toBe("docs/wiki");
  for (const typed of ["", "Main", "two words", "a..b", "-x", "/x", "x/", "x.lock", "HEAD", "refs/heads/x", "a\\b"]) {
    expect(branchToCreate(typed, ["main"])).toBeUndefined();
  }
});

test("a folder is created by its path, never a hidden one, and the chosen one is listed before it exists", () => {
  expect(folderToCreate("/docs/team wiki/", ["docs"])).toBe("docs/team wiki");
  for (const typed of ["", "/", "Docs", ".github", "docs/.hidden", "docs//wiki", "..", "a\\b"]) {
    expect(folderToCreate(typed, ["docs"])).toBeUndefined();
  }
  const folders = [
    { path: ".", notes: 3 },
    { path: "docs", notes: 3 },
  ];
  expect(syncFolders(folders, "docs")).toEqual(folders);
  expect(syncFolders(folders, "wiki")).toEqual([...folders, { path: "wiki", notes: 0, new: true }]);
  expect(syncFolders(undefined, ".")).toEqual([{ path: ".", notes: 0 }]);
});

test("a limited folder waits for a yes, unless something went wrong first or someone agreed", () => {
  const sync = {
    running: false,
    lastError: null,
    conflicts: [],
    limited: true,
    sharesLimited: false,
    enabled: true,
    pendingCount: 2,
  } as unknown as WikiGitSync;
  expect(syncState(sync)).toBe("held");
  expect(syncState({ ...sync, sharesLimited: true })).toBe("pending");
  expect(syncState({ ...sync, lastError: "wiki.git_push_failed" })).toBe("failed");
});

test("side by side, each version reads word for word as it was written, with only what differs marked", () => {
  const written = (side: { text: string }[]) => side.map(({ text }) => text).join("");
  for (const [wiki, git] of [
    ["- Sem jargão, com exemplo", "- Sem jargão nem sigla"],
    ["- Sem jargão nem sigla", "- Sem jargão, com exemplo"],
    ["O preço é R$ 89 por mês.", "O preço é  R$ 99 por mês."],
  ] as const) {
    const [block] = wikiGitSides(`Tom\n\n${wiki}`, `Tom\n\n${git}`).slice(-1);
    if (!block || !("wiki" in block)) throw new Error("no lines beside each other");
    expect(written(block.wiki)).toBe(wiki);
    expect(written(block.git)).toBe(git);
    expect(block.wiki.some(({ changed }) => changed)).toBe(true);
    expect(block.wiki.some(({ changed }) => !changed)).toBe(true);
  }
});
