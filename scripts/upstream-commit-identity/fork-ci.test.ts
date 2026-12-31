import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { realGitHub } from "./adapters";
import { CASEY, cli, fakeGitHub, HUMAN, isolatedRepo, type Run, run, UNLINKED_BOT } from "./test-fixtures";
import { ARTIFACT, FORK_REPO as FORK, UPSTREAM_REPO as UPSTREAM } from "./types";

function receipt(runId: number, headSha: string, baseSha: string) {
  return {
    schemaVersion: 1,
    mode: "fork-ci",
    verdict: "pass",
    forkRepo: FORK.toLowerCase(),
    upstreamRepo: UPSTREAM,
    runId,
    headSha,
    baseSha,
  };
}

function publication(action: "open" | "update", head: string, dryRun = true) {
  return [
    "publish-pr",
    "--action",
    action,
    "--head",
    head,
    "--base",
    "main",
    "--pr-branch",
    "feat/candidate",
    ...(dryRun ? ["--dry-run"] : []),
  ];
}

describe("Fork CI evidence on the supported publication route", () => {
  test("--no-verify and unhooked pushes do not authorize publication without exact successful Fork CI evidence", async () => {
    const repo = isolatedRepo();
    const oldHead = repo.commit("Old eligible candidate");
    expect(repo.push("feat/candidate").status).toBe(0);
    repo.installFakeHook();
    const head = repo.commit("New eligible candidate");
    expect(repo.push("feat/candidate", ["--no-verify"]).status).toBe(0);
    expect(repo.remoteRef("feat/candidate")).toBe(head);
    const cases: { reason: string; runs: Run[]; receipts?: Map<number, unknown> }[] = [
      { reason: "fork_ci_missing", runs: [] },
      { reason: "fork_ci_failed", runs: [run(1, head, "completed", "failure")] },
      { reason: "fork_ci_pending", runs: [run(2, head, "in_progress", null)] },
      {
        reason: "fork_ci_stale_head",
        runs: [run(3, oldHead)],
        receipts: new Map([[3, receipt(3, oldHead, repo.base)]]),
      },
      {
        reason: "fork_ci_stale_base",
        runs: [run(4, head)],
        receipts: new Map([[4, receipt(4, head, oldHead)]]),
      },
      {
        reason: "fork_ci_invalid_receipt",
        runs: [run(5, head)],
        receipts: new Map([[5, receipt(999, head, repo.base)]]),
      },
      { reason: "fork_ci_invalid_receipt", runs: [run(6, head)], receipts: new Map([[6, { verdict: "pass" }]]) },
    ];
    for (const fixture of cases) {
      const fake = fakeGitHub({ head, base: repo.base, ...fixture });
      const verify = await cli(["verify-fork-ci", "--head", head, "--base-ref", "main"], repo, fake.api);
      expect(verify.code, fixture.reason).toBe(1);
      expect(verify.result()).toMatchObject({
        verdict: "fail",
        reason: fixture.reason,
        headSha: head,
        baseSha: repo.base,
      });
      const publish = await cli(publication("open", head, false), repo, fake.api);
      expect(publish.code, fixture.reason).toBe(1);
      expect(publish.result().reason).toBe(fixture.reason);
      expect(fake.mutations).toEqual([]);
      expect(repo.remoteRef("feat/candidate")).toBe(head);
    }
  });

  test("exact trusted dispatch permits verify and publication dry runs for a separate input head", async () => {
    const repo = isolatedRepo();
    const dispatchRef = repo.commit("Workflow dispatch ref");
    const head = repo.commit("Candidate");
    const commits = new Map([
      [dispatchRef, { author: CASEY, committer: CASEY }],
      [head, { author: CASEY, committer: CASEY }],
    ]);
    const pass = run(51, dispatchRef, "completed", "success", `Upstream Commit Identity (${head} @ main)`);
    const unrelated = run(50, dispatchRef, "completed", "success", `Upstream Commit Identity (${dispatchRef} @ main)`);
    const fake = fakeGitHub({
      head,
      base: repo.base,
      workflowTip: dispatchRef,
      runs: [unrelated, pass],
      commits,
      receipts: new Map([[51, receipt(51, head, repo.base)]]),
    });
    const out = join(repo.root, "verified.json");
    const verify = await cli(
      ["verify-fork-ci", "--head", head, "--base-ref", "main", "--json-out", out],
      repo,
      fake.api,
    );
    expect(verify.code).toBe(0);
    expect(fake.calls.some((path) => path.includes("/runs/50/artifacts"))).toBe(false);
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({
      verdict: "pass",
      matchedRunId: 51,
      matchedRunUrl: pass.html_url,
    });
    for (const action of ["open", "update"] as const) {
      const dry = await cli(publication(action, head), repo, fake.api);
      expect(dry.code, dry.err.join("\n")).toBe(0);
      expect(dry.result()).toMatchObject({ verdict: "pass", matchedRunId: 51, headSha: head, baseSha: repo.base });
    }
    expect(fake.mutations).toEqual([]);
    expect(repo.remoteRef("feat/candidate")).toBe("");

    for (const [status, conclusion, expected] of [
      ["in_progress", null, "fork_ci_pending"],
      ["completed", "failure", "fork_ci_failed"],
    ] as const) {
      const dispatchState = fakeGitHub({
        head,
        base: repo.base,
        workflowTip: dispatchRef,
        runs: [run(52, dispatchRef, status, conclusion, `Upstream Commit Identity (${head} @ main)`)],
      });
      const res = await cli(["verify-fork-ci", "--head", head, "--base-ref", "main"], repo, dispatchState.api);
      expect(res.code).toBe(1);
      expect(res.result().reason).toBe(expected);
    }
  });

  test("a passing receipt cannot override local identity violations", async () => {
    const repo = isolatedRepo();
    const head = repo.commit("Unlinked committer", HUMAN, UNLINKED_BOT);
    const fake = fakeGitHub({
      head,
      base: repo.base,
      runs: [run(43, head)],
      receipts: new Map([[43, receipt(43, head, repo.base)]]),
      commits: new Map([[head, { author: CASEY, committer: null }]]),
    });
    const result = await cli(publication("update", head), repo, fake.api);
    expect(result.code).toBe(1);
    expect(result.err.join("\n")).toContain("unlinked_github_account");
    expect(result.result().reason).toBe("local_validation_failed");
  });

  test("live publication opens only the fork branch pointing at the verified SHA", async () => {
    const repo = isolatedRepo();
    const head = repo.commit("Published candidate");
    const fake = fakeGitHub({
      head,
      base: repo.base,
      runs: [run(44, head)],
      receipts: new Map([[44, receipt(44, head, repo.base)]]),
      commits: new Map([[head, { author: CASEY, committer: CASEY }]]),
    });
    const bodyFile = join(repo.root, "body.md");
    writeFileSync(bodyFile, "Candidate detail");
    const opened = await cli(
      [...publication("open", head, false), "--title", "Candidate", "--body-file", bodyFile],
      repo,
      fake.api,
    );
    expect(opened.code, opened.err.join("\n")).toBe(0);
    expect(fake.mutations).toEqual([
      { upstreamRepo: UPSTREAM, base: "main", head: "Clauber:feat/candidate", title: "Candidate", bodyFile },
    ]);

    const advanced = repo.commit("Commit after verification");
    const movedHead = fakeGitHub({
      head: advanced,
      base: repo.base,
      runs: [run(44, head)],
      receipts: new Map([[44, receipt(44, head, repo.base)]]),
      commits: new Map([[head, { author: CASEY, committer: CASEY }]]),
    });
    const denied = await cli(
      [...publication("open", head, false), "--title", "Candidate", "--body-file", bodyFile],
      repo,
      movedHead.api,
    );
    expect(denied.code).toBe(1);
    expect(denied.result().reason).toBe("fork_ci_stale_head");
    expect(movedHead.mutations).toEqual([]);
  });
});

