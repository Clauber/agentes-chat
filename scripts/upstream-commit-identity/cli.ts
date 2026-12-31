import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { localGit, realGitHub } from "./adapters";
import { publicationRange, publishPr, verifyForkCi } from "./fork-ci";
import { createValidator } from "./identity";
import { installHook, parsePushRefs, resolveUpstreamBase, validatePush } from "./push";
import {
  branchName,
  FORK_REPO,
  type GitAdapter,
  type GitHubAdapter,
  nonempty,
  OID,
  type PublicationGateResult,
  positiveId,
  repoName,
  sameRepo,
  shaOf,
  UPSTREAM_REPO,
  type ValidationReport,
} from "./types";

type CliDependencies = {
  git?: GitAdapter;
  github?: GitHubAdapter;
  env?: NodeJS.ProcessEnv;
  readStdin?: () => Promise<string>;
  output?: (line: string) => void;
  failure?: (line: string) => void;
};

const HELP = [
  "Usage: bun scripts/upstream-commit-identity.ts <command> [options]",
  "  install-hook [--repo-dir <path>]",
  "  pre-push <remote-name> <remote-url> [--base-ref <ref>]",
  "  validate [--mode pre-push|fork-ci|cli] [--base-ref <ref>] [--base-sha <sha>] [--head <ref>] [--run-id <id>] [--json-out <path>]",
  "  verify-fork-ci --head <ref> --base-ref <branch> [--base-sha <sha>] [--trusted-workflow-branch <branch>] [--json-out <path>]",
  "  publish-pr --action open|update --head <ref> --base <branch> [--pr-branch <branch>] [--title <title>] [--body-file <path>] [--dry-run]",
  "  validate, verify-fork-ci, and publish-pr also accept --fork-repo and --upstream-repo.",
].join("\n");

type CliContext = Required<CliDependencies>;

const shared = { "fork-repo": { type: "string" }, "upstream-repo": { type: "string" } } as const;
const rangeOptions = {
  "base-ref": { type: "string" },
  "base-sha": { type: "string" },
  head: { type: "string" },
  "json-out": { type: "string" },
} as const;

function repositories(values: { "fork-repo"?: string; "upstream-repo"?: string }) {
  const forkRepo = repoName(values["fork-repo"] ?? FORK_REPO);
  const upstreamRepo = repoName(values["upstream-repo"] ?? UPSTREAM_REPO);
  if (sameRepo(forkRepo, upstreamRepo)) throw new Error("Expected distinct fork and upstream repositories");
  return { forkRepo, upstreamRepo };
}

function writeJson(result: ValidationReport | PublicationGateResult, output: CliContext["output"], out?: string) {
  const content = JSON.stringify(result, null, 2);
  if (out) writeFileSync(out, `${content}\n`);
  else output(content);
  return result.verdict === "pass" ? 0 : 1;
}

function printReport(report: ValidationReport, output: CliContext["output"], failure: CliContext["failure"]) {
  output(
    `Upstream commit identity ${report.verdict}: ${report.checkedCommitCount} commits in ${report.baseSha}..${report.headSha}`,
  );
  for (const violation of report.violations) {
    const account = violation.accountLogin ? ` (${violation.accountLogin}, ID ${violation.accountId})` : "";
    const merge = violation.isMergeCommit ? "merge " : "";
    const name = JSON.stringify(violation.name);
    const email = JSON.stringify(violation.email).slice(1, -1);
    failure(
      `${violation.sha} ${merge}${violation.role} ${name} <${email}>${account}: ${violation.reason}. ${violation.detail}`,
    );
  }
}

