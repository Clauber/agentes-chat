import type { SearchHit, SearchKind, SearchSort } from "@agenteschat/client";
import { useChannels, useDms, useSearch } from "@agenteschat/client";
import {
  dedupe,
  formatSearch,
  hasSearch,
  parseSearch,
  rememberSearch,
  type SearchChip,
  type SearchDirectory,
  type SearchPlace,
  searchFilterInput,
  searchSortFor,
  searchWords,
} from "@agenteschat/client/lib/search-filters";
import { linkOptions, useRouter } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { STORAGE_KEYS, storage, storedStrings } from "@/lib/storage";

export type SearchFilter = "all" | "message" | "context_item" | "action";

export interface SearchSnapshot {
  orgId: string;
  userId: string;
  input: string;
  chips: SearchChip[];
  filter: SearchFilter;
  sort: SearchSort | null;
  scroll?: number;
  focus?: string;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    workspaceSearch?: SearchSnapshot;
  }
}
export const SEARCH_KINDS: Record<SearchFilter, SearchKind[]> = {
  all: ["action", "message", "context_item"],
  message: ["message"],
  context_item: ["context_item"],
  action: ["action"],
};
/** The team's outside actions (ADR 0064) come first: "has anyone already…?" is what they answer. */
const ORDER: SearchKind[] = ["action", "message", "context_item"];
/** The server's most per filtered search: a full page reads "100+". */
export const SEARCH_PAGE = 100;

/** Hits grouped by kind (the team's actions first), each group in the order the server ranked it. */
export function groupHits(hits: SearchHit[]) {
  const groups = new Map<SearchKind, SearchHit[]>();
  for (const h of hits) groups.set(h.kind, [...(groups.get(h.kind) ?? []), h]);
  const rank = (k: SearchKind) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b));
}

/**
 * Where a hit opens, at its message: a reply in its thread, a DM's message in the DM (the channel route only knows
 * channels), the rest in its channel. Null when its place isn't one the person is in.
 */
export function hitLink(
  orgId: string,
  hit: SearchHit,
  channelId?: string,
  dm?: { type: "person" | "agent"; id: string },
) {
  if (!channelId) return null;
  const m = hit.kind === "message" ? (hit.messageId ?? undefined) : undefined;
  const search = m ? { m } : {};
  if (m && hit.threadId && hit.threadId !== m)
    return linkOptions({ to: "/org/$orgId/threads/$threadId", params: { orgId, threadId: hit.threadId }, search });
  if (dm?.type === "agent")
    return linkOptions({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId, agentId: dm.id }, search });
  if (dm) return linkOptions({ to: "/org/$orgId/dm/person/$userId", params: { orgId, userId: dm.id }, search });
  return linkOptions({ to: "/org/$orgId/c/$channelId", params: { orgId, channelId }, search });
}