test("verify and publish reject receipts from push, pull request, branch, and wrong workflow runs", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Candidate");
  const good = run(80, head);
  for (const run of [
    { ...good, event: "push" },
    { ...good, event: "pull_request" },
    { ...good, head_branch: "inspection" },
    { ...good, path: ".github/workflows/other.yml" },
  ]) {
    const fake = fakeGitHub({
      head,
      base: repo.base,
      runs: [run],
      receipts: new Map([[run.id, receipt(run.id, head, repo.base)]]),
    });
    const verify = await cli(["verify-fork-ci", "--head", head, "--base-ref", "main"], repo, fake.api);
    expect(verify.code, verify.err.join("\n")).toBe(1);
    expect(verify.result().reason).toBe("fork_ci_untrusted_workflow");
    for (const action of ["open", "update"] as const) {
      const publish = await cli(publication(action, head, false), repo, fake.api);
      expect(publish.code, publish.err.join("\n")).toBe(1);
      expect(publish.result().reason).toBe("fork_ci_untrusted_workflow");
    }
    expect(fake.mutations).toEqual([]);
    expect(fake.calls.every((path) => !path.includes("/artifacts"))).toBe(true);
  }
});

test("matching run and commit metadata must name both repositories", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Candidate");
  const passingRun = run(81, head);
  const exact = receipt(passingRun.id, head, repo.base);
  for (const invalid of [
    { ...exact, forkRepo: "example/fork" },
    { ...exact, upstreamRepo: "example/upstream" },
    { ...exact, schemaVersion: 2 },
    { ...exact, verdict: "fail" },
  ]) {
    const fake = fakeGitHub({
      head,
      base: repo.base,
      runs: [passingRun],
      receipts: new Map([[passingRun.id, invalid]]),
    });
    expect((await cli(["verify-fork-ci", "--head", head, "--base-ref", "main"], repo, fake.api)).result().reason).toBe(
      "fork_ci_invalid_receipt",
    );
    expect((await cli(publication("open", head), repo, fake.api)).result().reason).toBe("fork_ci_invalid_receipt");
  }
});

