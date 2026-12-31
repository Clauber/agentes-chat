import { afterEach, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localGit } from "./adapters";
import { runCli } from "./cli";
import { ARTIFACT, FORK_REPO as FORK, type GitHubAdapter, UPSTREAM_REPO as UPSTREAM, WORKFLOW } from "./types";

export const RECEIPT = `${ARTIFACT}.json`;
export const HUMAN = { name: "Casey Example", email: "casey@example.com" };
export const UNLINKED_BOT = { name: "Build Bot", email: "build-bot@example.com" };
export const CASEY = { id: 101, login: "casey", type: "User" };
export const CLA = [
  "jobs:",
  "  cla:",
  "    steps:",
  "      - uses: contributor-assistant/github-action@fixture",
  "        with:",
  "          path-to-signatures: signatures/version1/cla.json",
  "          branch: cla-signatures",
  "          allowlist: alex-rivera,sam-lee" +
    "$" +
    "{{ github.event_name == 'pull_request_target' && ',automated-review' || '' }}",
].join("\n");
export const SIGNATURES = JSON.stringify({
  signedContributors: [
    { id: 101, name: "casey-before-rename" },
    { id: 404, name: "fixture-bot[bot]" },
    { id: 500, name: "web-flow" },
  ],
});
const TEST_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: HUMAN.name,
  GIT_AUTHOR_EMAIL: HUMAN.email,
  GIT_COMMITTER_NAME: HUMAN.name,
  GIT_COMMITTER_EMAIL: HUMAN.email,
  GIT_AUTHOR_DATE: "2025-01-02T00:00:00Z",
  GIT_COMMITTER_DATE: "2025-01-02T00:00:00Z",
};
const roots: string[] = [];
const source = join(import.meta.dir, "../upstream-commit-identity.ts");

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Identity = { name: string; email: string };
type User = { id: number; login: string; type: string };
export type Run = {
  id: number;
  head_sha: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  event: string;
  head_branch: string;
  path: string;
  display_title?: string;
};

