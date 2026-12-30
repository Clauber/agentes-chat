import { type DehydratedState, dehydrate, hashKey, hydrate, type Query, type QueryClient } from "@tanstack/react-query";
import type { DashboardList } from "../dashboards/types";
import { actionCardOf } from "../lib/action-cards";
import { artifactRefs, isCardKind } from "../lib/artifacts";
import { DRIVE_LATEST } from "../lib/drive";
import { markSaved } from "../lib/timeline";
import { ApiError } from "./http";
import { keys, ME_HASH } from "./keys";
import { MISSIONS_WAITING_COUNT } from "./missions";
import { bootListKeys, bootsUnderWay } from "./queries";
import type { Approval, Artifact, ArtifactPage, Me, Message } from "./types";

/**
 * A snapshot of the conversations on this device: opening the app shows the
 * last lists and recent chats at once, then they revalidate (the server stays
 * the source of truth; `SnapshotOptions.revalidate` says when). Each app brings
 * its own storage (IndexedDB on the web, a key-value file the phone reads
 * before its first frame).
 *
 * Only an allow-list is kept: the signed-in person, the conversation lists,
 * agents and people, the sidebar's tools and counts, and the latest messages
 * of the most recent chats. It belongs to one person: dropped when `me` leaves
 * the cache (`qc.clear()` on sign-out, sign-in or a 401), comes back as
 * someone else, or waits for its deletion.
 */
export interface SnapshotStorage {
  read(): Promise<string | null>;
  /**
   * The saved string at once, where the storage can answer synchronously (the phone's key-value file): the app puts it
   * in the cache before its first frame (`restoreSaved`).
   */
  readNow?(): string | null;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
  /**
   * Optional per-conversation storage (tier 2): keeps each chat's messages, threads, consultations, and cards in its
   * own key so cold start parses only the lightweight home shell. A chat outside the initial memory
   * budget can still arrive from disk while the server request is in flight.
   */
  chats?: SnapshotPages;
  /**
   * Optional, beside `chats`: the first page of the app's other tabs (`SnapshotTab`), each under its own key and read
   * by `hydrateTab` as it is about to be drawn, never with the shell.
   */
  tabs?: SnapshotPages;
}

/** One key per page, read and written on its own: a conversation's, a tab's. */
export interface SnapshotPages {
  readNow(page: string): string | null;
  read?(page: string): Promise<string | null>;
  write(page: string, value: string): Promise<void>;
  remove(page: string): Promise<void>;
}

/** Bump when a cached shape changes: older snapshots are ignored. */
export const SNAPSHOT_VERSION = 1;
/** Conversations kept, most recently updated first. */
export const SNAPSHOT_CHATS = 10;
/** Messages kept per conversation (the newest). */
export const SNAPSHOT_MESSAGES = 50;
/** Older snapshots are ignored (the app loads from the server). */
export const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A change's longest wait to be saved, unless the app asks for another (`SnapshotOptions.saveAfterMs`). */
const SAVE_DELAY_MS = 2_000;
/** A save that is due waits for a quiet moment of the thread, never longer than this. */
const IDLE_WAIT_MS = 5_000;

export interface SnapshotOptions {
  /**
   * How long after a change the next save runs; the changes in between ride along with it. A save is the whole
   * snapshot (every list and the recent chats turned into one string) on the thread that draws, so an app where that
   * thread also moves the screens (the phone) saves less often and on `flush` when it goes to the background.
   */
  saveAfterMs?: number;
  /**
   * What a restored query reads again. "all" (the default): every one, as it mounts, whatever its `staleTime` (a change
   * saved right before a reload, or made elsewhere, never sits behind a fresh snapshot). "stale": each keeps when it
   * was fetched, so its `staleTime` decides as it mounts, and the app asks for the rest itself once it is in view
   * (`revalidateRestored`): a launch's first frames draw from the snapshot without a request for every list.
   */
  revalidate?: "all" | "stale";
  /** Maximum conversations kept (defaults to `SNAPSHOT_CHATS`). Tier-2 storage can keep more at zero startup cost. */
  maxChats?: number;
}

type IdleCallbacks = {
  requestIdleCallback?: (run: () => void, options: { timeout: number }) => unknown;
  cancelIdleCallback?: (handle: unknown) => void;
};

/**
 * Runs `run` once the thread is idle (at the latest after `waitMs`) where the platform says when (a browser, the
 * phone), else on the next turn. Never at once, so the caller holds the returned cancel before `run` can start.
 */
export function whenIdle(run: () => void, waitMs = IDLE_WAIT_MS): () => void {
  const idle = globalThis as unknown as IdleCallbacks;
  if (typeof idle.requestIdleCallback === "function") {
    try {
      const handle = idle.requestIdleCallback(run, { timeout: waitMs });
      return () => idle.cancelIdleCallback?.(handle);
    } catch {
      // A platform that has the call but can't serve it: the next turn instead.
    }
  }
  const timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
}

/** A saved snapshot, read and checked (`readSnapshot`). */
export interface SavedSnapshot {
  v: number;
  /** When the newest of what it holds was read, never when it was written (`lastRead`). */
  savedAt: number;
  owner: string;
  /** Chat keys (`<orgId>/<channelId>`) stored individually in `storage.chats` (tier 2). */
  chats?: string[];
  /** Tabs (`<orgId>/<tab>`) stored individually in `storage.tabs`, each with when its list was last read. */
  tabs?: Record<string, number>;
  state: DehydratedState;
}

