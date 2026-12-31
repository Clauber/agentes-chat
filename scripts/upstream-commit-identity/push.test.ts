import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localGit } from "./adapters";
import { runCli } from "./cli";
import { cli, fakeGitHub, isolatedRepo, UNLINKED_BOT } from "./test-fixtures";
import { FORK_REPO as FORK, UPSTREAM_REPO as UPSTREAM, ZERO_OID } from "./types";

function assertRefused(result: ReturnType<ReturnType<typeof isolatedRepo>["push"]>, sha: string) {
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${sha} merge author`);
  expect(result.stderr).toContain(`${sha} merge committer`);
  expect(result.stderr).toContain("Build Bot");
  expect(result.stderr).toContain("build-bot@example.com");
  expect(result.stderr).toContain("unlinked_github_account");
}

describe("real Git pre-push", () => {
  test("eligible human update passes without revalidating unlinked upstream history", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    const first = repo.commit("First eligible change");
    expect(repo.push("feat/upstream-change").status).toBe(0);
    const head = repo.commit("Second eligible change");
    const update = repo.push("feat/upstream-change");
    expect(update.stderr).not.toContain(UNLINKED_BOT.email);
    expect(update.stdout).toContain(`2 commits in ${repo.base}..${head}`);
    expect(update.status).toBe(0);
    expect(repo.remoteRef("feat/upstream-change")).toBe(head);
    expect(repo.git(["rev-parse", "HEAD^"])).toBe(first);
  });

  test("first publication with a zero remote OID validates the full introduced range and passes", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    repo.commit("Eligible first commit");
    const head = repo.commit("Eligible second commit");
    expect(repo.remoteRef("feat/first-push")).toBe("");
    const publication = repo.push("feat/first-push");
    expect(publication.stdout).toContain(`2 commits in ${repo.base}..${head}`);
    expect(publication.status).toBe(0);
    expect(readFileSync(join(repo.root, "last-push.txt"), "utf8").trim().split(" ")[3]).toBe(ZERO_OID);
    expect(repo.remoteRef("feat/first-push")).toBe(head);
  });

  test("installed hook refuses a merge with two unlinked bot identities before changing the bare ref", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    const prior = repo.commit("Published eligible commit");
    expect(repo.push("feat/upstream-change").status).toBe(0);
    const { merge } = repo.mergeUnlinkedBot();
    mkdirSync(join(repo.repo, "scripts"));
    writeFileSync(join(repo.repo, "scripts/upstream-commit-identity.ts"), "process.exit(0);\n");
    assertRefused(repo.push("feat/upstream-change"), merge);
    expect(repo.remoteRef("feat/upstream-change")).toBe(prior);
    expect(repo.git(["rev-parse", "HEAD"])).toBe(merge);
    expect(repo.git(["show", "-s", "--format=%an <%ae>%n%cn <%ce>", merge])).toBe(
      "Build Bot <build-bot@example.com>\nBuild Bot <build-bot@example.com>",
    );
  });

  test("an older ineligible merge blocks an eligible tip in the installed hook and validator", async () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    const prior = repo.commit("Published eligible commit");
    expect(repo.push("feat/upstream-change").status).toBe(0);
    const { merge } = repo.mergeUnlinkedBot();
    const tip = repo.commit("Eligible tip");
    const result = repo.push("feat/upstream-change");
    assertRefused(result, merge);
    expect(result.stderr).not.toContain(`${tip} author`);
    expect(repo.remoteRef("feat/upstream-change")).toBe(prior);
    expect(repo.git(["rev-parse", "HEAD"])).toBe(tip);
    expect(repo.git(["rev-parse", "HEAD^"])).toBe(merge);
    const fake = fakeGitHub({
      head: tip,
      base: repo.base,
      commits: new Map([[merge, { author: null, committer: null }]]),
    });
    const validator = await cli(["validate", "--head", tip], repo, {
      ...fake.api,
      async json(path, allowed) {
        if (path.startsWith("/user/emails")) return [{ email: "casey@example.com", verified: true }];
        if (path === "/user") return { id: 101, login: "casey", type: "User" };
        return fake.api.json(path, allowed);
      },
    });
    expect(validator.code).toBe(1);
    expect(validator.err.join("\n")).toContain(
      `${merge} merge committer "Build Bot" <build-bot@example.com>: unlinked_github_account`,
    );
    expect(repo.remoteRef("feat/upstream-change")).toBe(prior);
  });

  test("internal prefixes and marked local branches bypass the fork guard only before an upstream PR opens", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    const { merge } = repo.mergeUnlinkedBot();
    repo.git(["switch", "-c", "locally-internal"]);
    repo.git(["config", "--local", "branch.locally-internal.upstreamGuard", "internal-only"]);

    // Use a branch without the config flag to prove the prefixes independently.
    repo.git(["switch", "main"]);
    for (const branch of ["internal/merge", "gsd/merge"]) {
      expect(repo.push(branch).status).toBe(0);
      expect(repo.remoteRef(branch)).toBe(merge);
    }
    assertRefused(repo.push("feat/upstream-change"), merge);
    expect(repo.remoteRef("feat/upstream-change")).toBe("");

    repo.git(["switch", "locally-internal"]);
    expect(repo.push("feat/configured-internal").status).toBe(0);
    expect(repo.remoteRef("feat/configured-internal")).toBe(merge);

    // An actual ref update forces the hook to reconsider the branch.
    const tip = repo.commit("A new eligible tip");
    repo.installFakeHook(true);
    for (const branch of ["internal/merge", "gsd/merge", "feat/configured-internal"]) {
      assertRefused(repo.push(branch), merge);
      expect(repo.remoteRef(branch)).toBe(merge);
    }
    expect(repo.git(["rev-parse", "HEAD"])).toBe(tip);
  });

  test("linked worktree runs the installed bundle for guarded and first-party pushes", () => {
    const repo = isolatedRepo();
    repo.installFakeHook(false, { rejectPullLookup: true });
    const { merge } = repo.mergeUnlinkedBot();
    const linked = join(repo.root, "linked");
    repo.git(["worktree", "add", "--detach", linked, merge]);
    expect(existsSync(join(linked, "scripts/upstream-commit-identity.ts"))).toBe(false);

    const request = join(repo.root, "last-request.txt");
    const skipped = repo.command(["git", "push", "first-party", "HEAD:refs/heads/feat/disposable"], linked);
    expect(skipped.status, skipped.stderr).toBe(0);
    expect(repo.remoteRef("feat/disposable", repo.firstParty)).toBe(merge);
    expect(existsSync(request)).toBe(false);

    const refused = repo.command(["git", "push", "origin", "HEAD:refs/heads/feat/disposable"], linked);
    assertRefused(refused, merge);
    expect(repo.remoteRef("feat/disposable")).toBe("");
    expect(existsSync(request)).toBe(true);
  });

  test("fork clone uses the upstream remote base when fork main contains an ineligible merge", () => {
    const repo = isolatedRepo();
    repo.installFakeHook(false, { rejectPullLookup: true });
    const { merge } = repo.mergeUnlinkedBot();
    repo.git(["update-ref", "refs/remotes/origin/main", merge]);
    repo.commit("Eligible tip");
    assertRefused(repo.push("feat/guarded"), merge);
    expect(repo.remoteRef("feat/guarded")).toBe("");
  });

  test("GitHub SSH aliases and HTTPS host variants still guard fork branch pushes", async () => {
    const repo = isolatedRepo();
    const { merge } = repo.mergeUnlinkedBot();
    for (const remote of [
      `git@github-gsd:${FORK}.git`,
      `ssh://git@ssh.github.com:443/${FORK}.git`,
      `git+ssh://git@github.com/${FORK}.git`,
      `ssh+git://git@github.com/${FORK}.git`,
      `git+ssh://git@github.com/${UPSTREAM}.git`,
      `https://www.github.com/${FORK}.git`,
      `https://github.com/${FORK}`,
    ]) {
      const fallback = fakeGitHub({ head: merge, base: repo.base });
      const failures: string[] = [];
      const code = await runCli(["pre-push", "origin", remote], {
        git: localGit(repo.repo),
        github: {
          ...fallback.api,
          async json(path, allowed) {
            if (path.startsWith("/user/emails")) return [];
            if (path.startsWith("/search/commits")) return { incomplete_results: false, items: [] };
            return fallback.api.json(path, allowed);
          },
        },
        readStdin: async () => `refs/heads/feat/guarded ${merge} refs/heads/feat/guarded ${ZERO_OID}\n`,
        output: () => {},
        failure: (line) => failures.push(line),
      });
      expect(code, failures.join("\n")).toBe(1);
      expect(failures.join("\n")).toContain(`${merge} merge committer`);
      expect(fallback.calls.every((path) => !path.includes("/pulls?"))).toBe(true);
    }
  });

  test("bare upstream remote guards internal branches and accepts deletions", () => {
    const repo = isolatedRepo();
    repo.installFakeHook(false, { rejectPullLookup: true });
    const { merge } = repo.mergeUnlinkedBot();
    const ref = "refs/heads/internal/upstream";
    assertRefused(repo.command(["git", "push", "upstream", `HEAD:${ref}`]), merge);
    expect(repo.remoteRef("internal/upstream", repo.upstream)).toBe("");
    repo.git(["push", "--no-verify", "upstream", `HEAD:${ref}`]);
    repo.git(["push", "upstream", `:${ref}`]);
    expect(repo.remoteRef("internal/upstream", repo.upstream)).toBe("");
  });

  test("fork tags skip the guard without GitHub requests", () => {
    const repo = isolatedRepo();
    repo.installFakeHook(false, { rejectPullLookup: true });
    const { merge } = repo.mergeUnlinkedBot();
    repo.git(["tag", "v1.0.0", merge]);
    repo.git(["push", "origin", "refs/tags/v1.0.0"]);
    expect(repo.git(["--git-dir", repo.remote, "rev-parse", "refs/tags/v1.0.0"])).toBe(merge);
    expect(existsSync(join(repo.root, "last-request.txt"))).toBe(false);
  });

  test("internal fork branches without open upstream PRs pass using a public request without a token", () => {
    const repo = isolatedRepo();
    repo.installFakeHook(false, { requireAnonymous: true });
    const { merge } = repo.mergeUnlinkedBot();
    for (const branch of ["internal/public", "gsd/public", "feat/marked"]) {
      if (branch === "feat/marked") repo.git(["config", "branch.main.upstreamGuard", "internal-only"]);
      const result = repo.push(branch);
      expect(result.status, result.stderr).toBe(0);
      expect(repo.remoteRef(branch)).toBe(merge);
    }
    expect(readFileSync(join(repo.root, "last-request.txt"), "utf8")).toBe(`/repos/${UPSTREAM}/pulls`);
  });

  test("hook reports both base overrides when the upstream tracking ref is absent", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    repo.git(["update-ref", "-d", "refs/remotes/upstream/main"]);
    repo.git(["update-ref", "refs/remotes/origin/main", repo.base]);
    const head = repo.commit("Candidate");
    const result = repo.push("feat/candidate");
    expect(result.status).toBe(1);
    for (const detail of [
      "UPSTREAM_IDENTITY_BASE_REF",
      "branch.<name>.upstreamBase",
      `add and fetch a remote for ${UPSTREAM}`,
    ])
      expect(result.stderr).toContain(detail);
    expect(repo.remoteRef("feat/candidate")).toBe("");

    repo.git(["config", "branch.main.upstreamBase", repo.base]);
    repo.git(["push", "origin", "HEAD:refs/heads/feat/candidate"]);
    expect(repo.remoteRef("feat/candidate")).toBe(head);
  });

  test("hook refuses a guarded push when the installed bundle is missing", () => {
    const repo = isolatedRepo();
    repo.installFakeHook();
    rmSync(join(repo.repo, ".git/hooks/upstream-commit-identity.js"));
    repo.commit("Candidate");
    const result = repo.push("feat/candidate");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("validator is missing");
    expect(repo.remoteRef("feat/candidate")).toBe("");
  });
});