export function isolatedRepo() {
  const root = mkdtempSync(join(tmpdir(), "upstream-identity-"));
  roots.push(root);
  const repo = join(root, "worktree");
  const remote = join(root, `${FORK}.git`);
  const upstream = join(root, `${UPSTREAM}.git`);
  const firstParty = join(root, "first-party/example-repo.git");
  mkdirSync(repo);
  for (const path of [remote, upstream, firstParty]) mkdirSync(join(path, ".."), { recursive: true });

  let hookEnv: NodeJS.ProcessEnv = TEST_ENV;
  function command(args: string[], cwd = repo, env = hookEnv) {
    return spawnSync(args[0] ?? "git", args.slice(1), { cwd, env, encoding: "utf8" });
  }
  function git(args: string[], cwd = repo, env = hookEnv) {
    const result = command(["git", ...args], cwd, env);
    if (result.status !== 0) throw new Error(result.stderr || result.error?.message);
    return result.stdout.trim();
  }
  function commit(message: string, author: Identity = HUMAN, committer: Identity = author) {
    git(["commit", "--allow-empty", "-m", message], repo, {
      ...TEST_ENV,
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: committer.name,
      GIT_COMMITTER_EMAIL: committer.email,
    });
    return git(["rev-parse", "HEAD"]);
  }
  function mergeUnlinkedBot() {
    const parent = git(["rev-parse", "HEAD"]);
    git(["switch", "-c", "merge-parent"]);
    const side = commit("Add side branch");
    git(["switch", "main"]);
    commit("Advance main side of merge");
    git(["merge", "--no-ff", "-m", "Merge side branch", side], repo, {
      ...TEST_ENV,
      GIT_AUTHOR_NAME: UNLINKED_BOT.name,
      GIT_AUTHOR_EMAIL: UNLINKED_BOT.email,
      GIT_COMMITTER_NAME: UNLINKED_BOT.name,
      GIT_COMMITTER_EMAIL: UNLINKED_BOT.email,
    });
    return { merge: git(["rev-parse", "HEAD"]), side, parent };
  }
  function remoteRef(branch: string, bare = remote) {
    return command(["git", "--git-dir", bare, "rev-parse", "--verify", "-q", `refs/heads/${branch}`]).stdout.trim();
  }
  function push(branch: string, extra: string[] = []) {
    return command(["git", "push", ...extra, "origin", `HEAD:refs/heads/${branch}`]);
  }

  git(["init", "--template=", "-b", "main"]);
  for (const [name, path] of [
    ["origin", remote],
    ["upstream", upstream],
    ["first-party", firstParty],
  ] as const) {
    git(["init", "--template=", "--bare", path]);
    git(["remote", "add", name, path]);
  }
  const base = commit("Existing upstream history", UNLINKED_BOT);
  git(["update-ref", "refs/remotes/upstream/main", base]);

  function installFakeHook(open = false, options: { rejectPullLookup?: boolean; requireAnonymous?: boolean } = {}) {
    const result = command([process.execPath, source, "install-hook", "--repo-dir", repo]);
    if (result.status !== 0) throw new Error(result.stderr);
    expect(statSync(join(repo, ".git/hooks/pre-push")).mode & 0o777).toBe(0o755);
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "bun"),
      '#!/usr/bin/env bash\nset -euo pipefail\ntee "$FIXTURE_INPUT" | "$REAL_BUN" --preload "$FIXTURE_PRELOAD" "$@"\n',
      { mode: 0o755 },
    );
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const requests = {
      "/user/emails": [{ email: HUMAN.email, verified: true }],
      "/user": CASEY,
      [`/repos/${UPSTREAM}/contents/.github/workflows/cla.yml`]: file(CLA),
      [`/repos/${UPSTREAM}/contents/signatures/version1/cla.json`]: file(SIGNATURES),
      [`/repos/${UPSTREAM}/pulls`]: open ? [{ base: { ref: "main" } }] : [],
    };
    const preload = join(root, "github-fixture.ts");
    writeFileSync(
      preload,
      [
        `const requests = ${JSON.stringify(requests)};`,
        "globalThis.fetch = async (input, init) => {",
        "  const url = new URL(String(input));",
        "  if (url.hostname !== 'api.github.com') throw new Error('Unexpected host');",
        `  await Bun.write(${JSON.stringify(join(root, "last-request.txt"))}, url.pathname);`,
        ...(options.rejectPullLookup
          ? ["  if (url.pathname.endsWith('/pulls')) throw new Error('Unexpected pull lookup');"]
          : []),
        ...(options.requireAnonymous
          ? ["  if (new Headers(init?.headers).has('authorization')) throw new Error('Expected anonymous request');"]
          : []),
        "  if (url.pathname in requests) return Response.json(requests[url.pathname]);",
        "  if (url.pathname === '/search/commits') return Response.json({ incomplete_results: false, items: [{",
        `    commit: { author: { email: ${JSON.stringify(UNLINKED_BOT.email)} } }, author: null,`,
        "  }] });",
        `  if (url.pathname.startsWith('/repos/${FORK}/commits/')) return Response.json({ message: 'Not Found' }, { status: 404 });`,
        "  throw new Error('Unexpected request ' + url.pathname);",
        "};",
      ].join("\n"),
    );
    hookEnv = {
      ...TEST_ENV,
      PATH: `${bin}:${TEST_ENV.PATH}`,
      GH_TOKEN: options.requireAnonymous ? undefined : "fixture-token",
      REAL_BUN: process.execPath,
      FIXTURE_PRELOAD: preload,
      FIXTURE_INPUT: join(root, "last-push.txt"),
    };
  }

  return {
    root,
    repo,
    remote,
    upstream,
    firstParty,
    git,
    base,
    commit,
    mergeUnlinkedBot,
    remoteRef,
    push,
    installFakeHook,
    command,
  };
}

function file(content: string) {
  return { encoding: "base64", content: Buffer.from(content).toString("base64") };
}
export function run(
  id: number,
  head: string,
  status = "completed",
  conclusion: string | null = "success",
  displayTitle?: string,
): Run {
  return {
    id,
    head_sha: head,
    status,
    conclusion,
    html_url: `https://github.com/${FORK}/actions/runs/${id}`,
    event: "workflow_dispatch",
    head_branch: "main",
    path: `.github/workflows/${WORKFLOW}`,
    ...(displayTitle ? { display_title: displayTitle } : {}),
  };
}

