import { diffLines, diffWords } from "@agenteschat/ui/diff";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useMemo, useState } from "react";
import { useApi } from "../api/context";
import { keys } from "../api/keys";
import { useConnections, useGitHubRepos, useSettled } from "../api/queries";
import type {
  Connection,
  GitHubRepositories,
  WikiGitBranches,
  WikiGitConflict,
  WikiGitConflictDetail,
  WikiGitFolder,
  WikiGitHost,
  WikiGitResolution,
  WikiGitRunFile,
  WikiGitSync,
  WikiGitSyncInput,
  WikiGitSyncResult,
  WikiGitTarget,
} from "../api/types";
import { errorCode } from "./errors";
import { clockAt, joinNames, numberFormat, relativeTime } from "./format";

const hosts = ["github", "gitlab", "bitbucket", "git"];
export const syncIntervals = [1, 5, 15, 30, 60];

export function teamGitAccounts(connections: Connection[]) {
  return connections.filter(
    (account) =>
      hosts.includes(account.connector) &&
      !account.ownerUserId &&
      !account.revokedAt &&
      account.status !== "needs_reconnect",
  );
}

export function gitAccountName(account: Connection) {
  return account.accountLabel && account.label !== account.accountLabel
    ? `${account.label} · ${account.accountLabel}`
    : account.label;
}

