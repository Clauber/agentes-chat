import {
  type Agent,
  type Artifact,
  isLiveFileKind,
  LIVE_PRESENCE_BATCH,
  useArtifacts,
  useLivePresence,
} from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  Filters,
  RefreshControl,
  Refreshing,
  SCREEN_X,
  SearchField,
  SectionHeader,
  SkeletonList,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { DriveCard, driveRef, useDriveGrid } from "../drive/DriveCard";
import { useFolderActions } from "../drive/folders";
import {
  DRIVE_TYPES,
  type DriveDaySection,
  type DriveType,
  driveSections,
  driveView,
  GRID_GAP,
  gridRows,
  keepsLooking,
  matchesType,
} from "../drive/logic";
import { noteCardsScrolled } from "../files/pdf-preview";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useNextPage, useOrgId, usePullRefresh, useWhen } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { useLatest } from "../shared/parts";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { agentFilesFilters, isRefused } from "./sections";

const PAGE = 24;

const monthFormats = new Map<string, Intl.DateTimeFormat>();
const monthFormat = (locale: string, withYear: boolean) => {
  const key = `${locale}\n${withYear}`;
  let format = monthFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { month: "long", ...(withYear ? { year: "numeric" as const } : {}) });
    monthFormats.set(key, format);
  }
  return format;
};

export function AgentFilesView({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const when = useWhen();
  const { columns } = useDriveGrid();
  const arrange = useFolderActions();
  const [q, setQ] = useState("");
  const [type, setType] = useState<DriveType>("all");
  const [shown, setShown] = useState(PAGE);
  const search = useDeferredValue(q.trim());

  const filters = useMemo(() => agentFilesFilters(agent.id, search, type), [agent.id, search, type]);
  const list = useArtifacts(orgId, filters);
  const pull = usePullRefresh(list.refetch);
  const matches = useMemo(() => (list.artifacts ?? []).filter((a) => matchesType(a, type)), [list.artifacts, type]);
  const hasNextPage = Boolean(list.hasNextPage);
  const looking = keepsLooking({
    matched: matches.length,
    wanted: shown,
    hasNextPage,
    fetching: list.isFetching,
    placeholder: list.isPlaceholderData,
    failed: list.isError,
  });
  const next = useNextPage(list);
  const { fetchNextPage } = list;
  useEffect(() => {
    if (looking) void fetchNextPage();
  }, [looking, fetchNextPage]);

  const sections = useMemo(() => {
    const sorted = [...matches].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return driveSections(sorted.slice(0, shown));
  }, [matches, shown]);
  const shownRefs = useMemo(() => sections.flatMap((s) => s.items.map(driveRef)), [sections]);
  const liveIds = useMemo(
    () =>
      sections
        .flatMap((s) => s.items.filter((a) => isLiveFileKind(a.kind)).map((a) => a.id))
        .slice(0, LIVE_PRESENCE_BATCH),
    [sections],
  );
  const presence = useLivePresence(orgId, liveIds);

  const mayUpload = can(org, "upload_files");
  const fileMenu = useLatest((x: Artifact, open: () => void) => arrange.fileMenu(x, open, mayUpload));
  const refused = list.isError && isRefused(list.error);
  const view = driveView({
    loading: list.isLoading,
    failed: list.isError && matches.length === 0 && !refused,
    matched: matches.length,
    hasNextPage,
    placeholder: list.isPlaceholderData,
    filtered: search !== "" || type !== "all",
  });
  const bare = view === "empty" || refused;
  const visible = sections.reduce((n, s) => n + s.items.length, 0);

  const label = (s: DriveDaySection) =>
    s.label.kind === "month"
      ? monthFormat(when.locale, s.label.year !== new Date().getFullYear())
          .format(new Date(s.label.year, s.label.month, 1))
          .replace(/^./, (x) => x.toLocaleUpperCase())
      : t(`mobile.drive.section.${s.label.kind}`);

  const clear = () => {
    setQ("");
    setType("all");
    setShown(PAGE);
  };

  return (
    <PushedLargeTitle
      title={t("agentPage.tabs.files")}
      keyboard={!bare}
      {...(!refused
        ? { refreshControl: <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} /> }
        : {})}
      onScrollEnd={noteCardsScrolled}
    >
      <AgentIdentityBar agent={agent} inset />
      {!bare ? (
        <>
          <View style={styles.search}>
            <SearchField
              value={q}
              onChangeText={setQ}
              placeholder={t("mobile.drive.search")}
              accessibilityLabel={t("mobile.drive.search")}
              returnKeyType="search"
            />
          </View>
          <Filters
            items={DRIVE_TYPES.map((k) => ({ key: k, label: t(`mobile.drive.type.${k}`) }))}
            value={type}
            onChange={(k) => {
              setType(k as DriveType);
              setShown(PAGE);
            }}
          />
        </>
      ) : null}
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : view === "loading" ? (
        <SkeletonList rows={4} />
      ) : view === "failed" ? (
        <LoadFailed onRetry={() => void (list.isFetchNextPageError ? fetchNextPage() : list.refetch())} size="panel" />
      ) : view === "noMatch" ? (
        <NoResults
          size={search ? "panel" : "page"}
          icon={search ? "search" : "filter"}
          title={t("drive.noResults")}
          subtitle={t("drive.noResultsHint")}
          label={t("filters.clearAll")}
          onPress={clear}
        />
      ) : view === "empty" ? (
        <EmptyState
          size="panel"
          icon="drive"
          title={t("agentPage.files.empty")}
          subtitle={t("agentPage.files.emptyText", agentGrammar(agent.name))}
        />
      ) : (
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {sections.map((s) => (
            <View key={s.key}>
              <SectionHeader title={label(s)} count={s.items.length} />
              <View style={styles.grid}>
                {gridRows(s.items, columns).map((row) => (
                  <View key={row.map((a) => a.id).join(":")} style={styles.row}>
                    {row.map((a) => (
                      <DriveCard
                        key={a.id}
                        artifact={a}
                        wide={columns === 1}
                        siblings={shownRefs}
                        onLongPress={fileMenu}
                        present={presence.data?.[a.id]}
                      />
                    ))}
                    {row.length < columns ? <View style={styles.spacer} /> : null}
                  </View>
                ))}
              </View>
            </View>
          ))}
          {visible < matches.length || hasNextPage ? (
            <View style={styles.more}>
              <Button
                variant="secondary"
                size="sm"
                label={t("mobile.drive.more")}
                loading={list.isFetchingNextPage}
                onPress={() => {
                  setShown((n) => n + PAGE);
                  if (list.isError) next.ask();
                }}
              />
            </View>
          ) : null}
        </Refreshing>
      )}
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  search: {
    paddingHorizontal: SCREEN_X,
    paddingBottom: SPACE[2],
  },
  grid: {
    paddingHorizontal: SCREEN_X,
    gap: SPACE[4],
  },
  row: {
    flexDirection: "row",
    gap: GRID_GAP,
  },
  spacer: {
    flex: 1,
  },
  more: {
    flexDirection: "row",
    justifyContent: "center",
    paddingHorizontal: SCREEN_X,
    paddingTop: SPACE[4],
  },
});