/** A single page's tier-2 snapshot (`SnapshotPages`). */
interface SavedPage {
  v: number;
  savedAt: number;
  owner: string;
  state: DehydratedState;
}

function readPage(raw: string | null, expectedOwner: string, now = Date.now()): SavedPage | null {
  if (!raw) return null;
  let saved: SavedPage;
  try {
    saved = JSON.parse(raw) as SavedPage;
  } catch {
    return null;
  }
  if (!saved || saved.v !== SNAPSHOT_VERSION || saved.owner !== expectedOwner) return null;
  if (!(now - saved.savedAt <= SNAPSHOT_MAX_AGE_MS)) return null;
  if (!Array.isArray(saved.state?.queries)) return null;
  return saved;
}

/**
 * The saved string as a snapshot to restore: null when there is none, or it can't be read, is another version, is
 * older than `SNAPSHOT_MAX_AGE_MS`, or belongs to an account waiting for its deletion (such a snapshot is to be wiped).
 */
export function readSnapshot(raw: string | null, now = Date.now()): SavedSnapshot | null {
  if (!raw) return null;
  let snapshot: SavedSnapshot;
  try {
    snapshot = JSON.parse(raw) as SavedSnapshot;
  } catch {
    return null;
  }
  if (!snapshot || snapshot.v !== SNAPSHOT_VERSION || !(now - snapshot.savedAt <= SNAPSHOT_MAX_AGE_MS)) return null;
  if (!Array.isArray(snapshot.state?.queries)) return null;
  const saved = snapshot.state.queries.find((q) => q.queryHash === ME_HASH)?.state.data as Me | null | undefined;
  // `save` keeps no account that waits for its deletion, but a snapshot an older version of the app wrote can.
  if (saved?.user.deletion) return null;
  return snapshot;
}

/**
 * `["org", orgId, <list>]`: the lists the shell and the chat need right away. Where I put the sidebar's tools too, and
 * the overview with its count of the approvals waiting for me, so no tool moves in once the server answers; my
 * favorites, whose strip over the phone's conversations came in with the server's answer and pushed every row down, one
 * of them maybe under a finger, and the last places I was, above them too; the agents' sectors, which part the phone's
 * conversations and its agents; how I look at Tarefas, so the board doesn't open as the default and then turn into
 * my list; and the people I blocked (ADR 0347), so what they wrote in the kept chats opens folded, with no network too.
 */
const ORG_LISTS = new Set([
  "channels",
  "dms",
  "agents",
  "agent-groups",
  "members",
  "team",
  "detail",
  "sidebar-items",
  "sidebar-view",
  "recents",
  "overview",
  "issues-view",
  "person-blocks",
]);
/**
 * `["org", orgId, "channel", channelId, <part>]`: kept for the chats in the snapshot. With its messages, what changes
 * their rows (the agents' questions to each other here, and the threads' links below, `chatThreads`): a chat opened
 * from the snapshot shows its rows whole, and none grows under the person once the server answers.
 */
const CHAT_PARTS = new Set(["messages", "roster", "members", "consultations"]);

/** What the server says of a list that isn't this person's to see any more: signed out, not allowed there, gone. */
const REFUSALS = new Set([401, 403, 404, 410]);
const isRefused = (q: Query) => q.state.error instanceof ApiError && REFUSALS.has(q.state.error.status);
/**
 * Loaded, whatever became of a later read: with no network every read fails, and the lists they had are what the next
 * opening shows. What the server refused isn't kept.
 */
const isLoaded = (q: Query) => q.state.data != null && !isRefused(q);
/** As old as the newest of these: saved again and again with no network, a snapshot still reaches its age. */
const lastRead = (queries: Query[]) => Math.max(...queries.map((q) => q.state.dataUpdatedAt));

const isMe = (key: readonly unknown[]) => key.length === 1 && key[0] === "me";
/**
 * `["org", orgId, "boot"]`: a workspace's first screen came in one read (ADR 0268), written once its lists are, with
 * the ones it brought (their hashes).
 */
const isBoot = (key: readonly unknown[]) => key.length === 3 && key[0] === "org" && key[2] === "boot";
/** `["org", orgId, "threads", "channel", channelId, "all"]`: a chat's threads, for the links under their roots. */
const chatThreads = (key: readonly unknown[]) =>
  key.length === 6 && key[0] === "org" && key[2] === "threads" && key[3] === "channel" && key[5] === "all"
    ? { chat: `${key[1]}/${key[4]}`, part: "threads" }
    : null;
const chatPart = (key: readonly unknown[]) =>
  key.length === 5 && key[0] === "org" && key[2] === "channel" && CHAT_PARTS.has(key[4] as string)
    ? { chat: `${key[1]}/${key[3]}`, part: key[4] as string }
    : chatThreads(key);
const isOrgList = (key: readonly unknown[]) => key.length === 3 && key[0] === "org" && ORG_LISTS.has(key[2] as string);
/** `["org", orgId, "missions", "list", <query>]`: only the sidebar's count of the missions waiting for me. */
const WAITING_COUNT = JSON.stringify(MISSIONS_WAITING_COUNT);
const isWaitingCount = (key: readonly unknown[]) =>
  key.length === 5 && key[0] === "org" && key[2] === "missions" && key[3] === "list" && key[4] === WAITING_COUNT;
/**
 * `["org", orgId, "threads", "list", <filters>]`: the threads and missions of the conversation list. Without them a
 * launch drew the list from its channels and DMs alone, and the threads came in from the server a moment later,
 * between them, moving every row under them (seen on a phone). Only their first page is written (`firstPage`).
 */