async function handlePublishPr(args: string[], context: CliContext) {
  const { values } = parseArgs({
    args,
    options: {
      ...shared,
      head: { type: "string" },
      base: { type: "string" },
      action: { type: "string" },
      "pr-branch": { type: "string" },
      title: { type: "string" },
      "body-file": { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });
  const action = values.action;
  if (action !== "open" && action !== "update") throw new Error("--action must be open or update");
  const head = nonempty(values.head, "--head");
  const base = branchName(nonempty(values.base, "--base"));
  const range = await publicationRange(context.git, context.github, repositories(values), head, base);
  const inferredBranch = OID.test(head) || head === "HEAD" || head.startsWith("refs/remotes/") ? undefined : head;
  const branch = values["pr-branch"] ?? inferredBranch;
  const options: Parameters<typeof publishPr>[2] = {
    range,
    branch: branch === undefined ? undefined : branchName(branch),
    dryRun: values["dry-run"] ?? false,
    title: values.title,
    bodyFile: values["body-file"],
    action,
  };
  const result = await publishPr(context.git, context.github, options, (report) =>
    printReport(report, context.failure, context.failure),
  );
  return writeJson(result, context.output);
}

const commands = {
  async "install-hook"(args, { output }) {
    const { values } = parseArgs({ args, options: { "repo-dir": { type: "string" } } });
    output(`Installed ${await installHook(values["repo-dir"] ?? process.cwd())}`);
    return 0;
  },

  async "pre-push"(args, { git, github, env, readStdin, output, failure }) {
    const { values, positionals } = parseArgs({
      args,
      options: { "base-ref": { type: "string" } },
      allowPositionals: true,
    });
    const [remoteName, remoteUrl] = positionals;
    if (!remoteName || !remoteUrl || positionals.length !== 2)
      throw new Error("pre-push expects a remote name and URL");
    const updates = parsePushRefs(await readStdin());
    const reports = await validatePush(
      git,
      github,
      repositories({}),
      remoteUrl,
      updates,
      values["base-ref"] ?? env.UPSTREAM_IDENTITY_BASE_REF,
    );
    for (const report of reports) printReport(report, output, failure);
    return reports.some((report) => report.verdict === "fail") ? 1 : 0;
  },

  async validate(args, { git, github, env, output, failure }) {
    const { values } = parseArgs({
      args,
      options: { ...shared, ...rangeOptions, mode: { type: "string" }, "run-id": { type: "string" } },
    });
    const mode = values.mode ?? "cli";
    if (mode !== "cli" && mode !== "fork-ci" && mode !== "pre-push") throw new Error("Unknown validation mode");
    const repos = repositories(values);
    const head = values.head ?? "HEAD";
    const headSha = git.resolveCommit(head);
    if (!headSha) throw new Error(`Cannot resolve Git head ${head}`);

    const base = values["base-ref"];
    const baseSha = values["base-sha"];
    const range =
      baseSha === undefined
        ? resolveUpstreamBase(git, repos.upstreamRepo, base ?? env.UPSTREAM_IDENTITY_BASE_REF, git.currentBranch())
        : { baseRef: branchName(base ?? "main"), baseSha: shaOf(baseSha, "base SHA") };
    if (baseSha !== undefined && git.resolveCommit(range.baseSha) !== range.baseSha)
      throw new Error(`Cannot resolve Git base ${range.baseSha}`);
    const runId = values["run-id"] === undefined ? undefined : positiveId(Number(values["run-id"]), "run ID");
    const report = await createValidator(git, github, repos, mode)({ ...range, headSha }, runId);
    if (values["json-out"]) writeJson(report, output, values["json-out"]);
    printReport(report, output, failure);
    return report.verdict === "pass" ? 0 : 1;
  },

  async "verify-fork-ci"(args, { git, github, output }) {
    const { values } = parseArgs({
      args,
      options: { ...shared, ...rangeOptions, "trusted-workflow-branch": { type: "string" } },
    });
    const base = branchName(nonempty(values["base-ref"], "--base-ref"));
    const head = nonempty(values.head, "--head");
    const baseSha = values["base-sha"] === undefined ? undefined : shaOf(values["base-sha"], "base SHA");
    const branch = values["trusted-workflow-branch"];
    const range = await publicationRange(git, github, repositories(values), head, base, baseSha);
    return writeJson(
      await verifyForkCi(github, range, branch === undefined ? undefined : branchName(branch)),
      output,
      values["json-out"],
    );
  },

  "publish-pr": handlePublishPr,
} satisfies Record<string, (args: string[], context: CliContext) => Promise<number>>;

export async function runCli(argv: string[], dependencies: CliDependencies = {}): Promise<number> {
  const output = dependencies.output ?? console.log;
  const failure = dependencies.failure ?? console.error;
  const env = dependencies.env ?? process.env;
  const [command, ...args] = argv;
  try {
    if (command === undefined || command === "--help" || args.includes("--help")) {
      output(HELP);
      return 0;
    }
    if (!Object.hasOwn(commands, command)) throw new Error("Unknown command. Run with --help.");
    return await commands[command as keyof typeof commands](args, {
      git: dependencies.git ?? localGit(),
      github: dependencies.github ?? realGitHub(env),
      env,
      readStdin: dependencies.readStdin ?? (() => Bun.stdin.text()),
      output,
      failure,
    });
  } catch (error) {
    failure(`Upstream commit identity could not complete: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}
