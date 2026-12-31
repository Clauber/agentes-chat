import { createValidator } from "./identity";
import { openUpstreamPulls, remoteMatchesRepo } from "./push";
import {
  ARTIFACT,
  array,
  branchName,
  type CommitRange,
  type GateFailure,
  type GitAdapter,
  type GitHubAdapter,
  githubPath,
  isCommitSha,
  nonempty,
  object,
  type PublicationGateResult,
  positiveId,
  query,
  type Repositories,
  sameRepo,
  shaOf,
  type ValidationReport,
  WORKFLOW,
} from "./types";

type WorkflowRun = {
  id: number;
  url: string;
  status: string;
  conclusion: unknown;
  headSha: string;
  displayTitle: string;
  trustedDispatch: boolean;
};
type ReceiptCheck = "pass" | "fork_ci_stale_head" | "fork_ci_stale_base" | "fork_ci_invalid_receipt";

function checkForkCiReceipt(raw: unknown, runId: number, range: CommitRange): ReceiptCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "fork_ci_invalid_receipt";
  const {
    schemaVersion,
    verdict,
    mode,
    runId: receiptRun,
    forkRepo,
    upstreamRepo,
    headSha,
    baseSha,
  } = object(raw, "Fork CI receipt");
  if (
    schemaVersion !== 1 ||
    verdict !== "pass" ||
    mode !== "fork-ci" ||
    receiptRun !== runId ||
    typeof forkRepo !== "string" ||
    !sameRepo(forkRepo, range.forkRepo) ||
    typeof upstreamRepo !== "string" ||
    !sameRepo(upstreamRepo, range.upstreamRepo) ||
    !isCommitSha(headSha) ||
    !isCommitSha(baseSha)
  )
    return "fork_ci_invalid_receipt";
  if (headSha !== range.headSha) return "fork_ci_stale_head";
  if (baseSha !== range.baseSha) return "fork_ci_stale_base";
  return "pass";
}

const GATE_DETAILS: Record<GateFailure, string> = {
  fork_ci_missing:
    "Dispatch Upstream Commit Identity on the fork's default branch for the exact head and upstream base.",
  fork_ci_untrusted_workflow: "Fork CI evidence must come from a manual dispatch of the trusted workflow branch.",
  fork_ci_failed: "Open the failed Fork CI run, correct the reported identities, and run Fork CI again.",
  fork_ci_pending: "Wait for Fork CI to finish for this head, then retry.",
  fork_ci_stale_head: "Fork CI evidence is for another head. Run it again for this head.",
  fork_ci_stale_base: "The upstream base differs from the Fork CI receipt. Run Fork CI against the current base.",
  fork_ci_invalid_receipt: "The passing Fork CI run has no usable identity receipt. Run the workflow again.",
  local_validation_failed: "Correct the identities reported by local validation before publishing.",
  ref_resolution_failed: "Resolve the exact fork head and upstream base before publishing.",
};

function passGate({ forkRepo, upstreamRepo, headSha, baseSha }: CommitRange, run: WorkflowRun): PublicationGateResult {
  return {
    verdict: "pass",
    forkRepo,
    upstreamRepo,
    headSha,
    baseSha,
    matchedRunId: run.id,
    matchedRunUrl: run.url,
    detail: "Fork CI passed for the exact head and base.",
  };
}

function failGate(
  { forkRepo, upstreamRepo, headSha, baseSha }: CommitRange,
  reason: GateFailure,
  run?: WorkflowRun,
  detail = GATE_DETAILS[reason],
): PublicationGateResult {
  const result = { verdict: "fail" as const, forkRepo, upstreamRepo, headSha, baseSha, reason, detail };
  return run ? { ...result, matchedRunId: run.id, matchedRunUrl: run.url } : result;
}