const isThreadList = (key: readonly unknown[]) =>
  key.length === 5 && key[0] === "org" && key[2] === "threads" && key[3] === "list";
/** `["org", orgId, "approvals"]`: every request I can see. */
const isRequests = (key: readonly unknown[]) => key.length === 3 && key[0] === "org" && key[2] === "approvals";
/** `["org", orgId, "dashboards", <part>, …]`: the list of boards, my own board, any other one. */
const boardPart = (key: readonly unknown[]) => (key[0] === "org" && key[2] === "dashboards" ? key[3] : null);
/** Always kept (a chat's parts only for the most recent chats, a board only where the home shows it: `shellOf`). */
const isKept = (key: readonly unknown[]) =>
  isMe(key) || isOrgList(key) || isWaitingCount(key) || isThreadList(key) || boardPart(key) === "list";

/**
 * What a launch draws around the chats: the lists always kept, the board each home shows (the one its list of boards
 * names, else my own) and my own anyway, which says what Início shows and in what order. Without them the phone held
 * empty cards over the conversations at every opening, and for who has no widget the one row that stands there pulled
 * the whole list up once the server answered.
 */
function shellOf(loaded: Query[]): Query[] {
  const onHome = new Set<string>();
  for (const q of loaded) {
    if (boardPart(q.queryKey) !== "list") continue;
    const orgId = q.queryKey[1] as string;
    const chosen = (q.state.data as DashboardList).homeDashboardId;
    onHome.add(hashKey(keys.dashboardHome(orgId)));
    if (chosen) onHome.add(hashKey(keys.dashboard(orgId, chosen)));
  }
  return loaded.filter((q) => isKept(q.queryKey) || onHome.has(q.queryHash));
}

/** A paged list's first page only: the newest, what a launch shows; the rest loads as the person scrolls. */
export function firstPage(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const { pages, pageParams } = data as { pages?: unknown; pageParams?: unknown };
  if (!Array.isArray(pages) || !Array.isArray(pageParams)) return data;
  return { pages: pages.slice(0, 1), pageParams: pageParams.slice(0, 1) };
}

/** A tab besides the conversations whose first page is kept (`SnapshotStorage.tabs`). */
export type SnapshotTab = "inbox" | "drive";
/**
 * What each tab draws from: its own list, and what is read beside it. A tab is kept once its own list loaded: the rest
 * is read by other screens too, and alone it would leave the tab half drawn. With the inbox goes what waits for me,
 * which the rows of the conversations and of the agents say as well.
 */
const TABS: Record<
  SnapshotTab,
  (orgId: string) => { list: readonly unknown[]; beside: readonly (readonly unknown[])[] }
> = {
  inbox: (orgId) => ({
    list: keys.notificationList(orgId, "all"),
    beside: [
      keys.notificationList(orgId, "waiting"),
      keys.approvals(orgId),
      keys.missionList(orgId, JSON.stringify({ status: "waiting_you" })),
      keys.aiStatus(orgId),
    ],
  }),
  drive: (orgId) => ({
    list: keys.artifactList(orgId, { folderId: null }),
    beside: [keys.artifactList(orgId, DRIVE_LATEST), keys.driveFolders(orgId)],
  }),
};
const TAB_NAMES = Object.keys(TABS) as SnapshotTab[];
/** The lists the tabs draw from, a file's preview among the files: a change in one is worth the next save. */
const TAB_LISTS = new Set(["notifications", "approvals", "missions", "credentials", "artifacts"]);
const isOfTabs = (key: readonly unknown[]) => key[0] === "org" && TAB_LISTS.has(key[2] as string);
/** The tab (`<orgId>/<tab>`) whose own list this is. */
function tabOf(key: readonly unknown[]): string | null {
  if (!isOfTabs(key)) return null;
  const orgId = key[1] as string;
  const tab = TAB_NAMES.find((name) => hashKey(TABS[name](orgId).list) === hashKey(key));
  return tab ? `${orgId}/${tab}` : null;
}
/** The page kept under its own key (a chat's, a tab's) whose own list this is. */
function pageOf(key: readonly unknown[]): string | null {
  const chat = chatPart(key);
  return chat?.part === "messages" ? chat.chat : tabOf(key);
}
/** The files of each of the Drive's lists whose previews are kept with it: about what a phone shows as it opens. */
const TAB_PREVIEWS = 8;
/** The first of a list's files, the latest first. */
const filesShown = (list: Query): Artifact[] =>
  [...((list.state.data as { pages: ArtifactPage[] }).pages[0]?.artifacts ?? [])]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, TAB_PREVIEWS);
/** The longest preview or request kept, in characters: a whole long document comes with the server's answer. */
const TAB_ITEM_CHARS = 12_000;
/** Whether a file's content or a request is short enough to keep: counted until it isn't, never written out whole. */
function isShort(value: unknown): boolean {
  let left = TAB_ITEM_CHARS;
  const count = (part: unknown): boolean => {
    left -= typeof part === "string" ? part.length : 1;
    return left >= 0 && (typeof part !== "object" || part === null || Object.values(part).every(count));
  };
  return count(value);
}

