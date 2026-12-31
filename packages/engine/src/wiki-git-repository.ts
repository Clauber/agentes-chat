import { mkdtemp, rm } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCapped } from "@agenteschat/adapters";
import { ConflictError, ValidationError } from "./errors";
import { validBranch } from "./git/branches";
import { publicHostAddress, type ResolveHost } from "./net-guard";
import { safeWikiPath, wikiBranch, wikiDirectory } from "./wiki-git-paths";

export const MAX_NOTES = 2_000;
export const MAX_NOTE_BYTES = 200_000;
export const MAX_TOTAL_BYTES = 20_000_000;
const MAX_TREE_BYTES = 16_000_000;
/** Folders offered to choose from. Past it the shallowest stay, and any other can be typed. */
const MAX_FOLDERS = 500;
/** Commits read to name who changed a file. */
const HISTORY = 50;
const COMMITTER = { name: "agentes.chat Wiki", email: "wiki@users.noreply.github.com" };

export interface GitDestination {
  remote: string;
  branch: string;
  directory: string;
  authorization: string;
  resolveHost?: ResolveHost;
}

export interface GitNote {
  body: string;
  sha: string;
}

/** Who wrote the last commit that changed a file, as the commit says. */
export interface GitAuthor {
  name: string;
  email: string;
  at: string;
}

/** What each file becomes, null for one that goes. */
export type WikiGitChanges = Map<string, string | null>;

export interface GitSnapshot {
  head: string | null;
  files: Map<string, GitNote>;
  /** Who last changed these files, or took them away. What the recent history doesn't say is left out. */
  authors(paths: string[]): Promise<Map<string, GitAuthor>>;
  /** Prepare a single commit, then recheck permissions immediately before publishing it. */
  publish(changes: WikiGitChanges, beforePush: () => Promise<void>): Promise<string | null>;
}

/** Where a repository answers, with no branch chosen yet. */
export type GitAddress = Pick<GitDestination, "remote" | "authorization" | "resolveHost">;

export interface GitBranches {
  /** The branch a clone opens on. Null only for a repository with no commit yet. */
  defaultBranch: string | null;
  branches: string[];
}

export interface GitFolder {
  /** `.` is the repository's root. */
  path: string;
  /** The Markdown files a sync would read there, its subfolders' too. */
  notes: number;
}

/** What someone choosing where the wiki goes needs from a repository, before anything is saved. */
export interface GitRemote {
  branches(at: GitAddress): Promise<GitBranches>;
  folders(at: GitAddress, branch: string): Promise<GitFolder[]>;
  /** Starts a branch at the head of another. Never moves one that exists. */
  createBranch(at: GitAddress, branch: string, from: string): Promise<void>;
}

export type WithGitRepository = <T>(target: GitDestination, use: (repo: GitSnapshot) => Promise<T>) => Promise<T>;

const commandFailed = () => new ValidationError("The Git operation failed", "wiki.git_operation_failed");
const tooLarge = () => new ValidationError("The selected folder is too large to sync", "wiki.git_too_large");
export const branchMissing = () => new ValidationError("Branch not found", "wiki.git_branch_missing");
const repositoryUnavailable = () =>
  new ValidationError("The repository can't be reached with this account", "wiki.git_repository_unavailable");
const pushFailed = () =>
  new ConflictError(
    "Git refused the push. Check the branch and write access, then sync again.",
    "wiki.git_push_failed",
  );
const invalidPath = () => new ValidationError("Invalid repository file path", "wiki.git_invalid_path");

export function checkNote(body: string) {
  const bytes = Buffer.byteLength(body);
  if (bytes > MAX_NOTE_BYTES)
    throw new ValidationError("A Markdown file is too large to sync", "wiki.git_file_too_large");
  if (body.includes("\0")) throw new ValidationError("A Markdown file is not plain text", "wiki.git_invalid_markdown");
  return bytes;
}

