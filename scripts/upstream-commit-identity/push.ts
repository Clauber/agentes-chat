import { constants } from "node:fs";
import { chmod, copyFile, mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { gitOutput, gitRead } from "./adapters";
import { createValidator } from "./identity";
import {
  array,
  type GitAdapter,
  type GitHubAdapter,
  type GitRange,
  githubPath,
  OID,
  object,
  type PushRef,
  query,
  type Repositories,
  type ValidationReport,
  ZERO_OID,
} from "./types";

const HEADS = "refs/heads/";
const TRACKING = "refs/remotes/";

export function remoteMatchesRepo(url: string, repo: string): boolean {
  const trimmed = url
    .trim()
    .split(/[?#]/, 1)[0]
    ?.replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  if (!trimmed) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }
  if (decoded.length <= repo.length) return false;
  const tail = decoded.slice(-(repo.length + 1));
  return (tail[0] === "/" || tail[0] === ":") && tail.slice(1).toLowerCase() === repo.toLowerCase();
}

export function parsePushRefs(input: string): PushRef[] {
  return input
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [localRef, localSha, remoteRef, remoteSha, extra] = line.split(" ");
      if (
        !localRef ||
        !localSha ||
        !remoteRef ||
        !remoteSha ||
        extra !== undefined ||
        !OID.test(localSha) ||
        !OID.test(remoteSha)
      ) {
        throw new Error("Invalid Git pre-push input");
      }
      return { localRef, localSha, remoteRef, remoteSha };
    });
}

export function branchFromRef(ref: string): string | undefined {
  return ref.startsWith(HEADS) ? ref.slice(HEADS.length) : undefined;
}

export async function isGuarded(
  update: PushRef,
  remoteUrl: string,
  forkRepo: string,
  upstreamRepo: string,
  markedInternal: boolean,
  checkOpenUpstreamPr: (branch: string) => Promise<boolean>,
): Promise<boolean> {
  if (update.localSha === ZERO_OID) return false;
  if (remoteMatchesRepo(remoteUrl, upstreamRepo)) return true;
  const branch = branchFromRef(update.remoteRef);
  if (!branch || !remoteMatchesRepo(remoteUrl, forkRepo)) return false;
  if (!markedInternal && !/^(?:internal|gsd)\//.test(branch)) return true;
  return checkOpenUpstreamPr(branch);
}

export async function openUpstreamPulls(api: GitHubAdapter, repos: Repositories, branch: string) {
  const path = query(githubPath(repos.upstreamRepo, "pulls"), {
    state: "open",
    head: `${repos.forkRepo.split("/")[0]}:${branch}`,
    per_page: "100",
  });
  const raw = await api.json(path, [], true);
  return array(raw, "open upstream pull requests").map((pr) => object(pr, "open upstream pull request"));
}

export function resolveUpstreamBase(
  git: GitAdapter,
  upstreamRepo: string,
  override?: string,
  localBranch?: string,
  defaultBase = "main",
): Pick<GitRange, "baseRef" | "baseSha"> {
  const requested = override ?? (localBranch ? git.config(`branch.${localBranch}.upstreamBase`) : undefined);
  if (requested !== undefined) {
    const baseSha = git.resolveCommit(requested);
    if (baseSha) {
      const baseRef = requested.startsWith(TRACKING)
        ? requested.slice(TRACKING.length).split("/").slice(1).join("/")
        : (branchFromRef(requested) ?? requested);
      return { baseRef, baseSha };
    }
  } else {
    for (const { name, url } of git.remotes("fetch")) {
      if (!remoteMatchesRepo(url, upstreamRepo)) continue;
      const baseSha = git.resolveCommit(`${TRACKING}${name}/${defaultBase}`);
      if (baseSha) return { baseRef: defaultBase, baseSha };
    }
  }
  throw new Error(
    `Cannot resolve the upstream base. Set UPSTREAM_IDENTITY_BASE_REF or branch.<name>.upstreamBase, or add and fetch a remote for ${upstreamRepo}.`,
  );
}

export async function validatePush(
  git: GitAdapter,
  api: GitHubAdapter,
  repos: Repositories,
  remoteUrl: string,
  updates: PushRef[],
  baseRef?: string,
): Promise<ValidationReport[]> {
  const validate = createValidator(git, api, repos, "pre-push");
  const reports: ValidationReport[] = [];
  for (const update of updates) {
    const localBranch =
      branchFromRef(update.localRef) ?? (update.localRef === "HEAD" ? git.currentBranch() : undefined);
    const markedInternal = !!localBranch && git.config(`branch.${localBranch}.upstreamGuard`) === "internal-only";
    const guarded = await isGuarded(
      update,
      remoteUrl,
      repos.forkRepo,
      repos.upstreamRepo,
      markedInternal,
      async (branch) => (await openUpstreamPulls(api, repos, branch)).length > 0,
    );
    if (!guarded) continue;

    const headSha = git.resolveCommit(update.localSha);
    if (!headSha) throw new Error(`Cannot resolve Git head ${update.localSha}`);
    reports.push(await validate({ ...resolveUpstreamBase(git, repos.upstreamRepo, baseRef, localBranch), headSha }));
  }
  return reports;
}

export async function installHook(repoDir: string) {
  const cwd = resolve(repoDir);
  const commonDir = gitRead(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const hooks = resolve(commonDir, "hooks");
  const hook = resolve(hooks, "pre-push");
  const configured = gitOutput(cwd, ["config", "--get", "core.hooksPath"]);
  if (configured.status !== 1 && (configured.status !== 0 || resolve(cwd, configured.stdout.trim()) !== hooks)) {
    throw new Error("core.hooksPath points outside the repository hook installation directory.");
  }

  const wrapper = resolve(import.meta.dir, "../hooks/pre-push");
  const target = Bun.file(hook);
  if ((await target.exists()) && (await target.text()) !== (await Bun.file(wrapper).text())) {
    throw new Error(`A different pre-push hook already exists at ${hook}. Integrate it before installing.`);
  }
  const bundle = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../upstream-commit-identity.ts")],
    target: "bun",
  });
  const artifact = bundle.outputs[0];
  if (!bundle.success || !artifact) throw new Error("Bun could not bundle the upstream commit identity hook.");
  await mkdir(hooks, { recursive: true });
  const temporaryBundle = resolve(hooks, `upstream-commit-identity.${process.pid}.tmp`);
  await Bun.write(temporaryBundle, artifact);
  await rename(temporaryBundle, resolve(hooks, "upstream-commit-identity.js"));
  if (!(await target.exists())) await copyFile(wrapper, hook, constants.COPYFILE_EXCL);
  await chmod(hook, 0o755);
  return hook;
}