function useWorkspaceSearch() {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const channels = useChannels(org.id);
  const dms = useDms(org.id);
  const dir = useDirectory(org.id);
  const words = useMemo(() => searchWords(t), [t]);
  const places = useMemo<SearchPlace[]>(
    () => [
      ...(channels.data ?? []).map((c) => ({ id: c.id, name: c.name })),
      ...(dms.data ?? []).map((d) => ({ id: d.channelId, name: d.with.name, dm: true })),
    ],
    [channels.data, dms.data],
  );
  const directory = useMemo<SearchDirectory>(
    () => ({
      actors: [
        ...dir.members.map((m) => ({ type: "person" as const, id: m.userId, name: m.name, handle: m.handle })),
        ...dir.agents.map((a) => ({ type: "agent" as const, id: a.id, name: a.name, handle: a.handle })),
      ],
      places,
    }),
    [dir.members, dir.agents, places],
  );
  const recentKey = `${STORAGE_KEYS.searchRecent}.${me.user.id}.${org.id}`;
  const [recent, setRecent] = useState(() => storedStrings(recentKey));
  const saveRecent = (list: string[]) => {
    setRecent(list);
    if (list.length) storage.set(recentKey, JSON.stringify(list));
    else storage.remove(recentKey);
  };
  const [draft, setDraft] = useState<SearchSnapshot>({
    orgId: org.id,
    userId: me.user.id,
    input: "",
    chips: [],
    filter: "all",
    sort: null,
  });
  const { input, chips, filter, sort } = draft;
  const [mode, setMode] = useState<"search" | "commands">("search");
  const [committed, commit] = useState<SearchSnapshot | null>(null);
  const router = useRouter();
  const updateSearch = (next: SearchSnapshot) => {
    commit(next);
    const { href, state } = router.state.location;
    if (state.workspaceSearch) router.history.replace(href, { ...state, workspaceSearch: next });
  };
  const parsed = parseSearch(input, directory, words);
  const q = mode === "search" ? parsed.text : "";
  const effectiveSort = searchSortFor(sort, q);
  const previewChips = useMemo(
    () => dedupe([...chips, ...parseSearch(input, directory, words).chips]),
    [chips, input, directory, words],
  );
  const [shown, setShown] = useState(false);
  const request = useMemo(
    () => ({
      q,
      filters: previewChips.length || sort ? searchFilterInput(previewChips, effectiveSort) : undefined,
    }),
    [q, previewChips, sort, effectiveSort],
  );
  const previewKey = JSON.stringify(request);
  const [preview, setPreview] = useState<{ key: string; q: string; filters?: ReturnType<typeof searchFilterInput> }>({
    key: "",
    q: "",
  });
  useEffect(() => {
    if (!shown || mode !== "search") return;
    const timer = setTimeout(() => setPreview({ key: previewKey, ...request }), 250);
    return () => clearTimeout(timer);
  }, [previewKey, request, shown, mode]);
  const debouncing = preview.key !== previewKey;
  const showPreview = shown && mode === "search" && !debouncing && Boolean(preview.q.trim());
  const search = useSearch(
    org.id,
    showPreview ? preview.q : "",
    ["message"],
    showPreview ? preview.filters : undefined,
  );
  return {
    words,
    places,
    directory,
    recent,
    saveRecent,
    chips,
    setChips: (next: SearchChip[] | ((previous: SearchChip[]) => SearchChip[])) =>
      setDraft((previous) => ({ ...previous, chips: typeof next === "function" ? next(previous.chips) : next })),
    mode,
    setMode,
    input,
    setInput: (input: string) => setDraft((previous) => ({ ...previous, input })),
    q,
    filter,
    setFilter: (filter: SearchFilter) => setDraft((previous) => ({ ...previous, filter })),
    sort: effectiveSort,
    setSort: (sort: SearchSort | null) => setDraft((previous) => ({ ...previous, sort })),
    committed,
    commit,
    updateSearch,
    search,
    debouncing,
    hits: debouncing || search.isPlaceholderData || search.isError || mode !== "search" ? [] : (search.data ?? []),
    active: hasSearch(chips, q),
    filtered: chips.length > 0,
    setShown,
    snapshot: (): SearchSnapshot => draft,
    restore: (saved: SearchSnapshot) => {
      if (saved.orgId !== org.id || saved.userId !== me.user.id) return;
      setDraft(saved);
      setMode("search");
      commit(saved);
    },
    placeOf: (id: string | undefined) => places.find((p) => p.id === id),
    placesReady: channels.isSuccess && dms.isSuccess,
    dmWith: (id: string | undefined) => dms.data?.find((d) => d.channelId === id)?.with,
    remember: (value?: { chips: SearchChip[]; text: string }) => {
      const text = formatSearch(value?.chips ?? chips, value?.text ?? parsed.text);
      if (text) saveRecent(rememberSearch(recent, text));
    },
    pickRecent: (text: string) => {
      const parsed = parseSearch(text, directory, words);
      setDraft((previous) => ({ ...previous, chips: parsed.chips, input: parsed.text }));
      saveRecent(rememberSearch(recent, text));
    },
    clear: () => {
      const next = { ...draft, chips: [], input: "", focus: undefined, scroll: 0 };
      setDraft(next);
      updateSearch(next);
    },
  };
}

export type WorkspaceSearch = ReturnType<typeof useWorkspaceSearch>;

interface HeaderSearch extends WorkspaceSearch {
  /** "Filtros" in the results: back to the header's field with its menu open (the phone's sheet on a phone). */
  field: { current: { focus: () => void } | null };
}
/**
 * The header's search for the fields that read it: a store, not the context's value. Its chips and hits change as a
 * conversation opens (Find explicitly scopes the field to it) and as the channel list does, and a new value in a context this
 * high in the workspace would have React walk the whole tree under it, every conversation kept open, to find them.
 */
interface HeaderSearchStore {
  get(): HeaderSearch;
  set(next: HeaderSearch): void;
  subscribe(listener: () => void): () => void;
}

function createHeaderSearchStore(first: HeaderSearch): HeaderSearchStore {
  let current = first;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next) => {
      if (next === current) return;
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const HeaderSearchContext = createContext<HeaderSearchStore | null>(null);

export function HeaderSearchProvider({ children }: { children: ReactNode }) {
  const search = useWorkspaceSearch();
  const field = useRef<{ focus: () => void } | null>(null);
  const value = { ...search, field };
  const [store] = useState(() => createHeaderSearchStore(value));
  // Its fields hear of it as it commits, and are drawn again before the next paint.
  useLayoutEffect(() => store.set(value));
  return <HeaderSearchContext.Provider value={store}>{children}</HeaderSearchContext.Provider>;
}

const noSearch = () => null;
const noChanges = () => () => {};

/** Null outside a workspace's pages (the header shows no field there). */
export function useHeaderSearch(): HeaderSearch | null {
  const store = useContext(HeaderSearchContext);
  return useSyncExternalStore(store?.subscribe ?? noChanges, store?.get ?? noSearch);
}

/**
 * The header search as it is when called, for an effect: a conversation the pool shows again runs its effects before
 * it is drawn with what changed in the search while it was hidden.
 */
export function useHeaderSearchNow(): () => HeaderSearch | null {
  return useContext(HeaderSearchContext)?.get ?? noSearch;
}