// No inherited server credentials, git overrides, helpers, proxies or hooks. A URL-scoped header stays out of argv.
async function git(
  cwd: string,
  args: string[],
  options: {
    env?: Record<string, string>;
    input?: string;
    max?: number;
  } = {},
) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GIT_LITERAL_PATHSPECS: "1",
      GIT_ALLOW_PROTOCOL: "",
      GIT_NO_LAZY_FETCH: "1",
      ...options.env,
    },
    stdin: options.input === undefined ? "ignore" : Buffer.from(options.input),
    stdout: "pipe",
    stderr: "ignore",
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
  try {
    const bytes = await readCapped(new Response(child.stdout), options.max ?? 1_000_000);
    if (!bytes) {
      child.kill("SIGKILL");
      throw tooLarge();
    }
    if ((await child.exited) !== 0) throw commandFailed();
    return Buffer.from(bytes);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill("SIGKILL");
    await child.exited;
  }
}

export async function wikiGitEnvironment(target: GitAddress) {
  const url = new URL(target.remote);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw invalidPath();
  const pinned = await publicHostAddress(url.hostname, target.resolveHost);
  if (!pinned.ok) throw new ValidationError("The Git host is unavailable", "wiki.git_connection_unavailable");
  const address = isIP(pinned.address) === 6 ? `[${pinned.address}]` : pinned.address;
  const settings = [
    [`http.${url.href}/.extraHeader`, `Authorization: ${target.authorization}`],
    ["http.followRedirects", "false"],
    ["http.proxy", ""],
    ["core.hooksPath", "/dev/null"],
    ["fetch.fsckObjects", "true"],
  ] as [string, string][];
  if (!isIP(url.hostname.replace(/^\[|\]$/g, ""))) {
    settings.push(["http.curloptResolve", `${url.hostname}:${url.port || "443"}:${address}`]);
  }
  const env: Record<string, string> = { GIT_ALLOW_PROTOCOL: "https", GIT_CONFIG_COUNT: String(settings.length) };
  for (const [i, [key, value]] of settings.entries()) {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  }
  return env;
}

const decode = (bytes: Uint8Array) => {
  try {
    // Preserve the BOM and trailing newlines so an unchanged note round-trips byte for byte.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ValidationError("A Markdown file is not UTF-8", "wiki.git_invalid_markdown");
  }
};

type Entry = { mode: string; sha: string };
const regular = (entry: Entry) => entry.mode === "100644" || entry.mode === "100755";
const markdown = (path: string) => /\.(md|markdown)$/i.test(path);

function checkParents(tree: Map<string, Entry>, path: string) {
  const parts = path.split("/");
  let parent = "";
  for (const part of parts.slice(0, -1)) {
    parent = parent ? `${parent}/${part}` : part;
    const entry = tree.get(parent);
    if (entry && entry.mode !== "040000") throw invalidPath();
  }
}

function* entriesOf(listing: Buffer): Generator<[string, Entry]> {
  for (const line of decode(listing).split("\0")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const [mode, , sha] = line.slice(0, tab).split(" ");
    if (tab < 0 || !mode || !sha || !/^[0-9a-f]{40,64}$/.test(sha)) throw commandFailed();
    yield [line.slice(tab + 1), { mode, sha }];
  }
}

function readTree(listing: Buffer, prefix: string) {
  const tree = new Map<string, Entry>();
  const notes = new Map<string, Entry>();
  for (const [path, entry] of entriesOf(listing)) {
    tree.set(path, entry);
    if (!path.startsWith(prefix) || !regular(entry) || !markdown(path)) continue;
    const relative = path.slice(prefix.length);
    if (!safeWikiPath(relative)) continue;
    if (notes.size >= MAX_NOTES) throw tooLarge();
    notes.set(relative, entry);
  }
  checkParents(tree, `${prefix}note.md`);
  return { tree, notes };
}

