import { type Agent, type Artifact, useArtifacts } from "@agenteschat/client";
import { sortArtifacts } from "@agenteschat/client/lib/drive";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, PAGE_X, SCREEN_X, SearchField, SkeletonList } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { DriveFilters } from "../../drive/DriveFilters";
import { CardBones, DriveList } from "../../drive/DriveList";
import { useFolderActions } from "../../drive/folders";
import { type DriveType, driveShows, keepsLooking, matchesType } from "../../drive/logic";
import { useDriveView } from "../../drive/useDriveView";
import { useFileDoors } from "../../drive/useFileDoors";
import { LoadFailed, NoneHere, NoResults } from "../../shared/FirstUse";
import { useGrowingList, useNextPage, useOrgId } from "../../shared/hooks";
import { AgentIdentityBar } from "../AgentIdentityBar";
import { agentFilesFilters, isRefused } from "../sections";

const INITIAL_ROWS = 24;

export function AgentFilesView({ agent }: { agent: Agent }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const view = useDriveView();
  const [type, setType] = useState<DriveType>("all");
  const [q, setQ] = useState("");
  const listed = useDeferredValue(type);
  const search = useDeferredValue(q.trim());
  const order = useDeferredValue(view.order);

  const filters = useMemo(() => agentFilesFilters(agent.id, search, listed), [agent.id, search, listed]);
  const query = useArtifacts(orgId, filters);
  const { fetchNextPage } = query;
  const arrange = useFolderActions();
  const mayArrange = can(org, "upload_files");
  const menu = useCallback(
    (a: Artifact, open: () => void) => arrange.fileMenu(a, open, mayArrange),
    [arrange, mayArrange],
  );

  const files = useMemo(() => {
    const matches = (query.artifacts ?? []).filter((a) => matchesType(a, listed));
    return sortArtifacts(matches, order, i18n.language);
  }, [query.artifacts, listed, order, i18n.language]);

  const of = `${agent.id}\n${search}\n${listed}\n${order}`;
  const growing = useGrowingList(`${orgId}\n${of}`, INITIAL_ROWS);
  const drawn = useMemo(() => files.slice(0, growing.rows), [files, growing.rows]);
  const hasNextPage = Boolean(query.hasNextPage);
  const looking = keepsLooking({
    matched: files.length,
    wanted: growing.rows,
    hasNextPage,
    fetching: query.isFetching,
    placeholder: query.isPlaceholderData,
    failed: query.isError,
  });
  useEffect(() => {
    if (looking) void fetchNextPage();
  }, [looking, fetchNextPage]);

  const next = useNextPage(query);
  const doors = useFileDoors(files, menu);
  const clear = () => {
    setQ("");
    setType("all");
  };

  const refused = query.isError && isRefused(query.error);
  const unread = query.artifacts === undefined || query.isPlaceholderData;
  const filtered = search !== "" || listed !== "all";
  const shows = driveShows({
    loading: files.length === 0 && unread && !query.isError && !query.isPlaceholderData,
    failed: query.isError && files.length === 0,
    matched: files.length,
    hasNextPage,
    placeholder: query.isPlaceholderData,
    filtered,
  });
  const goesOn = growing.rows < files.length || hasNextPage;

  return (
    <View>
      <AgentIdentityBar agent={agent} inset />
      {refused ? (
        <View style={styles.pad}>
          <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
        </View>
      ) : shows === "failed" ? (
        <View style={styles.pad}>
          <LoadFailed error={query.error} onRetry={() => void query.refetch()} size="page" />
        </View>
      ) : (
        <>
          {shows === "empty" && !filtered ? null : (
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
              <DriveFilters value={type} onChange={setType} counts={query.counts} view={view.items} />
            </>
          )}
          {shows === "loading" ? (
            view.look === "grid" ? (
              <CardBones />
            ) : (
              <View style={styles.pad}>
                <SkeletonList rows={5} />
              </View>
            )
          ) : shows === "empty" ? (
            <View style={styles.pad}>
              <EmptyState
                size="panel"
                icon="drive"
                title={t("agentPage.files.empty")}
                subtitle={t("agentPage.files.emptyText", agentGrammar(agent.name))}
              />
            </View>
          ) : shows === "noMatch" ? (
            <View style={styles.pad}>
              {search ? (
                <NoResults
                  title={t("drive.noResults")}
                  subtitle={t("drive.noResultsHint")}
                  label={t("filters.clearAll")}
                  onPress={clear}
                />
              ) : (
                <NoneHere title={t("mobile.drive.noResults")} />
              )}
            </View>
          ) : (
            <>
              <DriveList files={drawn} order={order} look={view.look} presence={undefined} doors={doors} />
              {goesOn ? (
                <View style={styles.more}>
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("mobile.drive.more")}
                    loading={next.asking || query.isFetchingNextPage}
                    onPress={() => {
                      if (growing.rows < files.length) growing.more();
                      else next.ask();
                    }}
                  />
                </View>
              ) : null}
            </>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: {
    paddingHorizontal: SCREEN_X,
  },
  search: {
    paddingHorizontal: PAGE_X,
    paddingBottom: SPACE[1],
  },
  more: {
    alignItems: "center",
    paddingTop: SPACE[4],
    paddingBottom: SPACE[2],
  },
});
