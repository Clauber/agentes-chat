import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { localGit } from "./adapters";
import { runCli } from "./cli";
import { CASEY, cli, fakeGitHub, HUMAN, isolatedRepo, RECEIPT } from "./test-fixtures";
import { FORK_REPO as FORK, type GitHubAdapter, type ValidationReport } from "./types";

describe("GitHub identities and CLA", () => {
  test("Fork CI checks both roles, numeric signers and fork maintainers, and rejects bots, unlinked accounts and unsigned users", async () => {
    const repo = isolatedRepo();
    const bot = { id: 404, login: "fixture-bot[bot]", type: "User" };
    const unsigned = { id: 4040, login: "automated-review", type: "User" };
    const maintainer1 = { id: 2001, login: "Alex-Rivera", type: "User" };
    const maintainer2 = { id: 2002, login: "sam-lee", type: "User" };
    const eligible = repo.commit("Signed by ID and fork maintainer");
    const mixed = repo.commit("Eligible author and bot committer", HUMAN, {
      name: "Fixture Bot",
      email: "bot@example.com",
    });
    const other = repo.commit("Maintainer and conditional allowlist account");
    const web = repo.commit("Web UI committer");
    const webFlow = { id: 500, login: "web-flow", type: "User" };
    const head = repo.commit("Unlinked author and clearly typed bot");
    const commits = new Map([
      [eligible, { author: CASEY, committer: maintainer1 }],
      [mixed, { author: CASEY, committer: bot }],
      [other, { author: maintainer2, committer: unsigned }],
      [web, { author: CASEY, committer: webFlow }],
      [head, { author: null, committer: { id: 2003, login: "alex-rivera", type: "Bot" } }],
    ]);
    const fake = fakeGitHub({ head, base: repo.base, policyRef: repo.base, commits });
    const destination = join(repo.root, RECEIPT);
    const outcome = await cli(
      [
        "validate",
        "--mode",
        "fork-ci",
        "--head",
        head,
        "--base-sha",
        repo.base,
        "--run-id",
        "11",
        "--json-out",
        destination,
      ],
      repo,
      fake.api,
    );
    expect(outcome.code, outcome.err.join("\n")).toBe(1);
    const report: ValidationReport = JSON.parse(readFileSync(destination, "utf8"));
    expect(report.checkedCommits).toEqual([head, web, other, mixed, eligible]);
    expect(report.policy.forkAllowlist).toEqual(["alex-rivera", "sam-lee"]);
    expect(report.violations.map(({ sha, role, reason }) => [sha, role, reason])).toEqual([
      [head, "author", "unlinked_github_account"],
      [head, "committer", "bot_identity"],
      [web, "committer", "cla_not_signed"],
      [other, "committer", "cla_not_signed"],
      [mixed, "committer", "bot_identity"],
    ]);
    const webViolation = report.violations.find((v) => v.sha === web && v.role === "committer");
    expect(webViolation?.detail).toContain("Recreate the commit locally");
  });

  test("unlinked noreply claims and unknown emails fail, while verified noreply and exact search accounts pass", async () => {
    const repo = isolatedRepo();
    const bad = repo.commit(
      "Unknown author and invalid noreply",
      { name: "Casey", email: "missing@example.com" },
      {
        name: "Casey",
        email: "999+casey@users.noreply.github.com",
      },
    );
    const head = repo.commit(
      "Verified identities",
      { name: "Casey", email: "101+CASEY@users.noreply.github.com" },
      {
        name: "Casey",
        email: "search@example.com",
      },
    );
    const fake = fakeGitHub({ head, base: repo.base });
    const queried: string[] = [];
    const api: GitHubAdapter = {
      ...fake.api,
      async json(path, allowed) {
        queried.push(path);
        if (path.startsWith("/user/emails?")) return undefined;
        if (path === "/users/casey") return CASEY;
        if (path.startsWith("/search/commits?")) {
          const q = new URL(path, "https://example.com").searchParams.get("q");
          return {
            incomplete_results: false,
            items: q?.includes("committer-email")
              ? [
                  { commit: { committer: { email: "different@example.com" } }, committer: null },
                  { commit: { committer: { email: "SEARCH@EXAMPLE.COM" } }, committer: CASEY },
                ]
              : [],
          };
        }
        return fake.api.json(path, allowed);
      },
    };
    const result = await cli(["validate", "--head", head], repo, api);
    expect(result.code, result.err.join("\n")).toBe(1);
    expect(result.err).toHaveLength(2);
    expect(result.err[0]).toContain(`${bad} author "Casey" <missing@example.com>: unknown_account_mapping`);
    expect(result.err[1]).toContain("committer");
    expect(result.err[1]).toContain("unlinked_github_account");
    expect(queried.filter((request) => request.startsWith("/user/emails?"))).toHaveLength(1);
  });

  test("malformed CLA or unavailable GitHub aborts validation with exit 2", async () => {
    const repo = isolatedRepo();
    const head = repo.commit("Candidate");
    for (const fake of [
      fakeGitHub({ head, base: repo.base, cla: "jobs: {}" }),
      fakeGitHub({ head, base: repo.base, signatures: '{"signedContributors":[{"id":"101","name":"casey"}]}' }),
    ]) {
      expect((await cli(["validate", "--head", head], repo, fake.api)).code).toBe(2);
    }
    const fake = fakeGitHub({ head, base: repo.base });
    const unavailable = {
      ...fake.api,
      async json() {
        throw new Error("GitHub HTTP 503");
      },
    };
    expect((await cli(["validate", "--head", head], repo, unavailable)).code).toBe(2);
  });
});
test("a missing GitHub commit reported as 422 uses verified email, while other 422 errors stop validation", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Not published on GitHub");
  const fake = fakeGitHub({ head, base: repo.base });
  let commitMessage = `No commit found for SHA: ${head}`;
  const endpoint = `/repos/${FORK}/commits/${head}`;
  const mockFetch = async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    expect(url.hostname).toBe("api.github.com");
    if (url.pathname === endpoint) return Response.json({ message: commitMessage }, { status: 422 });
    if (url.pathname === "/user/emails") return Response.json([{ email: HUMAN.email, verified: true }]);
    if (url.pathname === "/user") return Response.json(CASEY);
    return Response.json(await fake.api.json(url.pathname + url.search));
  };
  const githubFetch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(mockFetch, { preconnect: fetch.preconnect }),
  );
  const failures: string[] = [];
  try {
    const evaluate = () =>
      runCli(["validate", "--head", head], {
        git: localGit(repo.repo),
        env: { GH_TOKEN: "fixture-token" },
        output: () => {},
        failure: (line) => failures.push(line),
      });
    expect(await evaluate()).toBe(0);
    commitMessage = "Validation failed";
    expect(await evaluate()).toBe(2);
    expect(failures.join("\n")).toContain("HTTP 422");
    expect(failures.join("\n")).not.toContain("fixture-token");
  } finally {
    githubFetch.mockRestore();
  }
});

test("reads the CLA workflow from the selected upstream base branch", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Eligible candidate for a release branch");
  repo.git(["update-ref", "refs/remotes/upstream/releases/stable", repo.base]);
  const fake = fakeGitHub({
    head,
    base: repo.base,
    policyRef: "releases/stable",
    commits: new Map([[head, { author: CASEY, committer: CASEY }]]),
  });
  const outcome = await cli(
    ["validate", "--head", head, "--base-ref", "refs/remotes/upstream/releases/stable"],
    repo,
    fake.api,
  );
  expect(outcome.code, outcome.err.join("\n")).toBe(0);
  expect(fake.calls).toContain(
    "/repos/agentes-chat/agentes-chat/contents/.github/workflows/cla.yml?ref=releases%2Fstable",
  );
});