async function readNotes(cwd: string, notes: Map<string, Entry>, head: string, env: Record<string, string>) {
  const files = new Map<string, GitNote>();
  if (!notes.size) return files;
  const ids = [...notes.values()].map((note) => note.sha);
  // A server may ignore the partial-clone request. Fetch only missing Markdown blobs in a single round trip.
  const missing = new Set(
    decode(
      await git(cwd, ["rev-list", "--objects", "--no-object-names", "--missing=print", head], { max: MAX_TREE_BYTES }),
    )
      .split("\n")
      .filter((id) => id.startsWith("?"))
      .map((id) => id.slice(1)),
  );
  const wanted = [...new Set(ids.filter((id) => missing.has(id)))];
  if (wanted.length)
    await git(
      cwd,
      [
        "-c",
        "fetch.negotiationAlgorithm=noop",
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-filter",
        "--no-write-fetch-head",
        "--no-recurse-submodules",
        "--stdin",
        "origin",
      ],
      { env, input: `${wanted.join("\n")}\n` },
    );
  const data = await git(cwd, ["cat-file", "--batch"], {
    input: `${ids.join("\n")}\n`,
    max: MAX_TOTAL_BYTES + MAX_NOTES * 100,
  });
  let offset = 0;
  let total = 0;
  for (const [path, entry] of notes) {
    const end = data.indexOf(10, offset);
    if (end < 0) throw commandFailed();
    const [sha, kind, size] = data.toString("ascii", offset, end).split(" ");
    const n = Number(size);
    if (kind !== "blob" || sha !== entry.sha || !Number.isSafeInteger(n) || n < 0 || end + 1 + n >= data.length)
      throw commandFailed();
    const body = decode(data.subarray(end + 1, end + 1 + n));
    total += checkNote(body);
    if (total > MAX_TOTAL_BYTES) throw tooLarge();
    files.set(path, { sha, body });
    offset = end + n + 2;
  }
  return files;
}

/** The folders worth offering: each one with Markdown in it or below, and every one at the top. */
function readFolders(listing: Buffer): GitFolder[] {
  const notes = new Map([[".", 0]]);
  const add = (path: string, n: number) => notes.set(path, (notes.get(path) ?? 0) + n);
  for (const [path, entry] of entriesOf(listing)) {
    if (!safeWikiPath(path)) continue;
    if (entry.mode === "040000" && !path.includes("/")) add(path, 0);
    if (!regular(entry) || !markdown(path)) continue;
    add(".", 1);
    for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1))
      add(path.slice(0, slash), 1);
  }
  const depth = (path: string) => (path === "." ? 0 : path.split("/").length);
  return [...notes]
    .map(([path, count]) => ({ path, notes: count }))
    .sort((a, b) => depth(a.path) - depth(b.path))
    .slice(0, MAX_FOLDERS)
    .sort((a, b) => Number(b.path === ".") - Number(a.path === ".") || a.path.localeCompare(b.path));
}