/** The tabs in memory, by `<orgId>/<tab>`, each with its own list first. */
function tabsIn(loaded: Query[]): Map<string, [Query, ...Query[]]> {
  const byHash = new Map(loaded.map((q) => [q.queryHash, q]));
  const found = (key: readonly unknown[]) => byHash.get(hashKey(key)) ?? [];
  const tabs = new Map<string, [Query, ...Query[]]>();
  for (const orgId of new Set(loaded.flatMap((q) => (q.queryKey[0] === "org" ? [String(q.queryKey[1])] : [])))) {
    for (const tab of TAB_NAMES) {
      const { list, beside } = TABS[tab](orgId);
      const own = byHash.get(hashKey(list));
      if (!own) continue;
      // The Drive's last files stand over its list, and most of them are in it too: each preview once.
      const lists = tab === "drive" ? [found(keys.artifactList(orgId, DRIVE_LATEST)), own].flat() : [];
      const previews = new Set(
        lists.flatMap(filesShown).flatMap((file) => found(keys.artifact(orgId, file.id, file.version))),
      );
      tabs.set(`${orgId}/${tab}`, [
        own,
        ...beside.flatMap(found),
        ...[...previews].filter((q) => isShort(q.state.data)),
      ]);
    }
  }
  return tabs;
}

/** A kept chat's cards at most (`cardQueries`, each with its state): a block's page can be large. */
const SNAPSHOT_CARDS = 40;

/**
 * What the kept chats' cards show (a live block, a vote, a question card: `["org", orgId, "artifacts", "one", …]`,
 * `polls`, `choices`, `blocks`), so a chat opened from the snapshot draws them whole too, never a file's tile that
 * turns into the card when the server answers.
 */
function indexCardQueries(loaded: Query[]): Map<string, Query[]> {
  const index = new Map<string, Query[]>();
  for (const q of loaded) {
    const [org, orgId, list, a, b] = q.queryKey;
    if (org !== "org") continue;
    let id: string | null = null;
    if (list === "artifacts" && a === "one" && typeof b === "string" && isCardKind((q.state.data as Artifact).kind)) {
      id = b;
    } else if ((list === "polls" || list === "choices" || list === "blocks") && typeof a === "string") {
      id = a;
    }
    if (!id) continue;
    const key = `${orgId}/${id}`;
    let bucket = index.get(key);
    if (!bucket) {
      bucket = [];
      index.set(key, bucket);
    }
    bucket.push(q);
  }
  return index;
}

function cardQueriesFromIndex(index: Map<string, Query[]>, chats: Query[]): Query[] {
  if (index.size === 0) return [];
  const out: Query[] = [];
  const seen = new Set<string>();
  for (const q of chats) {
    if (chatPart(q.queryKey)?.part !== "messages" || !Array.isArray(q.state.data)) continue;
    for (const m of trimMessages(q.state.data as Message[])) {
      for (const ref of artifactRefs(m.meta)) {
        const hits = index.get(`${q.queryKey[1]}/${ref.id}`);
        if (!hits) continue;
        for (const hit of hits) {
          if (seen.has(hit.queryHash)) continue;
          seen.add(hit.queryHash);
          out.push(hit);
          if (out.length >= SNAPSHOT_CARDS * 2) return out;
        }
      }
    }
  }
  return out;
}

function cardQueries(loaded: Query[], chats: Query[]): Query[] {
  return cardQueriesFromIndex(indexCardQueries(loaded), chats);
}

/** The queries worth keeping: the allow-list, loaded, and only the chats most recently updated, with their cards. */
export function pickSnapshotQueries(queries: Query[], chats = SNAPSHOT_CHATS): Query[] {
  const loaded = queries.filter(isLoaded);
  const recent = loaded
    .filter((q) => chatPart(q.queryKey)?.part === "messages")
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .slice(0, chats)
    .map((q) => chatPart(q.queryKey)?.chat);
  const kept = new Set(recent);
  const picked = [
    ...shellOf(loaded),
    ...loaded.filter((q) => {
      const c = chatPart(q.queryKey);
      return c !== null && kept.has(c.chat);
    }),
  ];
  return [...picked, ...cardQueries(loaded, picked)];
}

/** A conversation's newest messages, without the ones still sending or that failed (they live in memory only). */
export const trimMessages = (list: Message[], max = SNAPSHOT_MESSAGES): Message[] =>
  list.filter((m) => !m.local).slice(-max);

/** The requests a message's card names, asked anywhere: the right hand's card of approvals, or its summary's. */
function requestsNamed(m: Message): string[] {
  const card = actionCardOf(m.meta);
  if (card?.kind === "approvals") return card.approvalIds;
  return card?.kind === "team_week" ? card.rows.flatMap((r) => (r.kind === "approvals" ? r.approvalIds : [])) : [];
}

/** Whether a kept conversation shows this request, by its place in it or in a card that names it. */
type Shows = (orgId: unknown, a: Pick<Approval, "id" | "channelId" | "messageId">) => boolean;
/**
 * What is kept of the requests: the ones that wait and, of the decided ones, those a kept conversation shows, so its
 * cards open as they ended. What each would do goes with it, never what a tool answered.
 */
const keptRequests = (q: Pick<Query, "queryKey">, list: Approval[], shows: Shows): Approval[] =>
  list
    .filter((a) => a.status === "pending" || shows(q.queryKey[1], a))
    .map((a) => (a.result?.text ? { ...a, result: { ...a.result, text: "" } } : a))
    .filter(isShort);

/** A list whose last read failed, as it was before that read. */
const BEFORE_FAILURE = { status: "success", error: null, fetchFailureCount: 0, fetchFailureReason: null } as const;

