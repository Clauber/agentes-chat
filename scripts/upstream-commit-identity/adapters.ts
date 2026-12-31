import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommitRecord, type GitAdapter, type GitHubAdapter, object, shaOf } from "./types";

export function gitOutput(cwd: string, args: string[], input?: string) {
  return spawnSync("git", ["--no-replace-objects", ...args], {
    cwd,
    encoding: "utf8",
    input,
    maxBuffer: 32 * 1024 * 1024,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

export function gitRead(cwd: string, args: string[], input?: string): string {
  const result = gitOutput(cwd, args, input);
  if (result.status !== 0)
    throw new Error(`Git ${args[0]} failed: ${result.stderr || result.error?.message || result.signal}`);
  return result.stdout.trimEnd();
}

export function localGit(cwd = process.cwd()): GitAdapter {
  return {
    resolveCommit(ref) {
      const result = gitOutput(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
      if (result.status === 1 || (result.status === 128 && result.stderr.includes("not a git repository")))
        return undefined;
      if (result.status !== 0) throw new Error("Git could not resolve a commit.");
      return shaOf(result.stdout.trim(), "Git object ID");
    },
    currentBranch() {
      const result = gitOutput(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
      if (result.status === 1) return undefined;
      if (result.status !== 0) throw new Error("Git could not identify the current branch");
      return result.stdout.trim();
    },
    listCommits(baseSha, headSha) {
      if (gitRead(cwd, ["rev-parse", "--is-shallow-repository"]) === "true") {
        throw new Error("A shallow checkout cannot prove the full commit range. Fetch full history and retry.");
      }
      const listed = gitRead(cwd, ["rev-list", "--topo-order", `${baseSha}..${headSha}`]);
      if (!listed) return [];
      const format = "%H%x00%P%x00%an%x00%ae%x00%cn%x00%ce";
      const log = gitRead(cwd, ["log", "--no-walk=unsorted", "-z", `--format=${format}`, "--stdin"], `${listed}\n`);
      const fields = log.split("\0");
      if (fields.pop() !== "" || fields.length !== listed.split("\n").length * 6)
        throw new Error("Invalid Git commit records");
      const commits: CommitRecord[] = [];
      for (let offset = 0; offset < fields.length; offset += 6) {
        const [sha, parents, authorName, authorEmail, committerName, committerEmail] = fields.slice(offset, offset + 6);
        if (
          !sha ||
          parents === undefined ||
          authorName === undefined ||
          authorEmail === undefined ||
          committerName === undefined ||
          committerEmail === undefined
        )
          throw new Error("Incomplete Git commit record");
        commits.push({
          sha,
          parents: parents ? parents.split(" ") : [],
          authorName,
          authorEmail,
          committerName,
          committerEmail,
        });
      }
      return commits;
    },
    config(key) {
      const result = gitOutput(cwd, ["config", "--local", "--get", key]);
      if (result.status === 1) return undefined;
      if (result.status !== 0) throw new Error(`Git could not read repository config for ${key}`);
      return result.stdout.trim();
    },

    remotes(direction) {
      return gitRead(cwd, ["remote"])
        .split("\n")
        .filter(Boolean)
        .flatMap((name) =>
          gitRead(cwd, ["remote", "get-url", ...(direction === "push" ? ["--push"] : []), "--all", "--", name])
            .split("\n")
            .map((url) => ({ name, url })),
        );
    },
    push(remote, headSha, branch, baseSha, expectedRemoteSha) {
      const ref = `refs/heads/${branch}`;
      const lease = expectedRemoteSha === undefined ? [] : [`--force-with-lease=${ref}:${expectedRemoteSha}`];
      const result = spawnSync("git", ["push", ...lease, "--", remote, `${headSha}:${ref}`], {
        cwd,
        env: { ...process.env, UPSTREAM_IDENTITY_BASE_REF: baseSha },
        stdio: "inherit",
      });
      if (result.status !== 0) throw new Error("Git could not push the verified head to the fork.");
    },
  };
}

function githubToken(env: NodeJS.ProcessEnv): string | undefined {
  const envToken = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
  if (envToken) return envToken;
  const result = spawnSync("gh", ["auth", "token", "--hostname", "github.com"], { encoding: "utf8", env });
  if (result.status === 0) return result.stdout.trim() || undefined;
}

export function realGitHub(env: NodeJS.ProcessEnv): GitHubAdapter {
  let token: string | null | undefined;
  function credentials(allowAnonymous = false) {
    token ??= githubToken(env) ?? null;
    if (!token && !allowAnonymous) throw new Error("Set GH_TOKEN or GITHUB_TOKEN, or authenticate gh with github.com.");
    return token;
  }
  function ghEnv() {
    return { ...env, GH_TOKEN: credentials() ?? undefined, GH_HOST: "github.com" };
  }

  return {
    async json(path, allowedStatuses = [], allowAnonymous = false) {
      const auth = credentials(allowAnonymous);
      const response = await fetch(`https://api.github.com${path}`, {
        headers: {
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
        },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return response.json();
      if (
        allowedStatuses.includes(response.status) &&
        response.headers.get("x-ratelimit-remaining") !== "0" &&
        !response.headers.has("retry-after")
      ) {
        if (response.status !== 422) return undefined;
        const missing = /\/commits\/([a-f0-9]{40})$/.exec(path)?.[1];
        if (
          missing &&
          object(await response.json(), "GitHub error response").message === `No commit found for SHA: ${missing}`
        )
          return undefined;
      }
      throw new Error(`GitHub API ${path.split("?")[0]} returned HTTP ${response.status}`);
    },

    async downloadArtifact(repo, runId, artifactName) {
      const dir = await mkdtemp(join(tmpdir(), "upstream-identity-artifact-"));
      try {
        const result = await Bun.spawn(
          ["gh", "run", "download", String(runId), "--repo", repo, "--name", artifactName, "--dir", dir],
          { env: ghEnv(), stdout: "ignore", stderr: "ignore" },
        ).exited;
        if (result !== 0) throw new Error(`gh could not download the artifact for Fork CI run ${runId}.`);
        const receipt = Bun.file(join(dir, `${artifactName}.json`));
        if (await receipt.exists()) {
          try {
            return await receipt.json();
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
          }
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },

    createPullRequest(pr) {
      const result = spawnSync(
        "gh",
        [
          "pr",
          "create",
          "--repo",
          pr.upstreamRepo,
          `--base=${pr.base}`,
          `--head=${pr.head}`,
          `--title=${pr.title}`,
          `--body-file=${pr.bodyFile}`,
        ],
        { stdio: "inherit", env: ghEnv() },
      );
      if (result.status !== 0) throw new Error("gh could not open the upstream pull request.");
    },
  };
}