async function inScratch<T>(use: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "agentes-wiki-git-"));
  try {
    // Older Git ignores the DNS pin. Refuse it before the first network request.
    if (
      !decode(await git(cwd, ["help", "--config"]))
        .toLowerCase()
        .split("\n")
        .includes("http.curloptresolve")
    )
      throw commandFailed();
    return await use(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** A SHA-1 repository can't fetch from a SHA-256 one or push to it: the index takes the remote's format. */
async function initLike(cwd: string, remote: string, refs: string) {
  const format = /^[0-9a-f]{64}\t/m.test(refs) ? "sha256" : "sha1";
  await git(cwd, ["init", "--quiet", "--bare", "--template=", `--object-format=${format}`]);
  await git(cwd, ["remote", "add", "origin", remote]);
}

const fetchHead = (cwd: string, branch: string, env: Record<string, string>, depth = 1) =>
  git(
    cwd,
    [
      "fetch",
      "--quiet",
      `--depth=${depth}`,
      "--no-tags",
      "--no-recurse-submodules",
      "--filter=blob:none",
      "origin",
      `refs/heads/${branch}`,
    ],
    { env },
  );

const HEADS = "refs/heads/";
const listHeads = async (cwd: string, remote: string, env: Record<string, string>) => {
  const listing = await git(cwd, ["ls-remote", "--symref", remote, "HEAD", `${HEADS}*`], {
    env,
    max: MAX_TREE_BYTES,
  }).catch(() => {
    throw repositoryUnavailable();
  });
  const refs = decode(listing);
  // Only names a sync can be set to: Git allows a few that a wiki's settings don't.
  const branches = refs.split("\n").flatMap((line) => {
    const ref = line.split("\t")[1] ?? "";
    const name = ref.slice(HEADS.length);
    return ref.startsWith(HEADS) && validBranch(name) ? [name] : [];
  });
  return { refs, branches };
};

export const gitBranches = (remote: string, env: Record<string, string>): Promise<GitBranches> =>
  inScratch(async (cwd) => {
    const { refs, branches } = await listHeads(cwd, remote, env);
    const opens = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(refs)?.[1];
    const defaultBranch = [opens, "main", "master"].find((name) => name && branches.includes(name)) ?? branches[0];
    return { defaultBranch: defaultBranch ?? null, branches };
  });

export const gitFolders = (remote: string, branch: string, env: Record<string, string>): Promise<GitFolder[]> =>
  inScratch(async (cwd) => {
    const { refs, branches } = await listHeads(cwd, remote, env);
    if (!branches.length) return [{ path: ".", notes: 0 }];
    if (!branches.includes(branch)) throw branchMissing();
    await initLike(cwd, remote, refs);
    await fetchHead(cwd, branch, env);
    return readFolders(await git(cwd, ["ls-tree", "-r", "-t", "-z", "FETCH_HEAD"], { max: MAX_TREE_BYTES }));
  });

export const createGitBranch = (remote: string, branch: string, from: string, env: Record<string, string>) =>
  inScratch(async (cwd) => {
    const ref = `refs/heads/${wikiBranch(branch)}`;
    await initLike(cwd, remote, (await listHeads(cwd, remote, env)).refs);
    await fetchHead(cwd, wikiBranch(from), env);
    const head = decode(await git(cwd, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"])).trim();
    try {
      // The empty lease refuses a branch someone made meanwhile, which a plain push would move forward.
      const lease = `--force-with-lease=${ref}:`;
      await git(cwd, ["push", "--quiet", "--no-verify", lease, "origin", `${head}:${ref}`], { env });
    } catch {
      throw pushFailed();
    }
  });

async function readAuthors(cwd: string, head: string, prefix: string, paths: string[]) {
  // The oldest commits fetched seem to add every file there is: they say nothing of who changed one.
  const shallow = Bun.file(join(cwd, "shallow"));
  const cut = new Set((await shallow.exists()) ? (await shallow.text()).split("\n") : []);
  const wanted = new Set(paths);
  const authors = new Map<string, GitAuthor>();
  const log = decode(
    await git(
      cwd,
      ["log", "-z", "--format=%x01%H%x02%an%x02%ae%x02%aI%x02", "--name-only", "--no-renames", `-${HISTORY}`, head],
      { max: MAX_TREE_BYTES },
    ),
  );
  for (const commit of log.split("\x01").slice(1)) {
    const [id = "", name = "", email = "", at = "", changed = ""] = commit.split("\x02");
    if (cut.has(id)) continue;
    for (const file of changed.split("\0")) {
      const path = file.trimStart().slice(prefix.length);
      if (!wanted.has(path) || !file.trimStart().startsWith(prefix)) continue;
      wanted.delete(path);
      if (name && email !== COMMITTER.email) authors.set(path, { name: name.slice(0, 200), email, at });
    }
  }
  return authors;
}

/** Operate on an isolated bare index. A repository path is never passed to a filesystem call. */
export async function withGitIndex<T>(
  target: Pick<GitDestination, "remote" | "directory" | "branch">,
  env: Record<string, string>,
  use: (repo: GitSnapshot) => Promise<T>,
): Promise<T> {
  const branch = wikiBranch(target.branch);
  const directory = wikiDirectory(target.directory);
  const prefix = directory === "." ? "" : `${directory}/`;
  const ref = `refs/heads/${branch}`;
  return inScratch(async (cwd) => {
    const command = async (args: string[], input?: string) => decode(await git(cwd, args, { input })).trim();
    const refs = decode(await git(cwd, ["ls-remote", "--refs", target.remote], { env, max: MAX_TREE_BYTES }));
    if (refs) await initLike(cwd, target.remote, refs);
    else {
      // An empty remote lists no id to tell the format by. Only a clone learns it, from Git 2.41 on.
      await git(
        cwd,
        [
          "clone",
          "--quiet",
          "--bare",
          "--template=",
          "--depth=1",
          "--no-tags",
          "--filter=blob:none",
          target.remote,
          ".",
        ],
        { env },
      );
    }
    let head: string | null = null;
    if (refs) {
      if (!refs.split("\n").some((line) => line.endsWith(`\t${ref}`))) throw branchMissing();
      await fetchHead(cwd, branch, env);
      head = await command(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]);
    }
    const listing = head
      ? await git(
          cwd,
          ["ls-tree", "-r", "-t", "-z", head, "--", ...(prefix ? [directory.split("/")[0] as string] : [])],
          { max: MAX_TREE_BYTES },
        )
      : Buffer.alloc(0);
    const { tree, notes } = readTree(listing, prefix);
    const files = head ? await readNotes(cwd, notes, head, env) : new Map<string, GitNote>();

    return await use({
      head,
      files,
      async authors(paths) {
        if (!head || !paths.length) return new Map();
        try {
          await fetchHead(cwd, branch, env, HISTORY);
          return await readAuthors(cwd, head, prefix, paths);
        } catch {
          // A name is a detail: a sync never fails for one.
          return new Map();
        }
      },
      async publish(changes, beforePush) {
        if (!changes.size) return head;
        if (head) await command(["read-tree", head]);
        else await command(["read-tree", "--empty"]);
        let count = files.size;
        let bytes = 0;
        for (const [path, file] of files) if (!changes.has(path)) bytes += Buffer.byteLength(file.body);
        const updates: string[] = [];
        for (const [path, body] of changes) {
          if (!safeWikiPath(path) || !markdown(path)) throw invalidPath();
          const full = `${prefix}${path}`;
          checkParents(tree, full);
          const entry = tree.get(full);
          if (entry && !regular(entry)) throw invalidPath();
          if (body === null) {
            if (!entry) continue;
            count--;
            updates.push(`0 ${"0".repeat(entry.sha.length)}\t${full}\0`);
            tree.delete(full);
            continue;
          }
          if (!entry) count++;
          bytes += checkNote(body);
          if (count > MAX_NOTES || bytes > MAX_TOTAL_BYTES) throw tooLarge();
          const sha = await command(["hash-object", "-w", "--stdin"], body);
          if (sha === entry?.sha) continue;
          const mode = entry?.mode ?? "100644";
          updates.push(`${mode} ${sha}\t${full}\0`);
          tree.set(full, { mode, sha });
          let slash = full.lastIndexOf("/");
          while (slash > 0) {
            tree.set(full.slice(0, slash), { mode: "040000", sha: "" });
            slash = full.lastIndexOf("/", slash - 1);
          }
        }
        if (!updates.length) return head;
        await command(["update-index", "-z", "--index-info"], updates.join(""));
        const root = await command(["write-tree", "--missing-ok"]);
        const message = `Sync wiki: ${updates.length} page${updates.length === 1 ? "" : "s"}`;
        const commit = await command([
          "-c",
          `user.name=${COMMITTER.name}`,
          "-c",
          `user.email=${COMMITTER.email}`,
          "commit-tree",
          root,
          ...(head ? ["-p", head] : []),
          "-m",
          message,
        ]);
        await beforePush();
        try {
          await git(cwd, ["push", "--quiet", "--no-verify", "origin", `${commit}:${ref}`], { env });
        } catch {
          throw pushFailed();
        }
        for (const [path, body] of changes) {
          const entry = tree.get(`${prefix}${path}`);
          if (body === null) files.delete(path);
          else if (entry) files.set(path, { body, sha: entry.sha });
        }
        return commit;
      },
    });
  });
}

export const wikiGitRemote: GitRemote = {
  branches: async (at) => gitBranches(at.remote, await wikiGitEnvironment(at)),
  folders: async (at, branch) => gitFolders(at.remote, branch, await wikiGitEnvironment(at)),
  createBranch: async (at, branch, from) => createGitBranch(at.remote, branch, from, await wikiGitEnvironment(at)),
};

export const withWikiGitRepository: WithGitRepository = async (target, use) =>
  withGitIndex(target, await wikiGitEnvironment(target), use);