test("verify requires a revision on the trusted branch even when the run names that branch", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Candidate");
  const offBranchRun = run(82, head);
  const fake = fakeGitHub({
    head,
    base: repo.base,
    runs: [offBranchRun],
    workflowTip: repo.base,
    compareStatus: "behind",
    receipts: new Map([[offBranchRun.id, receipt(offBranchRun.id, head, repo.base)]]),
  });
  const result = await cli(["verify-fork-ci", "--head", head, "--base-ref", "main"], repo, fake.api);
  expect(result.code, result.err.join("\n")).toBe(1);
  expect(result.result().reason).toBe("fork_ci_untrusted_workflow");
  expect((await cli(publication("update", head), repo, fake.api)).result().reason).toBe("fork_ci_untrusted_workflow");
});

test("verify can explicitly inspect a dispatch branch while publish rejects that option", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Candidate");
  const inspection = { ...run(83, head), head_branch: "inspection" };
  const fake = fakeGitHub({
    head,
    base: repo.base,
    runs: [inspection],
    receipts: new Map([[inspection.id, receipt(inspection.id, head, repo.base)]]),
  });
  const flag = ["--trusted-workflow-branch", "inspection"];
  const verified = await cli(["verify-fork-ci", "--head", head, "--base-ref", "main", ...flag], repo, fake.api);
  expect(verified.code, verified.err.join("\n")).toBe(0);
  expect((await cli([...publication("update", head), ...flag], repo, fake.api)).code).toBe(2);
});

test("rebased publication uses a remote SHA lease and refuses a concurrent update", async () => {
  const repo = isolatedRepo();
  const original = repo.commit("Published head");
  repo.git(["push", "origin", "HEAD:refs/heads/feat/candidate"]);
  const concurrent = repo.commit("Concurrent fork update");
  repo.git(["switch", "-c", "rebased", repo.base]);
  const head = repo.commit("Rebased candidate");
  const fake = fakeGitHub({
    head,
    base: repo.base,
    remoteHead: original,
    runs: [run(84, head)],
    receipts: new Map([[84, receipt(84, head, repo.base)]]),
    commits: new Map([[head, { author: CASEY, committer: CASEY }]]),
  });

  const result = await cli(publication("update", head, false), repo, fake.api);
  expect(result.code, result.err.join("\n")).toBe(0);
  expect(repo.remoteRef("feat/candidate")).toBe(head);

  repo.git(["push", "--force", "origin", `${concurrent}:refs/heads/feat/candidate`]);
  const stale = await cli(publication("update", head, false), repo, fake.api);
  expect(stale.code).toBe(2);
  expect(stale.err.join("\n")).toContain("could not push");
  expect(repo.remoteRef("feat/candidate")).toBe(concurrent);
  expect(repo.git(["rev-parse", "HEAD"])).toBe(head);
});

test("verified update pushes normally when the fork branch has no remote SHA", async () => {
  const repo = isolatedRepo();
  const head = repo.commit("Candidate");
  const fake = fakeGitHub({
    head,
    base: repo.base,
    noRemoteHead: true,
    runs: [run(85, head)],
    receipts: new Map([[85, receipt(85, head, repo.base)]]),
    commits: new Map([[head, { author: CASEY, committer: CASEY }]]),
  });
  const result = await cli(publication("update", head, false), repo, fake.api);
  expect(result.code, result.err.join("\n")).toBe(0);
  expect(repo.remoteRef("feat/candidate")).toBe(head);
});

test("GitHub artifact download uses gh for the selected run and removes the temporary directory", async () => {
  const repo = isolatedRepo();
  const argsFile = join(repo.root, "download-args");
  writeFileSync(
    join(repo.root, "gh"),
    [
      "#!/bin/sh",
      'printf "%s\\n" "$@" > "$FIXTURE_ARGS"',
      'test "$FIXTURE_FAIL" = 1 && exit 1',
      `printf '%s' '{"verdict":"pass"}' > "$9/${ARTIFACT}.json"`,
    ].join("\n"),
    { mode: 0o755 },
  );
  const env = { PATH: `${repo.root}:${process.env.PATH}`, GH_TOKEN: "fixture-token", FIXTURE_ARGS: argsFile };
  const github = realGitHub(env);
  expect(await github.downloadArtifact(FORK, 86, ARTIFACT)).toEqual({ verdict: "pass" });
  const args = readFileSync(argsFile, "utf8").trimEnd().split("\n");
  expect(args.slice(0, -1)).toEqual(["run", "download", "86", "--repo", FORK, "--name", ARTIFACT, "--dir"]);
  expect(existsSync(args[8] ?? "")).toBe(false);

  const failing = realGitHub({ ...env, FIXTURE_FAIL: "1" });
  await expect(failing.downloadArtifact(FORK, 86, ARTIFACT)).rejects.toThrow("could not download");
  const failedDirectory = readFileSync(argsFile, "utf8").trimEnd().split("\n").at(-1);
  expect(existsSync(failedDirectory ?? "")).toBe(false);
});
