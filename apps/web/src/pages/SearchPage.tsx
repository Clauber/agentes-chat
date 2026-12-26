import { type SearchHit, useSearch } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import { hitText } from "@agenteschat/client/lib/media";
import {
  formatSearch,
  groupByChannel,
  hasSearch,
  parseSearch,
  SEARCH_SORTS,
  searchFilterInput,
  searchSortFor,
} from "@agenteschat/client/lib/search-filters";
import { Button, EmptyState, GroupHeading, List, PageHeader, Refreshing, Segmented, Select } from "@agenteschat/ui";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ActorAvatar } from "@/components/AgentAvatar";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import {
  groupHits,
  hitLink,
  SEARCH_KINDS,
  SEARCH_PAGE,
  useHeaderSearch,
  useHeaderSearchNow,
} from "@/hooks/useWorkspaceSearch";
import { usePageTitle } from "@/lib/page-title";

/**
 * "Buscar no workspace" (`GET …/search`, ADR 0123): words and filter chips (`from:`, `in:`, `has:`, `mentions:`,
 * dates, author type, pinned), recent searches, results by channel with a sort, each opening at its message.
 * Without chips it also finds the team's actions and context items, by kind. `scope`: opened from a channel or DM,
 * which starts as an `in:` chip.
 */
export function SearchPage({ scope }: { scope?: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  usePageTitle([t("searchPage.title")]);
  const ws = useHeaderSearch();
  if (!ws) throw new Error("SearchPage requires HeaderSearchProvider");
  const searchNow = useHeaderSearchNow();
  const router = useRouter();
  const page = useRef<HTMLDivElement>(null);
  const historySearch = useRouterState({ select: (state) => state.location.state.workspaceSearch });
  const saved = useRef(historySearch);
  const initialized = useRef(false);
  const savedScope = useRef(scope);
  const returned = useRef(false);
  useLayoutEffect(() => {
    const current = searchNow();
    if (!current || (scope && !ws.placesReady)) return;
    if (initialized.current && saved.current === historySearch && savedScope.current === scope) return;
    initialized.current = true;
    saved.current = historySearch;
    savedScope.current = scope;
    returned.current = false;
    const place = scope ? current.placeOf(scope) : undefined;
    if (scope && !place) {
      current.commit({ ...current.snapshot(), input: "", chips: [] });
      return;
    }
    if (historySearch) current.restore(historySearch);
    else {
      const snapshot = current.snapshot();
      const next =
        scope && place
          ? { ...snapshot, input: "", chips: [{ op: "in" as const, place }], filter: "all" as const, sort: null }
          : snapshot;
      current.restore(next);
      saved.current = next;
      router.history.replace(router.state.location.href, { ...router.state.location.state, workspaceSearch: next });
    }
  }, [searchNow, historySearch, router, scope, ws.placesReady]);
  useLayoutEffect(
    () =>
      router.subscribe("onRendered", () => {
        // The router resets main after cached results have already received focus.
        const scroller = page.current?.closest("main");
        if (scroller && returned.current && saved.current?.focus) scroller.scrollTop = saved.current.scroll ?? 0;
      }),
    [router],
  );
  useEffect(() => {
    if (returned.current || !saved.current?.focus || !search.isSuccess) return;
    const hit = page.current?.querySelector<HTMLElement>(`[data-search-hit="${CSS.escape(saved.current.focus)}"]`);
    if (!hit) return;
    hit.focus({ preventScroll: true });
    const scroller = page.current?.closest("main");
    if (scroller) scroller.scrollTop = saved.current.scroll ?? 0;
    returned.current = true;
  });
  const openHit = (hit: SearchHit) => {
    ws.remember({ chips: ws.committed?.chips ?? ws.chips, text: ws.committed?.input ?? ws.input });
    const next = {
      ...(ws.committed ?? ws.snapshot()),
      focus: hit.sourceId,
      scroll: page.current?.closest("main")?.scrollTop ?? 0,
    };
    saved.current = next;
    // Save the current entry synchronously. The link itself still runs navigation blockers.
    router.history.replace(
      router.state.location.href,
      { ...router.state.location.state, workspaceSearch: next },
      { ignoreBlocker: true },
    );
    router.history.flush();
  };
  const submitted = ws.committed ?? ws.snapshot();
  const { chips, filter } = submitted;
  const { placeOf, dmWith } = ws;
  const q = parseSearch(submitted.input, ws.directory, ws.words).text;
  const filtered = chips.length > 0;
  const sort = searchSortFor(submitted.sort, q);
  const unavailableScope = Boolean(
    scope && (!ws.placeOf(scope) || !initialized.current || savedScope.current !== scope),
  );
  const search = useSearch(
    org.id,
    unavailableScope ? "" : q,
    filtered ? ["message"] : SEARCH_KINDS[filter],
    !unavailableScope && (filtered || submitted.sort) ? searchFilterInput(chips, sort) : undefined,
  );
  const hits = unavailableScope || search.isPlaceholderData || search.isError ? [] : (search.data ?? []);
  const active = !unavailableScope && hasSearch(chips, q);
  const updateSearch = (next: typeof submitted) => {
    ws.commit(next);
    const state = { ...next, focus: undefined, scroll: page.current?.closest("main")?.scrollTop ?? 0 };
    saved.current = state;
    router.history.replace(router.state.location.href, {
      ...router.state.location.state,
      workspaceSearch: state,
    });
  };
  const setChips = (value: typeof chips | ((previous: typeof chips) => typeof chips)) => {
    const next = typeof value === "function" ? value(chips) : value;
    ws.setChips(next);
    updateSearch({ ...submitted, chips: next });
  };
  const setFilter = (value: typeof filter) => {
    ws.setFilter(value);
    updateSearch({ ...submitted, filter: value });
  };

  const results = (
    <Refreshing busy={active && search.isPlaceholderData} label={t("common.loading")}>
      {!active && (
        <EmptyState size="panel" icon="search">
          {t("searchPage.hint")}
        </EmptyState>
      )}
      {active && search.isLoading && <LoadingList count={4} avatar={false} />}
      {active && search.isError && <ErrorState error={search.error} onRetry={() => void search.refetch()} />}
      {active && search.isSuccess && hits.length === 0 && (
        <EmptyState size="panel" actions={<Button onClick={ws.clear}>{t("filters.clearSearch")}</Button>}>
          {t("common.noMatch", { q: formatSearch(chips, q) })}
        </EmptyState>
      )}
      {active && hits.length > 0 && (
        <div className="search-results__bar">
          <p className="small muted" style={{ margin: 0 }} role="status">
            {hits.length >= SEARCH_PAGE
              ? t("searchPage.countMore", { count: SEARCH_PAGE })
              : t("searchPage.count", { count: hits.length })}
          </p>
          {filtered && (
            <Button size="sm" variant="ghost" icon="close" onClick={() => setChips([])}>
              {t("searchPage.filtersApplied", { count: chips.length })}
            </Button>
          )}
          <Select
            size="sm"
            aria-label={t("searchPage.sort.label")}
            value={sort}
            onValueChange={(sort) => {
              ws.setSort(sort);
              updateSearch({ ...submitted, sort });
            }}
            options={SEARCH_SORTS.map((s) => ({ value: s, label: t(`searchPage.sort.${s}`) }))}
          />
        </div>
      )}
      {groupHits(hits).map(([kind, list]) =>
        kind === "message" ? (
          groupByChannel(list).map(([channelId, inChannel]) => {
            const place = placeOf(channelId);
            const heading = place
              ? place.dm
                ? t("searchPage.dm", { name: place.name })
                : `#${place.name}`
              : t("searchPage.kinds.message");
            return (
              <section key={`message-${channelId}`} className="section section--tight" aria-label={heading}>
                <GroupHeading title={heading} />
                <List>
                  {inChannel.map((h) => (
                    <HitRow
                      key={h.sourceId}
                      orgId={org.id}
                      hit={h}
                      channelId={channelId}
                      dm={dmWith(channelId)}
                      onOpen={openHit}
                    />
                  ))}
                </List>
              </section>
            );
          })
        ) : (
          <section
            key={kind}
            className="section section--tight"
            aria-label={t(`searchPage.kinds.${kind as "message"}`)}
          >
            <GroupHeading title={t(`searchPage.kinds.${kind as "message"}`)} />
            <List>
              {list.map((h) => {
                const c = placeOf(h.channelIds[0]);
                return (
                  <HitRow
                    key={`${h.kind}-${h.sourceId}`}
                    orgId={org.id}
                    hit={h}
                    channelId={h.channelIds[0]}
                    dm={dmWith(c?.id)}
                    channel={c?.name}
                    onOpen={openHit}
                  />
                );
              })}
            </List>
          </section>
        ),
      )}
    </Refreshing>
  );

  return (
    <div ref={page} className="page page--full">
      <PageHeader title={t("searchPage.title")} />
      {!filtered && (
        <Segmented
          value={filter}
          onValueChange={setFilter}
          label={t("searchPage.filter")}
          options={[
            { value: "all", label: t("searchPage.all") },
            { value: "action", label: t("searchPage.kinds.action") },
            { value: "message", label: t("searchPage.kinds.message") },
            { value: "context_item", label: t("searchPage.kinds.context_item") },
          ]}
        />
      )}
      {results}
    </div>
  );
}

/**
 * One hit: its author's face and name, when, the text. A message opens at itself: a reply in its thread, a DM's
 * message in the DM (the channel route only knows channels).
 */
function HitRow({
  orgId,
  hit,
  channelId,
  dm,
  channel,
  onOpen,
}: {
  orgId: string;
  hit: SearchHit;
  channelId?: string;
  /** Who the DM is with, when the hit's place is a DM. */
  dm?: { type: "person" | "agent"; id: string };
  /** Shown in the line (hits not grouped by channel). */
  channel?: string;
  onOpen: (hit: SearchHit) => void;
}) {
  const { t, i18n } = useTranslation();
  // An action's title is the tool's id: people see who did it instead.
  const meta = [
    hit.kind === "message" || hit.kind === "action" ? (hit.author?.name ?? null) : hit.title,
    channel ? t("searchPage.inChannel", { channel }) : null,
    relativeTime(t, i18n.language, hit.createdAt),
  ]
    .filter(Boolean)
    .join(" · ");
  // A message is a MediaRow: its face and who, where and when on one line, the words under them; other hits start
  // with their text.
  const body =
    hit.kind === "message" && hit.author ? (
      <span className="search-hit ac-mediarow ac-mediarow--row">
        <span className="ac-mediarow__face">
          <ActorAvatar actor={hit.author} name={hit.author.name} size="sm" />
        </span>
        <span className="ac-mediarow__head small muted">{meta}</span>
        <span className="ac-mediarow__body">{hitText(t, hit)}</span>
      </span>
    ) : (
      <span className="search-hit">
        <span className="list-col">
          <span className="small muted">{meta}</span>
          <span>{hitText(t, hit)}</span>
        </span>
      </span>
    );
  const link = hitLink(orgId, hit, channelId, dm);
  if (!link) return <div className="ac-list__row">{body}</div>;
  return (
    <Link {...link} onClick={() => onOpen(hit)} data-search-hit={hit.sourceId} className="ac-list__row">
      {body}
    </Link>
  );
}