async function workflowRuns(api: GitHubAdapter, endpoint: string, branch: string, filters: Record<string, string>) {
  const payload = await api.json(query(endpoint, { per_page: "100", ...filters }), [404]);
  if (payload === undefined) return [];
  return array(object(payload, "workflow runs response").workflow_runs, "workflow runs").map((raw): WorkflowRun => {
    const run = object(raw, "workflow run");
    return {
      id: positiveId(run.id, "workflow run ID"),
      url: nonempty(run.html_url, "workflow run URL"),
      status: nonempty(run.status, "workflow status"),
      conclusion: run.conclusion,
      trustedDispatch:
        run.event === "workflow_dispatch" && run.head_branch === branch && run.path === `.github/workflows/${WORKFLOW}`,
      displayTitle: typeof run.display_title === "string" ? run.display_title : "",
      headSha: shaOf(run.head_sha, "workflow run head"),
    };
  });
}

function titleTargetSha(title: string): string | undefined {
  return /\b([a-f0-9]{40})\b/i.exec(title)?.[1]?.toLowerCase();
}

async function runReceipt(api: GitHubAdapter, repo: string, run: WorkflowRun): Promise<unknown> {
  const listing = await api.json(
    query(githubPath(repo, `actions/runs/${run.id}/artifacts`), { name: ARTIFACT, per_page: "100" }),
  );
  const artifacts = array(object(listing, "workflow artifacts response").artifacts, "workflow artifacts")
    .map((artifact) => object(artifact, "workflow artifact"))
    .filter((artifact) => artifact.name === ARTIFACT && artifact.expired === false);
  if (artifacts.length === 1) return api.downloadArtifact(repo, run.id, ARTIFACT);
}

export async function verifyForkCi(
  api: GitHubAdapter,
  range: CommitRange,
  trustedWorkflowBranch?: string,
): Promise<PublicationGateResult> {
  const { forkRepo, headSha } = range;
  const branch =
    trustedWorkflowBranch ??
    nonempty(object(await api.json(`/repos/${forkRepo}`), "fork repository").default_branch, "fork default branch");
  const endpoint = githubPath(forkRepo, `actions/workflows/${WORKFLOW}/runs`);
  const exact = await workflowRuns(api, endpoint, branch, { head_sha: headSha });
  // A dispatch validates the input head, which can differ from GitHub's workflow revision.
  const dispatched = await workflowRuns(api, endpoint, branch, {
    event: "workflow_dispatch",
    branch,
  });
  const runs = new Map([...exact, ...dispatched].map((run) => [run.id, run]));
  let branchHead: Promise<string | undefined> | undefined;

  async function trustedRevision(run: WorkflowRun) {
    branchHead ??= getBranchHeadSha(api, forkRepo, branch);
    const tip = await branchHead;
    if (!tip) return false;
    if (tip === run.headSha) return true;
    // GitHub's run branch name alone does not distinguish a branch from a namesake tag.
    const comparison = await api.json(githubPath(forkRepo, `compare/${run.headSha}...${tip}`), [404]);
    return comparison !== undefined && object(comparison, "workflow revision comparison").status === "ahead";
  }

  let untrusted: WorkflowRun | undefined;
  let failure: PublicationGateResult | undefined;
  let staleHead: WorkflowRun | undefined;
  for (const run of runs.values()) {
    const titleSha = titleTargetSha(run.displayTitle);
    const targetsHead = run.headSha === headSha || titleSha === headSha;
    if (!run.trustedDispatch) {
      if (targetsHead) untrusted ??= run;
      continue;
    }
    if (run.status !== "completed" || run.conclusion !== "success") {
      if (targetsHead) {
        failure ??= failGate(range, run.status === "completed" ? "fork_ci_failed" : "fork_ci_pending", run);
      }
      continue;
    }
    if (titleSha && titleSha !== headSha) {
      staleHead ??= run;
      continue;
    }

    const receipt = checkForkCiReceipt(await runReceipt(api, forkRepo, run), run.id, range);
    if (receipt === "pass") {
      if (await trustedRevision(run)) return passGate(range, run);
      untrusted ??= run;
    } else if (receipt === "fork_ci_stale_base" || (targetsHead && receipt === "fork_ci_invalid_receipt")) {
      failure ??= failGate(range, receipt, run);
    } else if (receipt === "fork_ci_stale_head") {
      staleHead ??= run;
    }
  }
  if (failure) return failure;
  if (untrusted) return failGate(range, "fork_ci_untrusted_workflow", untrusted);
  return staleHead ? failGate(range, "fork_ci_stale_head", staleHead) : failGate(range, "fork_ci_missing");
}