/** A query as written in the snapshot: the dehydrated query, its messages and paged lists cut to what a launch shows. */
function trimmed(q: DehydratedState["queries"][number], shows: Shows): DehydratedState["queries"][number] {
  // A failure marks its list to be read again: at a launch that is for `revalidate` to say, as for every other list.
  const state = q.state.status === "error" ? { ...q.state, ...BEFORE_FAILURE, isInvalidated: false } : q.state;
  if (chatPart(q.queryKey)?.part === "messages" && Array.isArray(state.data))
    return { ...q, state: { ...state, data: trimMessages(state.data as Message[]) } };
  if (isRequests(q.queryKey))
    return { ...q, state: { ...state, data: keptRequests(q, state.data as Approval[], shows) } };
  return { ...q, state: { ...state, data: firstPage(state.data) } };
}

export function createSnapshot(qc: QueryClient, storage: SnapshotStorage, options: SnapshotOptions = {}) {
  const saveAfterMs = options.saveAfterMs ?? SAVE_DELAY_MS;
  const keepAges = options.revalidate === "stale";
  const maxChats = options.maxChats ?? SNAPSHOT_CHATS;
  let owner: string | null = null;
  /** A save waiting for its time, then for a quiet moment (`whenIdle`). */
  let timer: ReturnType<typeof setTimeout> | null = null;
  let idle: (() => void) | null = null;
  /** Counts the wipes: a write that was on its way while one ran is taken back. */
  let wipes = 0;
  /**
   * Whether something kept changed since the last save, as `start` follows the cache: a flush with nothing new writes
   * nothing. Not followed (no `start`), a flush always writes.
   */
  let dirty = true;
  let following = false;
  /**
   * Each kept query as last written, by hash, with the state it was written from: a save turns into text only the
   * queries that changed since (a query's state is a new object at every change), the rest is the text it had. The
   * requests' text also changes with the conversations kept (`cut`: which of them it holds).
   */
  let written = new Map<string, { state: unknown; cut: string; json: string }>();
  /** Restored with their own ages (`revalidate: "stale"`) and not fetched since: what `revalidateRestored` reads. */
  let restored = new Set<string>();
  /** Put here from storage, with no answer from the server since (`isSaved`). */
  let unanswered = new Set<string>();
  /** The requests this launch took from storage: one of them may be named in a conversation not opened since. */
  let takenRequests = new Set<string>();
  /** Whether `revalidateRestored` has already run for this session (late tier-2 hydrations revalidate on mount). */
  let revalidated = false;
  /** Most-recently-used chat keys (`<orgId>/<channelId>`) currently persisted in tier-2 `storage.chats`. */
  let chatIndex: string[] = [];
  /** Tabs (`<orgId>/<tab>`) currently persisted in `storage.tabs`, each with when its list was last read. */
  let savedTabs = new Map<string, number>();
  /** Pages (chats, tabs) already hydrated (or checked and absent) in this session: repeated calls are O(1) no-ops. */
  let hydratedPages = new Set<string>();
  /** Last serialized query-hash signature per tier-2 page so unchanged ones are never re-written to storage. */
  let writtenPages = new Map<string, string>();
  /** Last written shell query-hash signature + index so a chat-only change doesn't rewrite the shell unnecessarily. */
  let writtenShellKey = "";

  const currentOwner = () => qc.getQueryData<Me | null>(["me"])?.user.id ?? null;
  /** What is in memory of the workspaces this person is in: nothing is kept of one they left. */
  const ownQueries = (me: Me) => {
    const mine = new Set<unknown>(me.organizations.map((org) => org.id));
    const all = qc.getQueryCache().getAll();
    return { mine, own: all.filter((q) => q.queryKey[0] !== "org" || mine.has(q.queryKey[1])) };
  };

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    idle?.();
    idle = null;
  };

  /**
   * Dehydrate once per save. Each dehydrate walks the entire query cache, even with a filter. A card
   * shared by two chats is encoded only once, but a change to it must still mark both chats dirty.
   */
  const serializeQueries = (groups: Query[][], shows: Shows = () => false) => {
    const nextWritten: typeof written = new Map();
    const changed = new Map<string, { state: unknown; cut: string }>();
    const cutOf = (q: Query) =>
      isRequests(q.queryKey) ? keptRequests(q, q.state.data as Approval[], shows).map((a) => a.id) : [];
    for (const queries of groups) {
      for (const q of queries) {
        const last = written.get(q.queryHash);
        const cut = cutOf(q).join(" ");
        if (last && last.state === q.state && last.cut === cut) nextWritten.set(q.queryHash, last);
        else changed.set(q.queryHash, { state: q.state, cut });
      }
    }
    if (changed.size > 0) {
      const state = dehydrate(qc, {
        shouldDehydrateQuery: (q) => changed.has(q.queryHash),
        // A request that waits for the network holds what it carries (a typed key, a header's value): never written.
        shouldDehydrateMutation: () => false,
      });
      for (const q of state.queries) {
        const from = changed.get(q.queryHash);
        if (from) nextWritten.set(q.queryHash, { ...from, json: JSON.stringify(trimmed(q, shows)) });
      }
    }
    written = nextWritten;
    return {
      dirty: (queries: Query[]) => queries.some((q) => changed.has(q.queryHash)),
      parts: (queries: Query[]) => queries.map((q) => nextWritten.get(q.queryHash)?.json).join(","),
    };
  };

  /** The monolithic snapshot as one string (used when `storage.chats` is not provided). */
  const serialize = (me: Me): string => {
    const picked = pickSnapshotQueries(ownQueries(me).own, maxChats);
    const { parts } = serializeQueries([picked]);
    return `{"v":${SNAPSHOT_VERSION},"savedAt":${lastRead(picked)},"owner":${JSON.stringify(me.user.id)},"state":{"mutations":[],"queries":[${parts(picked)}]}}`;
  };

  const removePages = async (store: SnapshotPages | undefined, pages: Iterable<string>) => {
    if (!store) return;
    await Promise.all([...pages].map((page) => store.remove(page).catch(() => {})));
  };

  const saveTiered = async (me: Me) => {
    const chatStore = storage.chats;
    if (!chatStore) return;
    const who = me.user.id;
    const { mine, own } = ownQueries(me);
    const loaded = own.filter(isLoaded);
    const refused = new Set(own.filter(isRefused).map((q) => pageOf(q.queryKey)));
    const stays = (page: string) => mine.has(page.slice(0, page.indexOf("/"))) && !refused.has(page);
    const shellQueries = shellOf(loaded);
    const activeChats = loaded
      .filter((q) => chatPart(q.queryKey)?.part === "messages")
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      .slice(0, maxChats)
      .map((q) => chatPart(q.queryKey)?.chat)
      .filter((c): c is string => Boolean(c));
    const activeSet = new Set(activeChats);
    // Preserve un-hydrated on-disk chats behind active ones so launching without opening a chat never drops it.
    const merged = [...activeChats, ...chatIndex.filter((c) => !activeSet.has(c) && stays(c))];
    const keptChats = merged.slice(0, maxChats);
    const evicted = chatIndex.filter((c) => !keptChats.includes(c));
    const byChat = new Map<string, Query[]>();
    for (const q of loaded) {
      const part = chatPart(q.queryKey);
      if (!part || !activeSet.has(part.chat)) continue;
      let list = byChat.get(part.chat);
      if (!list) {
        list = [];
        byChat.set(part.chat, list);
      }
      list.push(q);
    }

    const cardIndex = indexCardQueries(loaded);
    for (const group of byChat.values()) group.push(...cardQueriesFromIndex(cardIndex, group));
    const tabStore = storage.tabs;
    const tabs = tabStore ? tabsIn(loaded) : new Map<string, [Query, ...Query[]]>();
    // A chat on the device that wasn't opened since the launch keeps every request asked there, and those kept before
    // whatever chat they were asked in: which of them its messages show or name isn't known here.
    const unopened = new Set(keptChats.filter((c) => !byChat.has(c)));
    const said = new Set<string>();
    const named = new Set(unopened.size > 0 ? takenRequests : []);
    for (const q of [...byChat.values()].flat())
      if (chatPart(q.queryKey)?.part === "messages")
        for (const m of trimMessages(q.state.data as Message[])) {
          said.add(m.id);
          for (const id of requestsNamed(m)) named.add(id);
        }
    const { parts, dirty: changed } = serializeQueries(
      [shellQueries, ...byChat.values(), ...tabs.values()],
      (orgId, a) => named.has(a.id) || said.has(a.messageId ?? "") || unopened.has(`${orgId}/${a.channelId}`),
    );
    const at = wipes;
    const writes: Promise<void>[] = [];
    const writePage = (store: SnapshotPages, page: string, group: Query[], savedAt: number) => {
      const signature = group.map((q) => q.queryHash).join("\0");
      if (!changed(group) && writtenPages.get(page) === signature) return;
      const text = `{"v":${SNAPSHOT_VERSION},"savedAt":${savedAt},"owner":${JSON.stringify(who)},"state":{"mutations":[],"queries":[${parts(group)}]}}`;
      writes.push(store.write(page, text).catch(() => {}));
      writtenPages.set(page, signature);
    };

    for (const chat of activeChats) {
      const group = byChat.get(chat);
      if (group && group.length > 0) writePage(chatStore, chat, group, lastRead(group));
    }
    // As old as its own list: a tab the person stopped opening goes with its age, however often it is written.
    const keptTabs = new Map(savedTabs);
    for (const [tab, [list]] of tabs) keptTabs.set(tab, list.state.dataUpdatedAt);
    const now = Date.now();
    for (const [tab, read] of keptTabs) if (!stays(tab) || now - read > SNAPSHOT_MAX_AGE_MS) keptTabs.delete(tab);
    for (const [tab, group] of tabs) {
      const read = keptTabs.get(tab);
      if (tabStore && read !== undefined) writePage(tabStore, tab, group, read);
    }

    const pages = `"chats":${JSON.stringify(keptChats)},"tabs":${JSON.stringify(Object.fromEntries(keptTabs))}`;
    const shellSig = `${who}\0${pages}\0${shellQueries.map((q) => q.queryHash).join("\0")}`;
    if (changed(shellQueries) || writtenShellKey !== shellSig) {
      const shellText = `{"v":${SNAPSHOT_VERSION},"savedAt":${lastRead(shellQueries)},"owner":${JSON.stringify(who)},${pages},"state":{"mutations":[],"queries":[${parts(shellQueries)}]}}`;
      writes.push(storage.write(shellText).catch(() => {}));
      writtenShellKey = shellSig;
    }

    const goneTabs = [...savedTabs.keys()].filter((tab) => !keptTabs.has(tab));
    for (const page of [...evicted, ...goneTabs]) writtenPages.delete(page);
    writes.push(removePages(chatStore, evicted), removePages(tabStore, goneTabs));

    chatIndex = keptChats;
    savedTabs = keptTabs;
    await Promise.all(writes);
    if (wipes !== at) {
      await storage.remove().catch(() => {});
      await Promise.all([removePages(chatStore, keptChats), removePages(tabStore, keptTabs.keys())]);
    }
  };

  const save = async () => {
    dirty = false;
    const signedIn = qc.getQueryCache().get(ME_HASH);
    // While the server refuses the session, what is on the device stays as it was, for a new one or for the sign-out.
    const me = signedIn && !isRefused(signedIn) ? (signedIn.state.data as Me | null | undefined) : null;
    if (!me) return;
    // Waiting for its deletion: the server alone says so at every opening, never a copy from disk whose session may
    // have ended since.
    if (me.user.deletion) return wipe();
    owner = me.user.id;
    if (storage.chats) return saveTiered(me);
    const text = serialize(me);
    const at = wipes;
    await storage.write(text).catch(() => {});
    // Signed out while it was being written: nothing of that person stays.
    if (wipes !== at) await storage.remove().catch(() => {});
  };

  /** Time for the save that waited: it runs at the thread's next quiet moment. */
  const due = () => {
    timer = null;
    idle = whenIdle(() => {
      idle = null;
      void save();
    });
  };

  const wipe = async () => {
    const gone = [removePages(storage.chats, chatIndex), removePages(storage.tabs, savedTabs.keys())];
    owner = null;
    wipes += 1;
    written = new Map();
    writtenPages = new Map();
    writtenShellKey = "";
    restored = new Set();
    unanswered = new Set();
    takenRequests = new Set();
    revalidated = false;
    chatIndex = [];
    savedTabs = new Map();
    hydratedPages = new Set();
    cancel();
    await Promise.all([storage.remove().catch(() => {}), ...gone]);
  };

  /** Hydrates a state slice into `qc` with the configured revalidation semantics. */
  const hydrateState = (state: DehydratedState, invalidateImmediately: boolean) => {
    const cache = qc.getQueryCache();
    for (const q of state.queries) {
      if (chatPart(q.queryKey)?.part === "messages" && Array.isArray(q.state.data)) markSaved(q.state.data);
      if (isRequests(q.queryKey)) for (const a of q.state.data as Approval[]) takenRequests.add(a.id);
      const asked = cache.get(q.queryHash);
      // What the cache already has as new stays: the server's own answer, whole.
      if (!asked || asked.state.dataUpdatedAt < q.state.dataUpdatedAt) unanswered.add(q.queryHash);
      if (!asked || asked.state.data !== undefined) continue;
      // Already asked for, with nothing to show yet: `hydrate` would leave "nothing" as what a request called off goes
      // back to, and approving right after the app opened emptied the list until the server answered.
      qc.setQueryData(q.queryKey, q.state.data, { updatedAt: q.state.dataUpdatedAt });
      if (invalidateImmediately) asked.invalidate();
    }
    if (!invalidateImmediately) {
      // Each query keeps when it was fetched: its `staleTime` decides as it mounts, and `revalidateRestored` reads the
      // rest once the app is in view.
      hydrate(qc, state);
      // What the cache already had newer stays as it is, the snapshot's no more.
      for (const q of state.queries)
        if (cache.get(q.queryHash)?.state.dataUpdatedAt === q.state.dataUpdatedAt) restored.add(q.queryHash);
      return;
    }
    // Show what was saved right away, then revalidate every restored query against the server on mount regardless of
    // its `staleTime` (a change saved right before a reload, or elsewhere, must never sit behind a fresh snapshot).
    hydrate(qc, {
      ...state,
      queries: state.queries.map((q) => ({ ...q, state: { ...q.state, isInvalidated: true } })),
    });
  };

  /** Puts a saved snapshot in the cache, synchronously. */
  const put = (snapshot: SavedSnapshot) => {
    owner = snapshot.owner;
    chatIndex = Array.isArray(snapshot.chats) ? [...snapshot.chats] : [];
    savedTabs = new Map(Object.entries(snapshot.tabs ?? {}));
    hydrateState(snapshot.state, !keepAges);
  };

  /**
   * Puts a page kept under its own key in the cache, unless the cache already has what it is for (`key`): true when the
   * storage had it at hand. A miss starts a single cold read of a page known to be kept (`known`): the person can leave,
   * change accounts or get a fresh answer from the server before that read lands.
   */
  const openPage = (store: SnapshotPages, page: string, key: readonly unknown[], known: () => boolean): boolean => {
    if (!owner || hydratedPages.has(page)) return false;
    hydratedPages.add(page);
    if (qc.getQueryData(key) !== undefined) return false;
    const who = owner;
    const open = (raw: string | null) => {
      const saved = readPage(raw, who);
      if (!saved) {
        if (raw) void store.remove(page).catch(() => {});
        return false;
      }
      hydrateState(saved.state, !keepAges || revalidated);
      return true;
    };
    const warm = store.readNow(page);
    if (warm !== null) return open(warm);
    if (store.read && known()) {
      const at = wipes;
      void store
        .read(page)
        .then((raw) => {
          if (at !== wipes || owner !== who || currentOwner() !== who || !known()) return;
          if (qc.getQueryData(key) === undefined) open(raw);
        })
        .catch(() => {});
    }
    return false;
  };

  const revalidateRestored = (): Promise<void> => {
    revalidated = true;
    const hashes = restored;
    restored = new Set();
    for (const [orgId, over] of bootsUnderWay(qc)) {
      const its = bootListKeys(orgId).map((key) => hashKey(key));
      const waiting = its.filter((hash) => hashes.delete(hash));
      if (waiting.length === 0) continue;
      for (const hash of waiting) restored.add(hash);
      void over.then(revalidateRestored);
    }
    if (hashes.size === 0) return Promise.resolve();
    return qc.invalidateQueries({ predicate: (q) => hashes.has(q.queryHash) }, { cancelRefetch: false });
  };

  return {
    /** Puts the saved snapshot in the cache; false when there was none (or it was too old, or another version). */
    async restore(): Promise<boolean> {
      const at = wipes;
      const raw = await storage.read().catch(() => null);
      if (at !== wipes) return false;
      const snapshot = readSnapshot(raw);
      if (!snapshot) {
        if (raw) await wipe();
        return false;
      }
      put(snapshot);
      return true;
    },

    /**
     * Puts a snapshot already read (`readSnapshot`) in the cache at once, before the app's first frame: with a storage
     * that answers synchronously (`readNow`), the screens draw from it as they mount.
     */
    restoreSaved(snapshot: SavedSnapshot): void {
      put(snapshot);
    },

    /** Puts what was kept of a conversation in the cache, for one about to open; true when it was there at once. */
    hydrateChat(orgId: string, channelId: string): boolean {
      const chat = `${orgId}/${channelId}`;
      const key = ["org", orgId, "channel", channelId, "messages"];
      return storage.chats ? openPage(storage.chats, chat, key, () => chatIndex.includes(chat)) : false;
    },

    /** Puts what was kept of a tab in the cache, for one about to be drawn; true when it was there at once. */
    hydrateTab(orgId: string, tab: SnapshotTab): boolean {
      const page = `${orgId}/${tab}`;
      const { list } = TABS[tab](orgId);
      return storage.tabs ? openPage(storage.tabs, page, list, () => savedTabs.has(page)) : false;
    },

    /** Chat keys (`<orgId>/<channelId>`) known to be persisted in tier-2 storage, most recent first. */
    storedChats(): string[] {
      return [...chatIndex];
    },

    /**
     * Whether what the cache has of a list is still what was saved of it, whenever that was, with no answer from the
     * server since. Of some only a part is saved (of the decided requests, `keptRequests`): a screen that shows the
     * whole list waits for the server's. Told once the cache is followed (`start`).
     */
    isSaved: (key: readonly unknown[]): boolean => unanswered.has(hashKey(key)),

    /**
     * Reads again what came from the snapshot and wasn't fetched since (`revalidate: "stale"`): what is on screen now,
     * the rest as it mounts. For once the app is in view: the launch drew from the snapshot without waiting on it. The
     * lists of a first-screen read still on its way wait for it, and are asked for one by one only if it is slow.
     */
    revalidateRestored,

    /**
     * Saves after changes (`saveAfterMs` after the first one, at a quiet moment) and drops the snapshot with its owner.
     * Returns the stop.
     */
    start(): () => void {
      following = true;
      const off = qc.getQueryCache().subscribe((event) => {
        const q = event.query;
        if (q.queryHash === ME_HASH) {
          if (event.type === "removed") return void wipe();
          const who = currentOwner();
          if (event.type === "updated" && q.state.status === "success" && owner !== null && who !== owner) {
            // Signed out, or someone else on this device: nothing of the previous person stays.
            void wipe();
            if (who) void qc.resetQueries({ queryKey: ["org"] });
          }
        }
        if (event.type === "removed") {
          restored.delete(q.queryHash);
          unanswered.delete(q.queryHash);
          // A page nobody opened leaves the memory in a while: its copy here is what the next tap shows.
          const page = pageOf(q.queryKey);
          if (page) hydratedPages.delete(page);
        }
        // Only new data is worth a save: a request starting, failing or marked stale changes nothing kept.
        if (event.type !== "updated" || (event.action.type !== "success" && event.action.type !== "setState")) return;
        // Fetched from the server (not written into the cache by the app): no longer the snapshot's.
        if (event.action.type === "success" && !event.action.manual) {
          restored.delete(q.queryHash);
          unanswered.delete(q.queryHash);
        }
        // Nor is a list the first-screen read just brought: at every launch each was asked for again, one by one. The
        // conversations are still asked for: what is said between that answer and the socket's opening is in neither,
        // and a row would show the message before it, and one unread less, until the next.
        if (isBoot(q.queryKey) && Array.isArray(q.state.data)) {
          const orgId = q.queryKey[1] as string;
          const said = new Set([keys.channels(orgId), keys.dms(orgId)].map((key) => hashKey(key)));
          for (const hash of q.state.data as string[]) {
            unanswered.delete(hash);
            if (!said.has(hash)) restored.delete(hash);
          }
        }
        const ofTabs = storage.tabs !== undefined && isOfTabs(q.queryKey);
        if (!isKept(q.queryKey) && !chatPart(q.queryKey) && !boardPart(q.queryKey) && !ofTabs) return;
        dirty = true;
        if (!timer && !idle) timer = setTimeout(due, saveAfterMs);
      });
      return () => {
        following = false;
        off();
      };
    },

    /**
     * Saves now (the page is being hidden or the app goes to the background), if anything kept changed since the last
     * save: a stay away right after a save (the notification shade, a quick look at another app) has nothing new to
     * write, and what is written turns into text only the queries that changed.
     */
    flush: () => {
      cancel();
      return dirty || !following ? save() : Promise.resolve();
    },

    wipe,
  };
}

export type SnapshotController = ReturnType<typeof createSnapshot>;
