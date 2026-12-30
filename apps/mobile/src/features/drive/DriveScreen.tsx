import {
  type Artifact,
  isLiveFileKind,
  LIVE_PRESENCE_BATCH,
  useArtifact,
  useArtifacts,
  useLivePresence,
} from "@agenteschat/client";
import { DRIVE_LATEST, folderChildren, folderTrail } from "@agenteschat/client/lib/drive";
import { useNavigation } from "expo-router";
import { type ReactNode, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import {
  Button,
  EmptyState,
  PAGE_X,
  Refreshing,
  RoomyPage,
  SearchField,
  SkeletonList,
  SkeletonOver,
  TakesOver,
  useFirstLoad,
  useReducedMotion,
} from "@/ui";
import { FADE_IN, FADE_OUT, MOVES_WITH } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { noteCardsScrolled } from "../files/pdf-preview";
import { moreAction } from "../settings/parts";
import { BackClears } from "../shared/BackClears";
import { FirstUse, LoadFailed, NoneHere, NoResults } from "../shared/FirstUse";
import { useOrgId, usePullRefresh, useSavedTab } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { PlaceScreen } from "../shared/PlaceScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { RetryLine } from "../shared/TeamSkyEmpty";
import { useBarCreate, useInFront } from "../tabs/use-bar";
import { DriveFilters } from "./DriveFilters";
import { CardBones, DriveList } from "./DriveList";
import { type FileDoors, UploadingRow } from "./DriveRow";
import { FolderCards } from "./FolderCards";
import { backToFolder, FolderPath, useFolderActions } from "./folders";
import { type DriveType, driveBare } from "./logic";
import { RecentBones, RecentStrip } from "./RecentStrip";
import { useDriveCreate } from "./useDriveCreate";
import { type DriveFilesRead, useDriveFiles } from "./useDriveFiles";
import { useDriveView } from "./useDriveView";
import { useFileDoors } from "./useFileDoors";

/**
 * The Drive (ADR 0339): the workspace's files, each shown as its own page. Its top is a place of the app (`DrivePlace`);
 * a folder (`folderId`) is a page pushed over it, the system's back going up the path. `highlightId`: the file "View in
 * Drive" came from, which leads the strip and is marked in the list.
 */
export function DriveScreen({
  highlightId = null,
  folderId = null,
}: {
  highlightId?: string | null;
  folderId?: string | null;
}) {
  return (
    <SheetHostProvider>
      {folderId ? <FolderPage folderId={folderId} /> : <DrivePlace highlightId={highlightId} />}
    </SheetHostProvider>
  );
}

/**
 * The Drive's top. Its last files stand on it as cards, whatever folder they are in, the one an agent is writing now
 * leading (`RecentStrip`); the words under them choose one type of file in the whole Drive (`DriveFilters`), and with
 * none chosen come the folders and the files outside them, in Conversas' own rows. A press opens a file, a hold brings
 * its menu. The list opens with a screen of rows and grows as its end comes near. Its "+" is the Drive's own, for who
 * may add files; on a phone it is the bar's at the foot, and so is the search.
 */
function DrivePlace({ highlightId }: { highlightId: string | null }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  useSavedTab(orgId, "drive");
  const view = useDriveView();
  const [type, setType] = useState<DriveType>("all");
  const [q, setQ] = useState("");
  const whole = useCallback(() => {
    setType("all");
    setQ("");
  }, []);
  // The word answers the finger at once and the list follows, so a long one never holds it.
  const listed = useDeferredValue(type);
  const search = useDeferredValue(q.trim());
  const order = useDeferredValue(view.order);
  const list = useDriveFiles({ q: search, type: listed, folderId: null, order });
  const latest = useArtifacts(orgId, DRIVE_LATEST);
  const first = useAskedFor(orgId, highlightId, latest.artifacts);

  const arrange = useFolderActions();
  const browsing = search === "" && listed === "all";
  const folders = browsing ? (folderChildren(arrange.folders).get("") ?? []) : [];
  const making = useDriveCreate({ folderId: null, newFolder: arrange.newFolder, onSaved: list.refetch });
  const menu = (a: Artifact, open: () => void) => arrange.fileMenu(a, open, making.may);
  const doors = useFileDoors(list.files, menu);
  const stripDoors = useFileDoors(latest.artifacts ?? NONE, menu);

  const inFront = useInFront("drive");
  useForgets(inFront, highlightId);
  const presence = useWhoIsIn(orgId, [first ? [first] : NONE, latest.artifacts ?? NONE, list.drawn], inFront);
  const pull = usePullRefresh(() => Promise.all([latest.refetch(), list.refetch(), arrange.refetch()]));
  const top = useFirstLoad(!latest.artifacts && !latest.isError);
  const reduced = useReducedMotion();
  // Over the bar at the foot the "+" and the search are that one's, whose results have the files too.
  const atFoot = useBarCreate(making.create);
  const bare = driveBare(list.shows, folders.length);
  return (
    <PlaceScreen
      title={t("mobile.drive.title")}
      create={making.inBar && !atFoot ? [making.inBar] : undefined}
      pull={pull}
      shows={type}
      grows={{ of: list.of, more: list.more }}
      // A PDF's page is downloaded only once it comes in sight, looked for as the list comes to rest.
      onScrollEnd={noteCardsScrolled}
    >
      <BackClears filtered={type !== "all" || q !== ""} onWhole={whole} />
      <View>
        {top.skeleton ? (
          <SkeletonOver leaving={top.landing}>
            <RecentBones />
          </SkeletonOver>
        ) : null}
        <RecentStrip
          key={orgId}
          files={latest.artifacts}
          first={first}
          presence={presence}
          afresh={!inFront || pull.refreshing}
          doors={stripDoors}
        />
      </View>
      {/* The words and their list go up as the strip leaves, and down as it comes. By time, as in the inbox: what comes
          is timed to find its place free. */}
      <Animated.View layout={reduced ? undefined : MOVES_WITH}>
        {atFoot || bare ? null : (
          <View style={styles.search}>
            <SearchField
              value={q}
              onChangeText={setQ}
              placeholder={t("mobile.drive.search")}
              accessibilityLabel={t("mobile.drive.search")}
              returnKeyType="search"
            />
          </View>
        )}
        {bare ? null : <DriveFilters value={type} onChange={setType} counts={latest.counts} view={view.items} />}
        <DriveFiles
          list={list}
          kind={listed}
          order={order}
          look={view.look}
          marked={highlightId}
          presence={presence}
          doors={doors}
          making={making}
          over={
            folders.length > 0 ? (
              <FolderCards folders={folders} onHold={(f) => void arrange.folderMenu(f, making.may)} />
            ) : null
          }
          empty={
            <FirstUse
              place="drive"
              acts={making.may}
              label={t("files.upload")}
              busy={making.uploader.busy}
              onPress={making.uploader.pick}
            />
          }
          noMatch={
            search ? (
              <NoResults
                title={t("drive.noResults")}
                subtitle={t("drive.noResultsHint")}
                label={t("filters.clearAll")}
                onPress={whole}
              />
            ) : (
              // The word chosen over the list is the way back.
              <NoneHere title={t("mobile.drive.noResults")} />
            )
          }
        />
      </Animated.View>
    </PlaceScreen>
  );
}

/**
 * A folder: the folders in it, then its files, as at the Drive's top. Its "+" makes and sends things right here, and
 * its "…" says how the files are shown and changes the folder itself.
 */
function FolderPage({ folderId }: { folderId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const view = useDriveView();
  const order = useDeferredValue(view.order);
  const list = useDriveFiles({ q: "", type: "all", folderId, order });
  const arrange = useFolderActions();
  const trail = folderTrail(arrange.folders, folderId);
  const here = trail.at(-1) ?? null;
  const inside = folderChildren(arrange.folders).get(folderId) ?? [];
  const making = useDriveCreate({ folderId, newFolder: arrange.newFolder, onSaved: list.refetch });
  const doors = useFileDoors(list.files, (a, open) => arrange.fileMenu(a, open, making.may));
  const presence = useWhoIsIn(orgId, [list.drawn], true);
  const pull = usePullRefresh(() => Promise.all([list.refetch(), arrange.refetch()]));
  const title = here?.name ?? t("mobile.drive.title");
  const more = moreAction(
    title,
    [
      ...view.items,
      ...(here ? arrange.folderDownload(here) : []),
      ...(here && making.may ? arrange.folderArrange(here, () => backToFolder(here.parentId)) : []),
    ],
    { label: t("drive.folderMore", { name: title }), cancel: t("mobile.common.cancel") },
  );
  return (
    <RoomyPage>
      <PaperScreen
        title={title}
        actions={[making.inBar, more].filter((action) => action !== null)}
        pull={pull}
        grows={{ of: list.of, more: list.more }}
        onScrollEnd={noteCardsScrolled}
      >
        {here ? <FolderPath trail={trail} /> : null}
        <DriveFiles
          list={list}
          kind="all"
          order={order}
          look={view.look}
          presence={presence}
          doors={doors}
          making={making}
          over={
            inside.length > 0 ? (
              <FolderCards folders={inside} onHold={(f) => void arrange.folderMenu(f, making.may)} />
            ) : null
          }
          empty={
            <EmptyState
              icon="drive"
              title={t("drive.folderEmptyTitle")}
              action={
                making.may ? (
                  <Button
                    variant="primary"
                    label={t("files.upload")}
                    loading={making.uploader.busy}
                    onPress={making.uploader.pick}
                  />
                ) : undefined
              }
            />
          }
          noMatch={null}
        />
      </PaperScreen>
    </RoomyPage>
  );
}

/**
 * The files of a Drive page and what stands for them while there are none to show: their shape while they load, why
 * they didn't, or that there is nothing. Over them the folders (`over`) and the file on its way in; at their end, what
 * brings more of them, which comes by itself as the end does.
 */
function DriveFiles({
  list,
  kind,
  order,
  look,
  marked = null,
  presence,
  doors,
  making: { uploader },
  over,
  empty,
  noMatch,
}: Pick<Parameters<typeof DriveList>[0], "order" | "look" | "marked" | "presence"> & {
  list: DriveFilesRead;
  /** The type they are of: another one is another list, which takes the place of the last. */
  kind: DriveType;
  doors: FileDoors;
  making: ReturnType<typeof useDriveCreate>;
  over: ReactNode;
  empty: ReactNode;
  noMatch: ReactNode;
}) {
  const { t } = useTranslation();
  const load = useFirstLoad(list.shows === "loading");
  const reduced = useReducedMotion();
  const comes = reduced ? null : { entering: FADE_IN, exiting: FADE_OUT };
  const again = () => void list.again();
  return (
    <>
      {over}
      {uploader.uploading ? (
        <Animated.View {...comes}>
          <UploadingRow file={uploader.uploading} onCancel={uploader.cancel} />
        </Animated.View>
      ) : null}
      <Animated.View layout={reduced ? undefined : MOVES_WITH}>
        {/* Kept rows under a read that failed: the line says so, what loaded stays readable. */}
        {list.behind ? <RetryLine onRetry={again} /> : null}
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {load.skeleton ? (
            <SkeletonOver leaving={load.landing}>
              {look === "grid" ? <CardBones /> : <SkeletonList rows={4} />}
            </SkeletonOver>
          ) : null}
          {/* Another type or another order is another list: it comes whole, with nothing of the last one leaving through
              it. Other words sought change the one there is. */}
          <LayoutAnimationConfig key={`${kind} ${order} ${look}`} skipEntering skipExiting>
            <TakesOver>
              {list.shows === "files" ? (
                <DriveList
                  files={list.drawn}
                  order={order}
                  look={look}
                  marked={marked}
                  presence={presence}
                  doors={doors}
                />
              ) : list.shows === "failed" ? (
                <LoadFailed error={list.error} busy={list.busy} onRetry={again} size="panel" />
              ) : list.shows === "noMatch" ? (
                noMatch
              ) : list.shows === "empty" && !over && !uploader.uploading ? (
                empty
              ) : null}
            </TakesOver>
          </LayoutAnimationConfig>
        </Refreshing>
        {list.cut ? (
          <RetryLine onRetry={again} />
        ) : list.shows === "files" && list.goesOn ? (
          <View style={styles.more}>
            <Button
              variant="secondary"
              size="sm"
              centered
              label={t("mobile.drive.more")}
              loading={list.asking}
              onPress={list.more}
            />
          </View>
        ) : null}
      </Animated.View>
    </>
  );
}

const NONE: readonly Artifact[] = [];

/** The file someone came here to see: among the last ones, else read by itself, whatever folder it is in. */
function useAskedFor(orgId: string, id: string | null, latest: Artifact[] | undefined): Artifact | null {
  const among = id ? latest?.find((a) => a.id === id) : undefined;
  const alone = useArtifact(orgId, latest && !among ? id : null).data;
  return id ? (among ?? alone ?? null) : null;
}

/** Leaving the Drive for another place, the file someone had come to see is one among the others again. */
function useForgets(inFront: boolean, highlightId: string | null) {
  const navigation = useNavigation();
  const was = useRef(inFront);
  useEffect(() => {
    const left = was.current && !inFront;
    was.current = inFront;
    if (left && highlightId) navigation.setParams({ artifact: undefined } as never);
  }, [inFront, highlightId, navigation]);
}

/** Who is in each of these files now, asked for all of them at once and only while they are in sight. */
function useWhoIsIn(orgId: string, files: readonly (readonly Artifact[])[], enabled: boolean) {
  const ids = [...new Set(files.flat().flatMap((a) => (isLiveFileKind(a.kind) ? [a.id] : [])))];
  return useLivePresence(orgId, ids.slice(0, LIVE_PRESENCE_BATCH), { enabled }).data;
}

const styles = StyleSheet.create({
  search: { paddingTop: SPACE[1], paddingHorizontal: PAGE_X },
  more: { alignItems: "center", paddingTop: SPACE[4], paddingBottom: SPACE[2] },
});