export async function getBranchHeadSha(api: GitHubAdapter, repo: string, branch: string): Promise<string | undefined> {
  const path = githubPath(repo, `git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  const raw = await api.json(path, [404]);
  if (raw === undefined) return undefined;
  const ref = object(raw, "GitHub branch");
  if (ref.ref !== `refs/heads/${branch}`) throw new Error("GitHub returned a different branch than requested");
  const target = object(ref.object, "GitHub branch target");
  if (target.type !== "commit") throw new Error("GitHub branch did not resolve to a commit");
  return shaOf(target.sha, "GitHub branch SHA");
}

export async function publicationRange(
  git: GitAdapter,
  api: GitHubAdapter,
  repos: Repositories,
  head: string,
  baseRef: string,
  explicitBaseSha?: string,
): Promise<CommitRange> {
  const headSha =
    git.resolveCommit(head) ??
    (isCommitSha(head) ? head : await getBranchHeadSha(api, repos.forkRepo, branchName(head)));
  if (!headSha) throw new Error(`Cannot resolve fork head ${head} in ${repos.forkRepo}.`);
  const baseSha = explicitBaseSha ?? (await getBranchHeadSha(api, repos.upstreamRepo, baseRef));
  if (!baseSha) throw new Error(`Cannot resolve upstream base ${baseRef} in ${repos.upstreamRepo}.`);
  return { ...repos, headSha, baseSha, baseRef };
}

type PublicationOptions = {
  range: CommitRange;
  dryRun: boolean;
  branch?: string;
} & ({ action: "open"; title?: string; bodyFile?: string } | { action: "update" });

export async function publishPr(
  git: GitAdapter,
  api: GitHubAdapter,
  options: PublicationOptions,
  reportFailure: (report: ValidationReport) => void,
): Promise<PublicationGateResult> {
  const { range, branch } = options;
  const { forkRepo, upstreamRepo, baseRef, baseSha, headSha } = range;
  const evidence = await verifyForkCi(api, range);
  if (evidence.verdict === "fail") return evidence;

  const localHead = git.resolveCommit(headSha);
  if (localHead && git.resolveCommit(baseSha)) {
    const report = await createValidator(git, api, range, "cli")(range);
    if (report.verdict === "fail") {
      reportFailure(report);
      return failGate(range, "local_validation_failed");
    }
  }
  if (options.dryRun) return evidence;

  if (!branch) throw new Error("Specify --pr-branch when --head is a SHA or is not a local branch name.");
  if ((await getBranchHeadSha(api, upstreamRepo, baseRef)) !== baseSha) return failGate(range, "fork_ci_stale_base");

  if (options.action === "open") {
    const title = nonempty(options.title, "--title");
    const bodyFile = nonempty(options.bodyFile, "--body-file");
    const remoteHead = await getBranchHeadSha(api, forkRepo, branch);
    if (remoteHead !== headSha) {
      return failGate(
        range,
        "fork_ci_stale_head",
        undefined,
        "The fork PR branch does not point to the verified head. Verify the exact published branch and retry.",
      );
    }
    api.createPullRequest({
      upstreamRepo,
      base: baseRef,
      head: `${forkRepo.split("/")[0]}:${branch}`,
      title,
      bodyFile,
    });
    return evidence;
  }

  if (!localHead) {
    return failGate(
      range,
      "ref_resolution_failed",
      undefined,
      "Fetch the verified head before updating the PR branch.",
    );
  }
  const pulls = await openUpstreamPulls(api, range, branch);
  if (!pulls.length || pulls.some((pr) => object(pr.base, "PR base").ref !== baseRef)) {
    return failGate(
      range,
      "ref_resolution_failed",
      undefined,
      "The fork branch must have an open upstream PR targeting the verified base and no PR targeting another base.",
    );
  }

  const expectedRemoteSha = await getBranchHeadSha(api, forkRepo, branch);
  const forkRemote = git.remotes("push").find(({ url }) => remoteMatchesRepo(url, forkRepo));
  git.push(forkRemote?.url ?? `https://github.com/${forkRepo}.git`, headSha, branch, baseSha, expectedRemoteSha);
  return evidence;
}