/** Only list repositories from the selected host. Its API may return host-prefixed paths. */
export function syncRepositories(host: string | undefined, listing?: GitHubRepositories) {
  if (!host || host === "git" || !listing) return [];
  const paths = new Set<string>();
  for (const account of [...listing.accounts, ...(listing.elsewhere ?? [])]) {
    if ((account.host ?? "github") !== host) continue;
    for (const { fullName } of account.repositories) {
      paths.add(fullName.startsWith(`${host}:`) ? fullName.slice(host.length + 1) : fullName);
    }
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
}

/** The most Markdown files one folder may hold to be synced, as the server counts them. */
const MAX_SYNC_FILES = 2_000;
export const REPOSITORY_ROOT = ".";
const DEFAULT_BRANCH = "main";
const DEFAULT_FOLDER = "wiki";

/** The branch the repository opens on, then the others by name. */
export function syncBranches({ defaultBranch, branches }: WikiGitBranches) {
  const others = branches.filter((name) => name !== defaultBranch).sort((a, b) => a.localeCompare(b));
  return defaultBranch ? [defaultBranch, ...others] : others;
}

const among = (name: string, known: readonly string[]) =>
  known.some((other) => other.toLowerCase() === name.toLowerCase());

/** What Git refuses in a branch's name, as the server does. */
const NOT_A_BRANCH = /[\s~^:?*[\\\p{Cc}]|\.\.|@\{|\/\/|^[/.-]|\/\.|[/.]$|\.lock(\/|$)|^refs\/|^(HEAD|@)$/u;

/** The branch that typing this name would make. None when Git wouldn't take it or one reads the same. */
export function branchToCreate(typed: string, known: readonly string[]) {
  const name = typed.trim();
  return name && name.length <= 200 && !NOT_A_BRANCH.test(name) && !among(name, known) ? name : undefined;
}

/** The folder that typing this path would make, its outer slashes aside. Hidden ones never sync. */
export function folderToCreate(typed: string, known: readonly string[]) {
  const path = typed.trim().replace(/^\/+|(?<!\/)\/+$/g, "");
  const valid =
    path.length <= 500 && !/[\\\p{Cc}]/u.test(path) && path.split("/").every((part) => part && !part.startsWith("."));
  return valid && !among(path, known) ? path : undefined;
}

/** What a folder in the list would bring in, and whether it is more than a sync takes. */
export function syncFolderNote(t: TFunction, locale: string, { notes, new: isNew }: WikiGitFolder & { new?: boolean }) {
  const tooMany = notes > MAX_SYNC_FILES;
  const note = isNew
    ? t("wiki.gitSync.folderNew")
    : tooMany
      ? t("wiki.gitSync.folderTooMany", { files: numberFormat(locale).format(notes) })
      : notes
        ? t("wiki.gitSync.folderFiles", { count: notes })
        : t("wiki.gitSync.folderNoFiles");
  return { note, tooMany };
}

/**
 * Where the wiki goes, read from the repository itself: its branches as soon as one is chosen, then the folders of
 * the branch. A branch or a folder that isn't there yet can still be named, and is known to be new.
 */
function useSyncTarget(
  orgId: string,
  repository: { connectionId: string; repoPath: string },
  enabled: boolean,
  /** Where it goes now, for a wiki already connected. */
  now?: { branch: string; directory: string },
) {
  const { wiki } = useApi();
  const { connectionId, repoPath } = repository;
  const [branch, setBranch] = useState<string>();
  const [directory, setDirectory] = useState<string>();
  const branches = useQuery({
    queryKey: keys.wikiGitBranches(orgId, connectionId, repoPath),
    queryFn: () => wiki.gitBranches(orgId, repository),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
  const known = branches.data ? syncBranches(branches.data) : [];
  const chosen = branch ?? now?.branch ?? branches.data?.defaultBranch ?? DEFAULT_BRANCH;
  const newBranch = known.length > 0 && !known.includes(chosen);
  // A new branch starts as a copy of the default one, so its folders are that one's.
  const read = newBranch ? (branches.data?.defaultBranch ?? "") : chosen;
  const folders = useQuery({
    queryKey: keys.wikiGitFolders(orgId, connectionId, repoPath, read),
    queryFn: () => wiki.gitFolders(orgId, repository, read),
    enabled: enabled && known.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const folder = directory ?? now?.directory ?? DEFAULT_FOLDER;
  return {
    branches,
    /** The branches there are, the default one first. */
    known,
    emptyRepository: !!branches.data && !known.length,
    branch: chosen,
    /** What was picked here, before the way things are. */
    picked: { branch, directory },
    /** Known before the repository answers: the wiki is there already. */
    connected: !!now,
    setBranch: (name: string) => setBranch(name),
    newBranch,
    folders,
    folder,
    setFolder: (path: string) => setDirectory(path),
    newFolder: !!folders.data && !folders.data.some(({ path }) => path === folder),
    reset: () => {
      setBranch(undefined);
      setDirectory(undefined);
    },
  };
}
export type SyncTarget = ReturnType<typeof useSyncTarget>;

/** Another branch or folder of the repository the wiki is already in, picked where the sync is shown. */
export function useWikiGitMove(orgId: string, sync: WikiGitSync) {
  const { connectionId, repoPath, folder, intervalMinutes, enabled } = sync;
  const target = useSyncTarget(orgId, { connectionId, repoPath }, true, sync);
  const gone = target.known.length
    ? !target.known.includes(sync.branch)
    : sync.lastError === "wiki.git_branch_missing" && !target.branches.isSuccess;
  const input: WikiGitSyncInput = {
    connectionId,
    repoPath,
    branch: target.branch,
    createBranch: target.newBranch || undefined,
    directory: target.folder,
    folder,
    intervalMinutes,
    enabled,
  };
  return { target, gone, input };
}

/** What a sync to there would do, asked as someone is about to choose it. */
export function useWikiGitPreview(orgId: string, input: WikiGitTarget) {
  const { wiki } = useApi();
  const { connectionId, repoPath, branch, createBranch, directory, folder } = input;
  const target = { connectionId, repoPath, branch, createBranch, directory, folder };
  return useQuery({
    queryKey: keys.wikiGitPreview(orgId, target),
    queryFn: () => wiki.previewGitSync(orgId, target),
    // Always as things are now: neither side waits for the person.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** What the sync did, newest first. `failed` keeps only what went wrong. */
export function useWikiGitActivity(orgId: string, syncId: string, failed: boolean) {
  const { wiki } = useApi();
  return useInfiniteQuery({
    queryKey: keys.wikiGitActivity(orgId, syncId, failed),
    queryFn: ({ pageParam }) =>
      wiki.gitActivity(orgId, syncId, { ...(failed ? { failed } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: "",
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
}

/** The host as people call it. A server of one's own is only "Git". */
export const gitHostName = (host: WikiGitHost) =>
  ({ github: "GitHub", gitlab: "GitLab", bitbucket: "Bitbucket", git: "Git" })[host];

/** A commit's page on the host. */
export const gitCommitUrl = ({ url, host }: Pick<WikiGitSync, "url" | "host">, commit: string) =>
  url && `${url}/${{ github: "commit", gitlab: "-/commit", bitbucket: "commits", git: "commit" }[host]}/${commit}`;

/** The repository with the folder in it, as one address: "acme/handbook/docs". */
export const syncPlace = ({ repoPath, directory }: Pick<WikiGitSync, "repoPath" | "directory">) =>
  directory === REPOSITORY_ROOT ? repoPath : `${repoPath}/${directory}`;

/** A folder of the repository, its root in words. */
export const repositoryFolder = (t: TFunction, path: string) =>
  path === REPOSITORY_ROOT ? t("wiki.gitSync.folderRoot") : path;

/** How often it runs by itself, or that it only does when someone asks (0). */
export const howOften = (t: TFunction, count: number) =>
  count ? t("wiki.gitSync.minutes", { count }) : t("wiki.gitSync.manual");

/** Someone behind a change: a person or an agent here, or the name its commit carries. */
export type SyncSomeone = NonNullable<WikiGitRunFile["by"]>;

/** Who changed the file in the repository: a member when the commit's address is one's. */
export const committer = ({ name, userId }: { name: string; userId?: string }): SyncSomeone =>
  userId ? { type: "person", id: userId } : { type: "git", name };

/** What happened on each side of a page that waits for a choice: "Ana mudou aqui há 2 h, Rui mudou no GitHub ontem". */
export function conflictSaid(
  t: TFunction,
  locale: string,
  { kind, wikiBy, gitBy }: WikiGitConflict,
  host: string,
  name: (someone: SyncSomeone) => string,
) {
  const when = (at: string) => relativeTime(t, locale, at);
  const there =
    kind === "deleted"
      ? t("wiki.gitSync.deletedThere", { host })
      : gitBy
        ? t("wiki.gitSync.changedThere", { name: name(committer(gitBy)), host, when: when(gitBy.at) })
        : t("wiki.gitSync.someoneThere", { host });
  return `${t("wiki.gitSync.changedHere", { name: name(wikiBy), when: when(wikiBy.at) })}, ${there}`;
}

/** When it last ran and when it runs again: "Última há 3 min, próxima em 12 min". Or since when it fails. */
export function syncTimes(t: TFunction, locale: string, sync: WikiGitSync, now = new Date()) {
  if (sync.failingSince) return t("wiki.gitSync.stoppedSince", { when: clockAt(locale, sync.failingSince, now) });
  const last = sync.lastSyncedAt && relativeTime(t, locale, sync.lastSyncedAt, now);
  const count = sync.nextSyncAt && Math.max(1, Math.ceil((Date.parse(sync.nextSyncAt) - now.getTime()) / 60_000));
  if (last && count) return t("wiki.gitSync.lastAndNext", { when: last, count });
  if (last) return t("wiki.gitSync.last", { when: last });
  return count ? t("wiki.gitSync.next", { count }) : t("wiki.gitSync.paused");
}

/** What a sync did, in one line: "2 páginas enviadas e 1 página recebida". */
export function syncSaid(t: TFunction, { pushed, pulled, moved, conflicts }: Omit<WikiGitSyncResult, "lastCommit">) {
  const parts = [
    pushed && t("wiki.gitSync.pagesSent", { count: pushed }),
    pulled && t("wiki.gitSync.pagesReceived", { count: pulled }),
    moved && t("wiki.gitSync.pagesMoved", { count: moved }),
    conflicts && t("wiki.gitSync.pagesDiffer", { count: conflicts }),
  ];
  return joinNames(
    parts.filter((part) => typeof part === "string"),
    t,
  );
}

/** Who is behind a run's changes, each once, in the order its files name them. */
export function runAuthors(files: WikiGitRunFile[]) {
  const seen = new Map<string, NonNullable<WikiGitRunFile["by"]>>();
  for (const { by } of files) if (by) seen.set(by.type === "git" ? `git:${by.name}` : by.id, by);
  return [...seen.values()];
}

/** The folders to pick from: the root first, and the chosen one even before it exists. */
export function syncFolders(folders: WikiGitFolder[] | undefined, chosen: string): (WikiGitFolder & { new?: true })[] {
  const listed = folders?.length ? folders : [{ path: REPOSITORY_ROOT, notes: 0 }];
  return listed.some(({ path }) => path === chosen) ? listed : [...listed, { path: chosen, notes: 0, new: true }];
}

/** Connecting a folder of the wiki, or all of it (""), to a repository. */
export function useWikiGitSetup(orgId: string, at?: string) {
  const [folder, setFolder] = useState(at);
  const connections = useConnections(orgId);
  const accounts = teamGitAccounts(connections.data ?? []);
  const [selected, setSelected] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [interval, setInterval] = useState(5);
  const connectionId = selected || (accounts.length === 1 ? accounts[0]?.id : "") || "";
  const account = accounts.find((item) => item.id === connectionId);
  const listing = useGitHubRepos(orgId, !!account && account.connector !== "git");
  const repositories = syncRepositories(account?.connector, listing.data);
  // One picked from the list is asked for at once, a typed one when the typing stops.
  const path = repoPath.trim();
  const still = useSettled(path, 600) === path || repositories.includes(path);
  const whole = !!account && !!path && (account.connector === "git" || path.includes("/"));
  const target = useSyncTarget(orgId, { connectionId, repoPath: path }, whole && still);
  const input: WikiGitSyncInput = {
    connectionId,
    repoPath: path,
    branch: target.branch,
    createBranch: target.newBranch || undefined,
    directory: target.folder,
    folder,
    intervalMinutes: interval || 5,
    enabled: interval > 0,
  };
  const ready =
    folder !== undefined &&
    whole &&
    still &&
    target.branches.isSuccess &&
    !!target.branch.trim() &&
    !!target.folder.trim();
  return {
    /** The wiki's folder that goes, "" for all of it. */
    folder,
    setFolder,
    accounts,
    connections,
    account,
    repositories,
    listing,
    input,
    ready,
    target,
    repoPath,
    setRepoPath: (value: string) => {
      setRepoPath(value);
      target.reset();
    },
    interval,
    setInterval,
    selectAccount: (id: string) => {
      setSelected(id);
      setRepoPath("");
      target.reset();
    },
  };
}

export type WikiGitAction =
  | { type: "connect"; input: WikiGitSyncInput }
  | { type: "run"; sync: string }
  /** How often. 0: only when someone asks. */
  | { type: "interval"; sync: WikiGitSync; minutes: number }
  | { type: "resolve"; id: string; resolution: WikiGitResolution }
  | { type: "disconnect"; sync: string };

/** The wiki's folders that have a repository, the whole wiki's first. */
export function useWikiGitSyncs(orgId: string, enabled = true) {
  const { wiki } = useApi();
  return useQuery({
    queryKey: keys.wikiGitSync(orgId),
    queryFn: () => wiki.gitSyncs(orgId),
    enabled,
    retry: false,
    refetchInterval: ({ state: { data } }) => (data?.some((sync) => sync.running) ? 2_000 : data?.length && 30_000),
  });
}

/** What someone does to a connection, or to make one. */
export function useWikiGitAction(orgId: string) {
  const { wiki } = useApi();
  const cache = useQueryClient();
  const queryKey = keys.wikiGitSync(orgId);
  /** What changed shows at once: the list is read again after it. */
  const show = (sync: WikiGitSync | null) =>
    sync &&
    cache.setQueryData<WikiGitSync[]>(queryKey, (all = []) =>
      all.some(({ id }) => id === sync.id) ? all.map((one) => (one.id === sync.id ? sync : one)) : [...all, sync],
    );
  return useMutation({
    mutationFn: async (command: WikiGitAction) => {
      switch (command.type) {
        case "connect": {
          const sync = await wiki.configureGitSync(orgId, command.input);
          show(sync);
          // It is connected by now: a first sync that fails is said where the sync is shown.
          return wiki.runGitSync(orgId, sync.id).catch(() => null);
        }
        case "run":
          return wiki.runGitSync(orgId, command.sync);
        case "interval": {
          const { id, connectionId, repoPath, branch, directory, folder } = command.sync;
          show(
            command.minutes
              ? await wiki.configureGitSync(orgId, {
                  connectionId,
                  repoPath,
                  branch,
                  directory,
                  folder,
                  intervalMinutes: command.minutes,
                  enabled: true,
                })
              : await wiki.setGitSyncEnabled(orgId, id, false),
          );
          return;
        }
        case "disconnect":
          await wiki.removeGitSync(orgId, command.sync);
          cache.setQueryData<WikiGitSync[]>(queryKey, (all) => all?.filter(({ id }) => id !== command.sync));
          cache.removeQueries({ queryKey: ["org", orgId, "wiki-git-conflict"] });
          return;
        case "resolve": {
          const sync = await wiki.resolveGitConflict(orgId, command.id, command.resolution);
          show(sync);
          if (sync && command.resolution.choice !== "git") return wiki.runGitSync(orgId, sync.id);
          return;
        }
      }
    },
    onError: async (error, command) => {
      if (command.type === "resolve" && errorCode(error) === "wiki.git_conflict_changed") {
        await cache.invalidateQueries({ queryKey: keys.wikiGitConflict(orgId, command.id) });
      }
      // It was there when the list was read.
      if (command.type === "connect" && errorCode(error) === "wiki.git_branch_missing") {
        const { connectionId, repoPath } = command.input;
        await cache.invalidateQueries({ queryKey: keys.wikiGitBranches(orgId, connectionId, repoPath) });
      }
    },
    onSettled: async (_result, _error, command) => {
      // A rejected push may still have brought in other pages. Refresh both the status and the wiki in that case.
      const changed = ["connect", "run", "resolve"].includes(command.type);
      await cache.invalidateQueries({ queryKey: changed ? keys.wiki(orgId) : queryKey });
    },
  });
}

/** A sync in one glance, the same word wherever it is listed. */
export type WikiGitState = "running" | "failed" | "choose" | "held" | "manual" | "pending" | "ok";
export const syncState = (sync: WikiGitSync): WikiGitState =>
  sync.running
    ? "running"
    : sync.lastError
      ? "failed"
      : sync.conflicts.length
        ? "choose"
        : sync.limited && !sync.sharesLimited
          ? "held"
          : !sync.enabled
            ? "manual"
            : sync.pendingCount
              ? "pending"
              : "ok";

export function syncStateSaid(t: TFunction, sync: WikiGitSync) {
  const said = {
    running: () => t("wiki.gitSync.running"),
    failed: () => t("wiki.gitSync.stopped"),
    choose: () => t("wiki.gitSync.toResolve", { count: sync.conflicts.length }),
    held: () => t("wiki.gitSync.held"),
    manual: () => t("wiki.gitSync.manual"),
    pending: () => t("wiki.gitSync.pending", { count: sync.pendingCount }),
    ok: () => t("wiki.gitSync.active"),
  };
  return said[syncState(sync)]();
}

/** What someone must act on comes first: where one line speaks for several folders, it is that one's. */
const URGENT: WikiGitState[] = ["failed", "choose", "held", "running", "pending", "manual", "ok"];
export const mostUrgentSync = (syncs: WikiGitSync[]) =>
  [...syncs].sort((a, b) => URGENT.indexOf(syncState(a)) - URGENT.indexOf(syncState(b)))[0];

/** One word for all of them, that sync's: `first`. What waits for a choice is counted in every folder. */
export function syncsSaid(t: TFunction, syncs: WikiGitSync[], first: WikiGitSync) {
  if (syncState(first) !== "choose") return syncStateSaid(t, first);
  return t("wiki.gitSync.toResolve", { count: syncs.reduce((n, sync) => n + sync.conflicts.length, 0) });
}

/** The wiki's folder a sync carries, or the whole wiki. */
export const syncedFolder = (t: TFunction, folder: string) => folder || t("wiki.gitSync.wholeWiki");

/** The folders to connect: the whole wiki first, then each folder, with the repository of those that have one. */
export function syncableFolders(folders: string[], syncs: Pick<WikiGitSync, "folder" | "repoPath">[]) {
  const taken = new Map(syncs.map(({ folder, repoPath }) => [folder, repoPath]));
  return ["", ...[...new Set(folders)].sort((a, b) => a.localeCompare(b))].map((folder) => ({
    folder,
    repoPath: taken.get(folder) ?? null,
  }));
}

/** A stretch of one side's text, and whether the other side has it too. */
export type SidePiece = { text: string; changed: boolean };
/** A part of the two texts: what each side has there, or how many equal lines were left out. */
export type SidesBlock = { fold: number } | { wiki: SidePiece[]; git: SidePiece[] };
/** Equal lines kept beside a change. */
const CONTEXT = 2;
/** Past this the two texts are shown whole: comparing them line by line would freeze the page. */
const LINE_PAIRS = 500_000;
/** How much of a line two versions of it share, and how far apart in a change they are looked for. */
const ALIKE = 0.4;
const NEAR_LINES = 20;
const NEW_LINE: SidePiece = { text: "\n", changed: false };

/** Two versions of a page as they are read side by side: what differs marked, long equal stretches folded. */
export function wikiGitSides(wiki: string, git: string): SidesBlock[] {
  const lines = comparedLines(wiki, git);
  const same = (text: string): SidePiece[] => [{ text, changed: false }];
  if (!lines) return [{ wiki: same(wiki), git: same(git) }];
  const blocks: SidesBlock[] = [];
  for (let at = 0; at < lines.length; ) {
    const equal = lines[at]?.kind === "same";
    let end = at;
    while (end < lines.length && (lines[end]?.kind === "same") === equal) end++;
    const run = lines.slice(at, end);
    if (equal) {
      const head = at ? CONTEXT : 0;
      const tail = end < lines.length ? CONTEXT : 0;
      const push = (some: typeof run) => {
        const text = some.map((line) => line.text).join("\n");
        if (some.length) blocks.push({ wiki: same(text), git: same(text) });
      };
      const fold = run.length - head - tail;
      if (fold > 2 && fold < lines.length) {
        push(run.slice(0, head));
        blocks.push({ fold });
        push(run.slice(run.length - tail));
      } else push(run);
    } else {
      const [gone, came] = (["del", "add"] as const).map((kind) =>
        run.filter((line) => line.kind === kind).map((line) => line.text),
      ) as [string[], string[]];
      blocks.push(changedSides(gone, came));
    }
    at = end;
  }
  return blocks;
}

/** Words two lines share, out of the longer one's. */
function likeness(a: string, b: string) {
  const left = a.split(/\s+/).filter(Boolean);
  const right = b.split(/\s+/).filter(Boolean);
  const words = new Set(right);
  return left.filter((word) => words.has(word)).length / Math.max(left.length, right.length, 1);
}

/** Lines that differ: a line rewritten is marked by its words, one the other side doesn't have, whole. */
function changedSides(gone: string[], came: string[]) {
  const wiki: SidePiece[] = [];
  const git: SidePiece[] = [];
  const line = (side: SidePiece[], pieces: SidePiece[]) => side.push(...(side.length ? [NEW_LINE] : []), ...pieces);
  const whole = (side: SidePiece[], lines: string[]) => {
    for (const text of lines) line(side, [{ text, changed: true }]);
  };
  let next = 0;
  for (const text of gone) {
    const near = came.slice(next, next + NEAR_LINES).map((other) => likeness(text, other));
    const best = Math.max(0, ...near);
    if (best < ALIKE) {
      whole(wiki, [text]);
      continue;
    }
    const at = next + near.indexOf(best);
    whole(git, came.slice(next, at));
    const words = diffWords(text, came[at] ?? "");
    line(wiki, ownPieces(text, words, "del"));
    line(git, ownPieces(came[at] ?? "", words, "add"));
    next = at + 1;
  }
  whole(git, came.slice(next));
  return { wiki, git };
}

/**
 * One side of a rewritten line, letter for letter. `diffWords` is made to be read in one flow, where the spaces around
 * a change may be the other side's: here only its letters are followed, and the spaces are the line's own.
 */
function ownPieces(line: string, words: ReturnType<typeof diffWords>, kind: "del" | "add") {
  const pieces: SidePiece[] = [];
  let at = 0;
  for (const word of words) {
    let letters = word.kind === kind || word.kind === "same" ? word.text.replace(/\s/g, "").length : 0;
    if (!letters) continue;
    let from = at;
    while (/\s/.test(line.charAt(from))) from++;
    if (from > at) pieces.push({ text: line.slice(at, from), changed: false });
    for (at = from; letters && at < line.length; at++) if (!/\s/.test(line.charAt(at))) letters--;
    pieces.push({ text: line.slice(from, at), changed: word.kind === kind });
  }
  if (at < line.length) pieces.push({ text: line.slice(at), changed: false });
  return pieces;
}

function comparedLines(wiki: string, git: string) {
  const left = wiki.split("\n");
  const right = git.split("\n");
  return left.length * right.length > LINE_PAIRS ? undefined : diffLines(left, right);
}

/** Both versions in one text, to be cut down to the one that stays: what is equal once, what differs from each. */
export const joinedSides = (wiki: string, git: string) =>
  comparedLines(wiki, git)
    ?.map((line) => line.text)
    .join("\n") ?? wiki;

/**
 * Joining the two versions by hand. It is for the revision the person saw: once either side changes again they are
 * back at the comparison, with what they had written kept.
 */
export function useWikiGitMerge({ revision, wikiBody, gitBody }: WikiGitConflictDetail, begun = false) {
  const [seen, setSeen] = useState(begun ? revision : undefined);
  const [draft, setDraft] = useState<string>();
  const start = useMemo(() => joinedSides(wikiBody, gitBody), [wikiBody, gitBody]);
  return {
    merging: seen === revision,
    body: draft ?? start,
    dirty: draft !== undefined && draft !== start,
    setBody: setDraft,
    begin: () => setSeen(revision),
    leave: () => setSeen(undefined),
    discard: () => {
      setDraft(undefined);
      setSeen(undefined);
    },
  };
}

export function useWikiGitConflict(orgId: string, id: string) {
  const { wiki } = useApi();
  return useQuery({
    queryKey: keys.wikiGitConflict(orgId, id),
    queryFn: () => wiki.gitConflict(orgId, id),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
