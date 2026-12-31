import {
  type Account,
  array,
  type CommitIdentityRole,
  type CommitRecord,
  type GitAdapter,
  type GitHubAdapter,
  type GitRange,
  githubPath,
  type IdentityFailureReason,
  type IdentityViolation,
  type Mode,
  nonempty,
  object,
  positiveId,
  query,
  type Repositories,
  type ResolvedAccount,
  ROLES,
  type UpstreamClaPolicy,
  type ValidationReport,
} from "./types";

const CLA_PATH = ".github/workflows/cla.yml";
const LOGIN = /^[a-z0-9-]+(?:\[bot\])?$/i;

export function parseClaWorkflow(
  workflow: string,
): Pick<UpstreamClaPolicy, "signaturesBranch" | "signaturesPath" | "forkAllowlistLogins"> {
  const jobs = object(object(Bun.YAML.parse(workflow), "CLA workflow").jobs, "CLA jobs");
  const claSteps = Object.values(jobs)
    .flatMap((job) => {
      const steps = object(job, "CLA job").steps ?? [];
      return array(steps, "CLA steps").map((step) => object(step, "CLA step"));
    })
    .filter((step) => typeof step.uses === "string" && /^contributor-assistant\/github-action@/i.test(step.uses));
  if (claSteps.length !== 1) throw new Error(`Expected one contributor-assistant step in ${CLA_PATH}`);
  const withInputs = object(claSteps[0]?.with, "CLA inputs");
  const signaturesPath = nonempty(withInputs["path-to-signatures"], "CLA signatures path");
  const signaturesBranch = nonempty(withInputs.branch, "CLA signatures branch");
  if (
    !signaturesPath.split("/").every((part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..") ||
    !/^[\w.-]+(?:\/[\w.-]+)*$/.test(signaturesBranch)
  ) {
    throw new Error("Expected a literal path and branch for CLA signatures");
  }
  if (typeof withInputs.allowlist !== "string") throw new Error("Invalid CLA allowlist");
  const forkAllowlistLogins = new Set(
    withInputs.allowlist
      .replace(/\x24\{\{[\s\S]*?\}\}/g, "")
      .split(",")
      .map((login) => login.trim().toLowerCase())
      .filter(Boolean),
  );
  for (const login of forkAllowlistLogins) {
    if (!LOGIN.test(login)) throw new Error("Invalid literal GitHub login in CLA allowlist");
  }
  return { signaturesBranch, signaturesPath, forkAllowlistLogins };
}

export function parseSignedContributors(signatures: string): ReadonlyMap<number, string> {
  const rows = array(object(JSON.parse(signatures), "CLA signature registry").signedContributors, "signedContributors");
  return new Map(
    rows.map((raw) => {
      const row = object(raw, "CLA signature");
      return [positiveId(row.id, "CLA signer ID"), nonempty(row.name, "CLA signer login")];
    }),
  );
}

async function repoFile(api: GitHubAdapter, repo: string, path: string, ref: string): Promise<string> {
  const file = object(await api.json(query(githubPath(repo, `contents/${path}`), { ref })), path);
  if (file.encoding !== "base64") throw new Error(`Expected base64 content for ${path}`);
  return Buffer.from(nonempty(file.content, path), "base64").toString("utf8");
}

export async function loadPolicy(
  api: GitHubAdapter,
  upstreamRepo: string,
  baseRef: string,
): Promise<UpstreamClaPolicy> {
  const settings = parseClaWorkflow(await repoFile(api, upstreamRepo, CLA_PATH, baseRef));
  const signedLoginsById = parseSignedContributors(
    await repoFile(api, upstreamRepo, settings.signaturesPath, settings.signaturesBranch),
  );
  return { ...settings, signedLoginsById };
}

function readAccount(raw: unknown): Account {
  const account = object(raw, "GitHub account");
  const login = nonempty(account.login, "GitHub login");
  if (!LOGIN.test(login)) throw new Error("Invalid GitHub login");
  return {
    id: positiveId(account.id, "GitHub account ID"),
    login,
    type: nonempty(account.type, "GitHub account type"),
  };
}

function attachedAccount(raw: unknown): ResolvedAccount {
  if (raw === null) return { status: "unlinked", reason: "GitHub attached no account to this email." };
  return { status: "verified", ...readAccount(raw) };
}

function emailOf(commit: CommitRecord, role: CommitIdentityRole): string {
  return role === "author" ? commit.authorEmail : commit.committerEmail;
}

const VIOLATION_DETAILS: Record<IdentityFailureReason, string> = {
  bot_identity:
    "Bot accounts cannot contribute fork PR commits. Ask the responsible human to review and take ownership of the change.",
  unlinked_github_account: "Use an email verified on the responsible contributor's GitHub account.",
  unknown_account_mapping:
    "Verify the email on GitHub, use the account's numeric GitHub noreply address, or supply a token with access to verified emails.",
  cla_not_signed: "Follow the upstream CLA signing instructions and retry after GitHub records the signature.",
};

export function evaluateIdentity(
  commit: CommitRecord,
  role: CommitIdentityRole,
  account: ResolvedAccount,
  policy: UpstreamClaPolicy,
): IdentityViolation | undefined {
  let reason: IdentityFailureReason;
  let webFlow = false;
  switch (account.status) {
    case "unlinked":
      reason = "unlinked_github_account";
      break;
    case "unknown":
      reason = "unknown_account_mapping";
      break;
    case "verified": {
      const login = account.login.toLowerCase();
      if (account.type === "Bot" || login.endsWith("[bot]")) reason = "bot_identity";
      else if (login === "web-flow") {
        reason = "cla_not_signed";
        webFlow = true;
      } else if (policy.signedLoginsById.has(account.id) || policy.forkAllowlistLogins.has(login)) return undefined;
      else reason = "cla_not_signed";
      break;
    }
  }
  const detail = webFlow
    ? "GitHub Web UI commits use the unsigned web-flow committer. Recreate the commit locally with eligible author and committer identities."
    : (account.status === "verified" ? "" : `${account.reason} `) + VIOLATION_DETAILS[reason];
  return {
    sha: commit.sha,
    isMergeCommit: commit.parents.length > 1,
    role,
    name: role === "author" ? commit.authorName : commit.committerName,
    email: emailOf(commit, role),
    ...(account.status === "verified" ? { accountLogin: account.login, accountId: account.id } : {}),
    reason,
    detail,
  };
}

async function searchByEmail(api: GitHubAdapter, repos: Repositories, email: string): Promise<ResolvedAccount> {
  for (const role of ROLES) {
    for (const repo of [repos.upstreamRepo, repos.forkRepo]) {
      const result = object(
        await api.json(
          query("/search/commits", {
            q: `repo:${repo} ${role}-email:${JSON.stringify(email)}`,
            sort: `${role}-date`,
            order: "desc",
            per_page: "5",
          }),
        ),
        "commit search response",
      );
      for (const raw of array(result.items, "commit search results")) {
        const item = object(raw, "commit search result");
        const identity = object(object(item.commit, "searched commit")[role], `searched ${role}`);
        if (typeof identity.email === "string" && identity.email.toLowerCase() === email) {
          return attachedAccount(item[role]);
        }
      }
      if (result.incomplete_results !== false) throw new Error("GitHub returned incomplete commit search results");
    }
  }
  return { status: "unknown", reason: "GitHub returned no exact email match." };
}

function createAccountResolver(api: GitHubAdapter, repos: Repositories, mode: Mode) {
  let verifiedEmails: Promise<Set<string>> | undefined;
  let authenticated: Promise<Account> | undefined;
  const cachedEmails = new Map<string, Promise<ResolvedAccount>>();

  async function resolveEmail(email: string): Promise<ResolvedAccount> {
    if (!email || /[\0-\x20\x7f]/.test(email))
      return { status: "unknown", reason: "The commit email cannot be looked up." };
    verifiedEmails ??= api.json("/user/emails?per_page=100", [403, 404]).then(
      (raw) =>
        new Set(
          raw === undefined
            ? []
            : array(raw, "authenticated emails").flatMap((item) => {
                const email = object(item, "authenticated email");
                return email.verified === true ? [nonempty(email.email, "verified email").toLowerCase()] : [];
              }),
        ),
    );
    if ((await verifiedEmails).has(email)) {
      authenticated ??= api.json("/user").then(readAccount);
      return { status: "verified", ...(await authenticated) };
    }
    const noreply = /^(\d+)\+([a-z0-9-]+(?:\[bot\])?)@users\.noreply\.github\.com$/.exec(email);
    if (noreply?.[1] && noreply[2]) {
      const raw = await api.json(`/users/${encodeURIComponent(noreply[2])}`, [404]);
      const account = raw === undefined ? undefined : readAccount(raw);
      if (account?.id === Number(noreply[1]) && account.login.toLowerCase() === noreply[2]) {
        return { status: "verified", ...account };
      }
      return { status: "unlinked", reason: "GitHub did not verify the ID and login in this noreply address." };
    }
    return searchByEmail(api, repos, email);
  }

  return async (commit: CommitRecord): Promise<Record<CommitIdentityRole, ResolvedAccount>> => {
    let attached: Promise<unknown> | undefined;
    function commitAccount(role: CommitIdentityRole, allowMissing: boolean) {
      attached ??= api.json(githubPath(repos.forkRepo, `commits/${commit.sha}`), allowMissing ? [404, 422] : []);
      return attached.then((raw) =>
        raw === undefined ? undefined : attachedAccount(object(raw, "GitHub commit")[role]),
      );
    }

    async function resolveRole(role: CommitIdentityRole): Promise<ResolvedAccount> {
      if (mode !== "pre-push") {
        const account = await commitAccount(role, mode === "cli");
        if (account) return account;
        if (mode === "fork-ci") throw new Error(`GitHub did not return commit ${commit.sha}`);
      }
      const email = emailOf(commit, role).toLowerCase();
      let cached = cachedEmails.get(email);
      if (!cached) {
        cached = resolveEmail(email);
        cachedEmails.set(email, cached);
      }
      const account = await cached;
      if (mode === "pre-push" && account.status !== "verified") {
        return (await commitAccount(role, true)) ?? account;
      }
      return account;
    }

    return { author: await resolveRole("author"), committer: await resolveRole("committer") };
  };
}

export function evaluateRange(
  commits: { commit: CommitRecord; accounts: Record<CommitIdentityRole, ResolvedAccount> }[],
  policy: UpstreamClaPolicy,
): IdentityViolation[] {
  const violations: IdentityViolation[] = [];
  for (const { commit, accounts } of commits) {
    for (const role of ROLES) {
      const violation = evaluateIdentity(commit, role, accounts[role], policy);
      if (violation) violations.push(violation);
    }
  }
  return violations;
}

export function createValidator(git: GitAdapter, api: GitHubAdapter, repos: Repositories, mode: Mode) {
  const resolveAccounts = createAccountResolver(api, repos, mode);
  const policies = new Map<string, Promise<UpstreamClaPolicy>>();

  return async (range: GitRange, runId?: number): Promise<ValidationReport> => {
    const { forkRepo, upstreamRepo } = repos;
    const commits = git.listCommits(range.baseSha, range.headSha);
    const policyRef = mode === "fork-ci" ? range.baseSha : range.baseRef;
    let pendingPolicy = policies.get(policyRef);
    if (!pendingPolicy) {
      pendingPolicy = loadPolicy(api, upstreamRepo, policyRef);
      policies.set(policyRef, pendingPolicy);
    }
    const policy = await pendingPolicy;
    const identities = [];
    for (const commit of commits) identities.push({ commit, accounts: await resolveAccounts(commit) });
    const violations = evaluateRange(identities, policy);

    return {
      forkRepo,
      upstreamRepo,
      ...range,
      mode,
      runId,
      schemaVersion: 1,
      verdict: violations.length ? "fail" : "pass",
      checkedCommitCount: commits.length,
      checkedCommits: commits.map((commit) => commit.sha),
      violations,
      policy: {
        signaturesBranch: policy.signaturesBranch,
        signaturesPath: policy.signaturesPath,
        signedCount: policy.signedLoginsById.size,
        forkAllowlist: [...policy.forkAllowlistLogins].sort(),
      },
      evaluatedAt: new Date().toISOString(),
    };
  };
}