export function fakeGitHub(options: {
  head: string;
  base: string;
  runs?: Run[];
  receipts?: Map<number, unknown>;
  workflowTip?: string;
  compareStatus?: string;
  remoteHead?: string;
  noRemoteHead?: boolean;
  policyRef?: string;
  commits?: Map<string, { author: User | null; committer: User | null }>;
  cla?: string;
  signatures?: string;
}) {
  const calls: string[] = [];
  const mutations: Parameters<GitHubAdapter["createPullRequest"]>[0][] = [];
  const api: GitHubAdapter = {
    async json(path, allowed) {
      calls.push(path);
      const url = new URL(path, "https://example.com");
      const endpoint = url.pathname;
      switch (endpoint) {
        case `/repos/${FORK}`:
          return { default_branch: "main" };
        case `/repos/${FORK}/git/ref/heads/main`:
        case `/repos/${FORK}/git/ref/heads/inspection`:
          return {
            ref: `refs/heads/${endpoint.split("/").at(-1)}`,
            object: { type: "commit", sha: options.workflowTip ?? options.head },
          };
        case `/repos/${UPSTREAM}/contents/.github/workflows/cla.yml`:
          expect(url.searchParams.get("ref")).toBe(options.policyRef ?? "main");
          return file(options.cla ?? CLA);
        case `/repos/${UPSTREAM}/contents/signatures/version1/cla.json`:
          expect(url.searchParams.get("ref")).toBe("cla-signatures");
          return file(options.signatures ?? SIGNATURES);
        case `/repos/${UPSTREAM}/git/ref/heads/main`:
          return { ref: "refs/heads/main", object: { type: "commit", sha: options.base } };
        case `/repos/${FORK}/git/ref/heads/feat/candidate`:
          if (options.noRemoteHead) return undefined;
          return {
            ref: "refs/heads/feat/candidate",
            object: { type: "commit", sha: options.remoteHead ?? options.head },
          };
        case `/repos/${UPSTREAM}/pulls`:
          return [{ base: { ref: "main" } }];
        case `/repos/${FORK}/actions/workflows/upstream-commit-identity.yml/runs`:
          return {
            workflow_runs: (options.runs ?? []).filter(
              (run) =>
                (!url.searchParams.has("head_sha") || run.head_sha === url.searchParams.get("head_sha")) &&
                (!url.searchParams.has("event") || run.event === url.searchParams.get("event")) &&
                (!url.searchParams.has("status") || run.conclusion === url.searchParams.get("status")),
            ),
          };
        default: {
          if (endpoint.startsWith(`/repos/${FORK}/compare/`)) return { status: options.compareStatus ?? "ahead" };
          const artifact = /\/actions\/runs\/(\d+)\/artifacts$/.exec(endpoint);
          if (artifact) {
            const id = Number(artifact[1]);
            return { artifacts: options.receipts?.has(id) ? [{ name: ARTIFACT, expired: false, id }] : [] };
          }
          const commit = /\/commits\/([a-f0-9]{40})$/.exec(endpoint);
          if (commit?.[1]) {
            const resolved = options.commits?.get(commit[1]);
            if (resolved || allowed?.includes(404)) return resolved;
          }
          throw new Error(`Unmocked GitHub endpoint ${path}`);
        }
      }
    },
    async downloadArtifact(repo, id, name) {
      expect(repo).toBe(FORK);
      expect(name).toBe(ARTIFACT);
      return options.receipts?.get(id);
    },
    createPullRequest(pr) {
      mutations.push(pr);
    },
  };
  return { api, calls, mutations };
}

export async function cli(
  args: string[],
  repo: ReturnType<typeof isolatedRepo>,
  api: GitHubAdapter,
  push?: ReturnType<typeof localGit>["push"],
) {
  const out: string[] = [];
  const err: string[] = [];
  const git = localGit(repo.repo);
  const code = await runCli(args, {
    git: push ? { ...git, push } : git,
    github: api,
    output: (line) => out.push(line),
    failure: (line) => err.push(line),
    env: {},
  });
  return { code, out, err, result: () => JSON.parse(out.at(-1) ?? "null") };
}
