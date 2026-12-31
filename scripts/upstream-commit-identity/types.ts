export const ZERO_OID = "0000000000000000000000000000000000000000";
export const FORK_REPO = "Clauber/agentes-chat";
export const UPSTREAM_REPO = "agentes-chat/agentes-chat";
export const WORKFLOW = "upstream-commit-identity.yml";
export const ARTIFACT = "upstream-commit-identity-result";
export const OID = /^[a-f0-9]{40}$/;
export const ROLES = ["author", "committer"] as const;

export type CommitIdentityRole = (typeof ROLES)[number];

export interface CommitRecord {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
}

export type Account = { id: number; login: string; type: string };

export type ResolvedAccount =
  | (Account & { status: "verified" })
  | { status: "unlinked"; reason: string }
  | { status: "unknown"; reason: string };

export interface UpstreamClaPolicy {
  signaturesBranch: string;
  signaturesPath: string;
  forkAllowlistLogins: ReadonlySet<string>;
  signedLoginsById: ReadonlyMap<number, string>;
}

export type IdentityFailureReason =
  | "bot_identity"
  | "unlinked_github_account"
  | "unknown_account_mapping"
  | "cla_not_signed";

export interface IdentityViolation {
  sha: string;
  isMergeCommit: boolean;
  role: CommitIdentityRole;
  name: string;
  email: string;
  accountLogin?: string;
  accountId?: number;
  reason: IdentityFailureReason;
  detail: string;
}

export type Repositories = { forkRepo: string; upstreamRepo: string };
export type GitRange = { baseRef: string; baseSha: string; headSha: string };
export type CommitRange = Repositories & GitRange;
export type Mode = "pre-push" | "fork-ci" | "cli";

export interface ValidationReport extends CommitRange {
  schemaVersion: 1;
  verdict: "pass" | "fail";
  mode: Mode;
  checkedCommitCount: number;
  checkedCommits: string[];
  violations: IdentityViolation[];
  policy: {
    signaturesBranch: string;
    signaturesPath: string;
    signedCount: number;
    forkAllowlist: string[];
  };
  runId?: number;
  evaluatedAt: string;
}

export type GateFailure =
  | "fork_ci_missing"
  | "fork_ci_failed"
  | "fork_ci_pending"
  | "fork_ci_stale_head"
  | "fork_ci_stale_base"
  | "fork_ci_invalid_receipt"
  | "local_validation_failed"
  | "ref_resolution_failed"
  | "fork_ci_untrusted_workflow";

type GateRange = Repositories & Pick<GitRange, "headSha" | "baseSha">;
type MatchedRun = { matchedRunId: number; matchedRunUrl: string };
export type PublicationGateResult = GateRange & { detail: string } & (
    | ({ verdict: "pass" } & MatchedRun)
    | ({ verdict: "fail"; reason: GateFailure } & (MatchedRun | { matchedRunId?: never; matchedRunUrl?: never }))
  );

export interface GitAdapter {
  resolveCommit(ref: string): string | undefined;
  currentBranch(): string | undefined;
  listCommits(baseSha: string, headSha: string): CommitRecord[];
  config(key: string): string | undefined;
  remotes(direction: "fetch" | "push"): { name: string; url: string }[];
  push(remote: string, headSha: string, branch: string, baseSha: string, expectedRemoteSha?: string): void;
}

type PullRequest = { upstreamRepo: string; base: string; head: string; title: string; bodyFile: string };
export interface GitHubAdapter {
  json(path: string, allowedStatuses?: readonly number[], allowAnonymous?: boolean): Promise<unknown>;
  downloadArtifact(repo: string, runId: number, artifactName: string): Promise<unknown>;
  createPullRequest(pr: PullRequest): void;
}

export type PushRef = { localRef: string; localSha: string; remoteRef: string; remoteSha: string };

const REPO = /^[a-z0-9-]+\/[a-z0-9_.-]+$/i;

export function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

export function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value;
}

export function nonempty(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.length) throw new Error(`Invalid ${label}`);
  return value;
}

export function positiveId(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error(`Invalid ${label}`);
  return value;
}

export function isCommitSha(value: unknown): value is string {
  return typeof value === "string" && OID.test(value) && value !== ZERO_OID;
}

export function shaOf(value: unknown, label: string): string {
  if (!isCommitSha(value)) throw new Error(`Invalid ${label}`);
  return value;
}

export function isRepoName(value: string): boolean {
  return REPO.test(value) && !value.endsWith("/.") && !value.endsWith("/..");
}

export function repoName(value: string): string {
  if (!isRepoName(value)) {
    throw new Error("Expected a GitHub owner/repository");
  }
  return value;
}

export function sameRepo(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function query(path: string, fields: Record<string, string>): string {
  return `${path}?${new URLSearchParams(fields)}`;
}

export function githubPath(repo: string, path: string): string {
  return `/repos/${repo}/${path}`;
}

export function branchName(ref: string): string {
  const branch = ref.replace(/^refs\/heads\//, "");
  if (
    !branch ||
    branch.startsWith("-") ||
    branch === "@" ||
    branch.includes("..") ||
    /[\0-\x20\x7f]/.test(branch) ||
    /[~^:?*[\\]/.test(branch) ||
    branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"))
  ) {
    throw new Error(`Invalid Git branch name ${JSON.stringify(ref)}`);
  }
  return branch;
}
