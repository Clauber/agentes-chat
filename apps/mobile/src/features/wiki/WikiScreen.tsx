import {
  keys,
  useApi,
  useWikiAction,
  useWikiGraph,
  useWikiHistory,
  useWikiPage,
  useWikiTree,
  type WikiBacklink,
  type WikiPageSummary,
  type WikiVersion,
} from "@agenteschat/client";
import { capitalize, relativeTime } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { titleOfSlug, toggleTask, wikiImportOf } from "@agenteschat/client/lib/wiki";
import { type DiffLine, diffLines } from "@agenteschat/ui/diff";
import { useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useIsFocused, useNavigation } from "expo-router";
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, BackHandler, Platform, StyleSheet, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import {
  Button,
  confirmAction,
  DiffView,
  EmptyState,
  Filters,
  GroupedField,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type HeaderAction,
  Icon,
  IconButton,
  type IconName,
  LIST_AVATAR,
  ListRow,
  Locked,
  PAGE_X,
  PageChip,
  padPastFold,
  Row,
  SCREEN_X,
  SearchField,
  SectionHeader,
  type SFSymbolName,
  SkeletonList,
  Text,
  useFieldText,
  useFoldRoom,
  usePulse,
  useReducedMotion,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { Constellation } from "../constellation/Constellation";
import { aroundStar, linksOutOf, pagesMap } from "../constellation/logic";
import { chatHref } from "../links/logic";
import { useFailed } from "../routines/hooks";
import { chooseAction, Gap, NEXT_FIELD, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { Face } from "../shared/Face";
import { FirstUse, LoadFailed, NoMatch, useEmptyLook } from "../shared/FirstUse";
import { useColors, useDirectory, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { copyText, goBack, successHaptic, Tile } from "../shared/parts";
import {
  continueReading,
  foldersIn,
  parseRecents,
  searchWiki,
  wikiHome,
  withoutTitleHeading,
  withRecent,
} from "./logic";
import { openWikiAgents, openWikiTrash, useWikiBulkDelete } from "./WikiBulk";
import { WikiDoc } from "./WikiDoc";

/** Opens a page of the wiki (its slug in the path, encoded: a slug may carry its folder). */
export const openWikiPage = (slug: string) => router.push(`/wiki/${encodeURIComponent(slug)}`);
/** "Nova página" (a short sheet), with a title already (a link to a page that doesn't exist yet) or a folder. */
export const newWikiPage = (params: { title?: string; folder?: string } = {}) =>
  router.push({ pathname: "/wiki-new", params });
/** Writing a page: an existing one by slug, or a new one with its title and folder. */
export const writeWikiPage = (params: { slug: string } | { title: string; folder: string }) =>
  router.push({ pathname: "/wiki-write", params });

/** The whole graph of the wiki, as the web's "Grafo". */
export const openWikiMap = () => router.push("/wiki-map");

/** The pages last opened on this phone, per workspace ("Continuar lendo"), read again whenever a screen asks. */
const readRecents = () => parseRecents(readValueSync(STORED.wikiRecent));

/** A page by the `[[title]]` of a link: opens it, or offers to create it. */
export const openWikiLink = (title: string, page: WikiPageSummary | undefined) =>
  page ? openWikiPage(page.slug) : newWikiPage({ title });

/**
 * The wiki, pushed from Você, as Tarefas and Rotinas: the large title and the search, "+" (Nova página) in the bar
 * and "…" for the rest (the graph of its [[links]], who sees it, choosing pages, the trash). Under the search, one
 * list, each page once:
 * Continuar lendo (the last pages opened here), Fixadas, Pastas (with how many pages), Páginas; every row a tile in
 * the list's 40 face column with its text at 68, who changed it last and when. `folder`: the same screen for one
 * folder (its folders and pages).
 */
export function WikiScreen({ folder = "" }: { folder?: string }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  // Writing in the wiki is `edit_wiki` (ADR 0085; the server checks it again).
  const { org } = useOrg();
  const writes = can(org, "edit_wiki");
  const choosesAudience = writes && can(org, "manage_roles");
  const dir = useDirectory();
  const insets = useSafeAreaInsets();
  const tree = useWikiTree(orgId);
  const graph = useWikiGraph(orgId, folder === "");
  // A pull asks for the pages again (and the home's graph, which a folder doesn't draw).
  const pull = usePullRefresh(() => Promise.allSettled([tree.refetch(), ...(folder ? [] : [graph.refetch()])]));
  // Read again each time the home shows: a page opened from here is first when coming back.
  const [recents, setRecents] = useState(readRecents);
  useFocusEffect(useCallback(() => setRecents(readRecents()), []));
  // Choosing pages to delete them or set their agents at once.
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const bulkDelete = useWikiBulkDelete();
  // Folded like a book (ADR 0212), the choosing bar's buttons keep to the half past the fold, never across it.
  const foldSide = useFoldRoom();
  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setChosen(new Set());
  }, []);
  // Choosing on Android is Material 3's contextual bar: a close button where the back arrow was, the count as the
  // title, no word on the right (the dock has the actions), and the system's back ends the choice before it leaves the
  // wiki.
  const closeLabel = t("mobile.common.close");
  const navigation = useNavigation();
  useLayoutEffect(() => {
    if (!CONTEXTUAL) return;
    navigation.setOptions({
      headerLeft: selecting ? () => <IconButton icon="x" label={closeLabel} onPress={stopSelecting} /> : undefined,
    });
  }, [navigation, selecting, closeLabel, stopSelecting]);
  const focused = useIsFocused();
  useEffect(() => {
    if (!CONTEXTUAL || !selecting || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      stopSelecting();
      return true;
    });
    return () => sub.remove();
  }, [selecting, focused, stopSelecting]);
  const [q, setQ] = useState("");
  const search = useDeferredValue(q.trim());
  const pages = useMemo(() => tree.data ?? [], [tree.data]);
  const home = useMemo(() => wikiHome(pages, folder), [pages, folder]);
  const found = useMemo(
    () => searchWiki(folder ? pages.filter((p) => inFolder(p, folder)) : pages, search),
    [pages, folder, search],
  );
  const map = useMemo(() => (home && graph.data && !folder ? pagesMap(graph.data) : null), [home, graph.data, folder]);
  const when = (iso: string) => relativeTime(t, i18n.language, iso);
  const title = folder ? (folder.split("/").pop() ?? folder) : t("wiki.title");
  // The home and the search's results cross-fade as a search starts and ends, and fade in when they load.
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { entering: FadeIn.duration(160), exiting: FadeOut.duration(120) };
  // Who changed it last and when; a pinned page says what it is about instead.
  const byLine = (p: WikiPageSummary) => `${dir.nameOf(p.updatedBy)} · ${when(p.updatedAt)}`;
  const toggle = (id: string) =>
    setChosen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const pageRow = (p: WikiPageSummary, i: number, sub: string, icon?: "pin") => (
    <WikiPageRow
      key={p.id}
      slug={p.slug}
      title={p.title}
      sub={sub}
      locked={Boolean(p.locked)}
      pinned={icon === "pin"}
      divider={i > 0}
    />
  );
  const inThisFolder = folder ? pages.filter((p) => inFolder(p, folder)).length : 0;
  // Each page once: a pinned page is under Fixadas only, a page read lately under Continuar lendo only. Worked out
  // again only when the pages or the reading change, not at each letter typed or page chosen.
  const { reading, loose } = useMemo(() => {
    const pinnedIds = new Set((home?.pinned ?? []).map((p) => p.id));
    const reading = folder
      ? []
      : continueReading(
          pages.filter((p) => !pinnedIds.has(p.id)),
          recents[orgId] ?? [],
        );
    const readingIds = new Set(reading.map((p) => p.id));
    const loose = (home?.pages ?? []).filter((p) => !pinnedIds.has(p.id) && !readingIds.has(p.id));
    return { reading, loose };
  }, [home, folder, pages, recents, orgId]);
  const choosable = search ? found : (home?.pages ?? []);
  // Only with links: a sky of lone dots says nothing.
  // The pages didn't load: the failure alone, never beside the graph read apart (a failure and data at once).
  const failed = tree.isError && !tree.data;
  const empty = tree.isSuccess && pages.length === 0;
  const hasMap = Boolean(map && map.links.length > 0) && !failed;
  // "…": the home's secondary views (the graph among them), each a line of the app's sheet with its icon.
  const menu = [
    ...(writes && can(org, "manage_connectors")
      ? [
          {
            icon: "link" as const,
            sf: "link" as const,
            label: t("wiki.gitSync.open"),
            onPress: () => router.push("/wiki-git-sync"),
          },
        ]
      : []),
    ...(hasMap
      ? [{ icon: "star" as const, sf: "sparkles" as const, label: t("wiki.openGraph"), onPress: openWikiMap }]
      : []),
    ...(choosesAudience
      ? [
          {
            icon: "members" as const,
            sf: "person.2" as const,
            label: folder ? t("wiki.audience") : t("wiki.audienceRootTitle"),
            onPress: () => router.push({ pathname: "/wiki-audience", params: folder ? { folder } : { root: "1" } }),
          },
        ]
      : []),
    ...(writes && pages.length > 0
      ? [
          {
            icon: "checkc" as const,
            sf: "checkmark.circle" as const,
            label: t("wiki.bulk.select"),
            onPress: () => setSelecting(true),
          },
        ]
      : []),
    ...(!folder && writes
      ? [{ icon: "trash" as const, sf: "trash" as const, label: t("wiki.trash.title"), onPress: openWikiTrash }]
      : []),
    ...(folder && writes
      ? [
          {
            icon: "trash" as const,
            sf: "trash" as const,
            label: t("wiki.bulk.deleteFolder", { folder }),
            destructive: true,
            onPress: () =>
              bulkDelete.ask(
                { folder },
                inThisFolder,
                t("wiki.bulk.deleteFolderTitle", { folder, count: inThisFolder }),
                goBack,
              ),
          },
        ]
      : []),
  ];
  // Choosing pages: the bar of what to do with them stays at the screen's foot, over the list.
  const pickBar = selecting ? (
    <View
      style={[
        styles.pickBar,
        { paddingBottom: insets.bottom + 12, backgroundColor: c.bg, borderColor: c.line },
        foldSide && padPastFold(foldSide, 16),
      ]}
    >
      {choosesAudience ? (
        <Button
          variant="secondary"
          label={t("wiki.bulk.agents")}
          disabled={chosen.size === 0}
          onPress={() => {
            openWikiAgents([...chosen]);
            stopSelecting();
          }}
        />
      ) : null}
      <View style={styles.grow}>
        <Button
          variant="secondary"
          danger
          wide
          label={chosen.size ? t("wiki.bulk.deleteGo", { count: chosen.size }) : t("wiki.bulk.delete")}
          loading={bulkDelete.pending}
          disabled={chosen.size === 0 || bulkDelete.pending}
          onPress={() =>
            bulkDelete.ask(
              { ids: [...chosen] },
              chosen.size,
              t("wiki.bulk.deleteTitle", { count: chosen.size }),
              stopSelecting,
            )
          }
        />
      </View>
    </View>
  ) : null;
  const chosenTitle = chosen.size ? t("wiki.bulk.selected", { count: chosen.size }) : t("wiki.bulk.select");
  return (
    <PaperScreen
      title={CONTEXTUAL && selecting ? chosenTitle : title}
      dockHeight={selecting ? 72 : 0}
      dock={pickBar}
      pull={pull}
      // Choosing pages, the bar's word ends the choice (Android: its close button, above); otherwise the system's own
      // "+" and "…" (its menu on iOS).
      {...(selecting
        ? CONTEXTUAL
          ? {}
          : { action: { label: t("common.cancel"), onPress: stopSelecting } }
        : {
            actions: [
              ...(writes
                ? [
                    {
                      icon: "plus" as const,
                      sf: "plus" as const,
                      label: t("wiki.newPage"),
                      onPress: () => newWikiPage(folder ? { folder } : {}),
                    },
                  ]
                : []),
              ...(menu.length > 0
                ? [
                    {
                      icon: "more" as const,
                      sf: "ellipsis" as const,
                      label: t("mobile.wiki.more"),
                      disabled: bulkDelete.pending,
                      onPress: () => chooseAction(title, menu, t("common.cancel")),
                      menu,
                    },
                  ]
                : []),
            ],
          })}
    >
      {home ? (
        <View style={styles.search}>
          <SearchField
            value={q}
            onChangeText={setQ}
            // In a folder it searches the folder's pages, which the title names.
            placeholder={folder ? t("filters.search") : t("wiki.searchPlaceholder")}
            accessibilityLabel={folder ? t("filters.search") : t("wiki.searchPlaceholder")}
            returnKeyType="search"
          />
        </View>
      ) : null}
      {/* Loading: the rows' own shape; failed: what happened and the way to ask again. */}
      {tree.isLoading ? <SkeletonList rows={5} /> : null}
      {failed ? <LoadFailed error={tree.error} onRetry={() => void tree.refetch()} size="page" /> : null}
      {empty ? (
        <FirstUse
          place="wiki"
          size="panel"
          acts={writes}
          label={t("wiki.newPage")}
          onPress={() => newWikiPage(folder ? { folder } : {})}
        />
      ) : null}
      {selecting ? (
        <>
          <SectionHeader
            title={chosen.size ? t("wiki.bulk.selected", { count: chosen.size }) : t("wiki.bulk.select")}
            count={choosable.length}
          />
          <Locked when={bulkDelete.pending}>
            {choosable.length > 1 && choosable.some((p) => !chosen.has(p.id)) ? (
              <>
                <GroupedList>
                  <GroupedRow
                    icon="checkc"
                    label={t("vault.bulk.selectAll", { count: choosable.length })}
                    onPress={() => setChosen(new Set(choosable.map((p) => p.id)))}
                  />
                </GroupedList>
                <Gap />
              </>
            ) : null}
            <GroupedList>
              {choosable.map((p) => (
                <GroupedRow
                  key={p.id}
                  icon={p.locked ? "lock" : "file"}
                  label={p.title}
                  sub={p.folder || byLine(p)}
                  many
                  checked={chosen.has(p.id)}
                  onPress={() => toggle(p.id)}
                />
              ))}
            </GroupedList>
          </Locked>
        </>
      ) : search ? (
        found.length === 0 ? (
          pages.length > 0 ? (
            <NoMatch q={q} onClear={() => setQ("")} />
          ) : null
        ) : (
          <Animated.View key="found" {...fade}>
            <SectionHeader title={t("wiki.results", { count: found.length })} />
            {found.map((p, i) => pageRow(p, i, p.folder || byLine(p)))}
          </Animated.View>
        )
      ) : home ? (
        <Animated.View key="home" {...fade}>
          {reading.length > 0 ? (
            <>
              <SectionHeader title={t("mobile.wiki.continue")} />
              {reading.map((p, i) => pageRow(p, i, byLine(p)))}
            </>
          ) : null}
          {home.pinned.length > 0 ? (
            <>
              <SectionHeader title={t("wiki.pinnedPages")} count={home.pinned.length} />
              {home.pinned.map((p, i) => pageRow(p, i, p.excerpt || byLine(p), "pin"))}
            </>
          ) : null}
          {home.folders.length > 0 ? (
            <>
              <SectionHeader title={t("wiki.folders")} count={home.folders.length} />
              {home.folders.map((f, i) => (
                <ListRow
                  key={f.path}
                  divider={i > 0}
                  leading={<Tile icon="drive" size={ROW_TILE} />}
                  title={f.name}
                  titleLines={2}
                  sub={t("wiki.pageCount", { count: f.count })}
                  subLines={1}
                  onPress={() => router.push({ pathname: "/wiki", params: { folder: f.path } })}
                />
              ))}
            </>
          ) : null}
          {loose.length > 0 ? (
            <>
              <SectionHeader title={t("wiki.tree")} count={loose.length} />
              {loose.map((p, i) => pageRow(p, i, byLine(p)))}
            </>
          ) : null}
        </Animated.View>
      ) : tree.isSuccess && pages.length > 0 ? (
        <EmptyState size="panel" icon="drive" title={t("mobile.wiki.folderGone")} />
      ) : null}
    </PaperScreen>
  );
}

/** Choosing pages on Android is Material 3's contextual bar (`WikiScreen`); iOS keeps its bar's word. */
const CONTEXTUAL = Platform.OS === "android";

/** The rows' tile: the list row's face column, filled as a face fills it (`LIST_AVATAR`; the text at 68). */
const ROW_TILE = LIST_AVATAR;
/** A page's small sky of itself and its neighbours. */
const AROUND_HEIGHT = 168;

const inFolder = (p: WikiPageSummary, folder: string) => p.folder === folder || p.folder.startsWith(`${folder}/`);

/**
 * A page in the wiki's lists: its tile, its title and its line; a tap opens it. Drawn again only when what it shows
 * changes.
 */
const WikiPageRow = memo(function WikiPageRow({
  slug,
  title,
  sub,
  locked,
  pinned,
  divider,
}: {
  slug: string;
  title: string;
  sub: string;
  locked: boolean;
  pinned: boolean;
  divider: boolean;
}) {
  return (
    <ListRow
      divider={divider}
      leading={<PageTile page={{ locked }} icon={pinned ? "pin" : undefined} />}
      title={title}
      titleLines={2}
      sub={sub}
      subLines={1}
      onPress={() => openWikiPage(slug)}
    />
  );
});

/** A page's tile: a lock when only admins edit it, a pin under Fixadas. */
function PageTile({ page, icon }: { page: Pick<WikiPageSummary, "locked">; icon?: "pin" | undefined }) {
  return <Tile icon={page.locked ? "lock" : (icon ?? "file")} size={ROW_TILE} />;
}

/** One choice of a page's "…": our icon (Android's list) and its SF Symbol (iOS's own menu). */
interface MenuItem {
  key: string;
  icon: IconName;
  sf: SFSymbolName;
  label: string;
  danger?: boolean;
  run: () => void;
}

/**
 * A page: its title, its folder, who wrote it (and at whose request) and when, which leads to its history, whether it
 * is for some alone; the text (links open or create; tasks check with a tap for whoever may edit), then its
 * connections: the page and its neighbours as a small sky (a tapped neighbour lights its lines, then opens), "Liga
 * para", "Mencionada em", the agents that use it and the history. The bar: "Editar" (the writing screen) and "…"
 * (Copiar link, Renomear ou mover, Fixar, Trancar, Apagar), the system's own buttons and menu on iOS.
 */
export function WikiPageScreen({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const api = useApi();
  const qc = useQueryClient();
  const { orgId, org } = useOrg();
  // Writing is `edit_wiki`; a locked page, and locking, only for who configures the workspace (ADR 0085).
  const page = useWikiPage(orgId, slug);
  const writes = can(org, "edit_wiki") && page.data?.canEdit !== false;
  const look = useEmptyLook();
  const admin = can(org, "configure");
  // Who sees a page: anyone who edits it (the server checks the same); agents and editors, who manages roles too.
  const choosesAudience = writes;
  const tree = useWikiTree(orgId);
  const action = useWikiAction(orgId);
  const bulkDelete = useWikiBulkDelete();
  const graph = useWikiGraph(orgId, true);
  // A pull reads the page again, with the links around it.
  const pull = usePullRefresh(() => Promise.allSettled([page.refetch(), graph.refetch()]));
  const p = page.data;
  const history = () => router.push({ pathname: "/wiki-history", params: { slug: p?.slug ?? slug } });
  const editable = p ? writes && (!p.locked || admin) : false;
  const pages = useMemo(() => tree.data ?? [], [tree.data]);
  const readers = useMemo(() => p?.reads?.agents ?? [], [p?.reads?.agents]);
  // The page and the pages it touches, as the home's sky: drawn when it has two neighbours or more (one line alone
  // says less than the rows under it).
  const around = useMemo(() => {
    if (!graph.data || !p) return null;
    const near = aroundStar(pagesMap(graph.data), p.slug);
    return near.stars.length > 2 ? near : null;
  }, [graph.data, p]);
  const linksOut = useMemo(() => {
    if (!graph.data || !p) return [];
    const bySlug = new Map(pages.map((x) => [x.slug, x]));
    return linksOutOf(graph.data, p.slug).flatMap((slug) => bySlug.get(slug) ?? []);
  }, [graph.data, p, pages]);
  const body = useMemo(() => (p ? withoutTitleHeading(p.body, p.title) : ""), [p]);
  // A neighbour tapped in the small sky: its lines light, then it opens; back here, the page is the heart again.
  const [neighbour, setNeighbour] = useState<string | null>(null);
  useFocusEffect(useCallback(() => setNeighbour(null), []));
  const reducedMotion = useReducedMotion();
  const opening = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (opening.current) clearTimeout(opening.current);
    },
    [],
  );
  // Opened: first under the wiki home's Continuar lendo.
  const opened = p?.slug;
  useEffect(() => {
    if (opened) writeValueSync(STORED.wikiRecent, JSON.stringify(withRecent(readRecents(), orgId, opened)));
  }, [opened, orgId]);

  const toggle = (line: number) => {
    if (!p) return;
    const body = toggleTask(p.body, line);
    if (body === p.body) return;
    action.mutate(
      { type: "update", slug: p.slug, input: { body, baseVersion: p.version } },
      {
        onError: (e) => {
          if ((e as { code?: string }).code === "version_conflict") {
            void page.refetch();
            toast({ title: t("mobile.wiki.taskConflict"), icon: "x" });
          } else failed(e);
        },
      },
    );
  };

  const remove = () => {
    if (!p) return;
    confirmAction({
      title: t("wiki.deleteTitle", { title: p.title }),
      text: t("wiki.deleteText"),
      action: t("wiki.delete"),
      onConfirm: () =>
        void api.wiki
          .remove(orgId, p.slug)
          .then(() => {
            successHaptic();
            void qc.invalidateQueries({ queryKey: keys.wiki(orgId) });
            toast({ title: t("wiki.deleted", { title: p.title }) });
            goBack();
          })
          .catch(failed),
    });
  };

  // The page's "…": iOS's own menu from the bar button; Android lists the same choices in the app's sheet.
  const items: MenuItem[] = [];
  if (p) {
    items.push({
      key: "copy",
      icon: "copy",
      sf: "link",
      label: t("wiki.copyLink"),
      // The copy's word is copyText's to say (Android 13 and later say it themselves); a refusal is said everywhere.
      run: () =>
        void copyText(`[[${p.title}]]`, {
          confirm: () => toast({ title: t("wiki.linkCopied", { title: p.title }) }),
        }).then((ok) => ok || toast({ title: t("mobile.app.failed"), icon: "x" })),
    });
    if (editable)
      items.push({
        key: "move",
        icon: "drive",
        sf: "folder",
        label: t("wiki.renameOrMove"),
        run: () => router.push({ pathname: "/wiki-move", params: { slug: p.slug } }),
      });
    if (writes)
      items.push({
        key: "pin",
        icon: "pin",
        sf: p.pinned ? "pin.slash" : "pin",
        label: p.pinned ? t("wiki.unpin") : t("wiki.pin"),
        run: () =>
          action.mutate(
            { type: "pin", slug: p.slug, pinned: !p.pinned },
            { onSuccess: (x) => toast({ title: x.pinned ? t("wiki.pinned") : t("wiki.unpinned") }), onError: failed },
          ),
      });
    if (writes)
      items.push({
        key: "context",
        icon: "agent",
        sf: "sparkles",
        label: p.agentContext ? t("wiki.context.off") : t("wiki.context.on"),
        run: () =>
          action.mutate(
            { type: "context", slug: p.slug, on: !p.agentContext },
            {
              onSuccess: (x) => toast({ title: x.agentContext ? t("wiki.context.added") : t("wiki.context.removed") }),
              onError: failed,
            },
          ),
      });
    if (choosesAudience)
      items.push({
        key: "audience",
        icon: "eye",
        sf: "eye",
        label: t("wiki.audience"),
        run: () => router.push({ pathname: "/who-sees", params: { slug: p.slug } }),
      });
    if (admin)
      items.push({
        key: "lock",
        icon: "lock",
        sf: p.locked ? "lock.open" : "lock",
        label: p.locked ? t("wiki.unlock") : t("wiki.lock"),
        run: () =>
          action.mutate(
            { type: "lock", slug: p.slug, locked: !p.locked },
            {
              onSuccess: (x) => toast({ title: x.locked ? t("wiki.lockedDone") : t("wiki.unlockedDone") }),
              onError: failed,
            },
          ),
      });

    if (editable)
      items.push({ key: "delete", icon: "trash", sf: "trash", label: t("wiki.delete"), danger: true, run: remove });
    const imported = writes ? wikiImportOf(pages, p) : null;
    if (imported)
      items.push({
        key: "delete-import",
        icon: "trash",
        sf: "trash",
        label: t("wiki.bulk.deleteImport", { name: imported.name, count: imported.pages.length }),
        danger: true,
        run: () =>
          bulkDelete.ask(
            imported.target,
            imported.pages.length,
            t("wiki.bulk.deleteImportTitle", { name: imported.name, count: imported.pages.length }),
            goBack,
          ),
      });
  }
  // "Editar" as the bar's own button, then "…".
  const barActions: HeaderAction[] = p
    ? [
        ...(editable
          ? [
              {
                icon: "pen" as const,
                sf: "square.and.pencil" as const,
                label: t("wiki.edit"),
                onPress: () => writeWikiPage({ slug: p.slug }),
              },
            ]
          : []),
        {
          icon: "more",
          sf: "ellipsis",
          label: t("wiki.more"),
          onPress: () =>
            chooseAction(
              p.title,
              items.map((i) => ({
                label: i.label,
                icon: i.icon,
                ...(i.danger ? { destructive: true } : {}),
                onPress: i.run,
              })),
              t("common.cancel"),
            ),
          menu: items.map((i) => ({
            label: i.label,
            icon: i.icon,
            sf: i.sf,
            ...(i.danger ? { destructive: true } : {}),
            onPress: i.run,
          })),
        },
      ]
    : [];

  const person = p?.updatedBy.onBehalfOf ? dir.memberById.get(p.updatedBy.onBehalfOf)?.name : undefined;
  // "Theo a pedido de Ana · 3 de nov.": the version lives in Histórico, under the page.
  // A writer that no longer exists (a deleted agent) leaves just when.
  const writer = p ? dir.nameOf(p.updatedBy) : "";
  const by = p
    ? [
        writer && person ? `${writer} ${t("wiki.atRequestOf")} ${person}` : writer,
        relativeTime(t, i18n.language, p.updatedAt),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return (
    <PaperScreen
      title={p?.title ?? ""}
      subtitle={p?.folder || undefined}
      actions={barActions}
      pull={pull}
      chips={
        p ? (
          <>
            <PageChip label={by} leading={<Face who={p.updatedBy} size={CHIP_FACE} live={false} />} onPress={history} />
            {p.audience || p.agentIds ? (
              <PageChip
                label={t("wiki.restricted")}
                said={t(p.audience ? "wiki.restrictedHint" : "wiki.audienceAgentsOnlyHint")}
                leading={(color) => <Icon name="eye" size={18} color={color} />}
                onPress={
                  choosesAudience ? () => router.push({ pathname: "/who-sees", params: { slug: p.slug } }) : undefined
                }
              />
            ) : null}
            {p.locked ? (
              <PageChip
                label={t("wiki.locked")}
                said={t("wiki.lockedHint")}
                leading={(color) => <Icon name="lock" size={18} color={color} />}
              />
            ) : p.canEdit === false ? (
              <PageChip
                label={t("mobile.live.status.readOnly")}
                said={t("wiki.readOnlyHint")}
                leading={(color) => <Icon name="eye" size={18} color={color} />}
              />
            ) : null}
          </>
        ) : undefined
      }
    >
      {/* Loading: the page's own shape (its title, its lines), never a spinner. */}
      {page.isLoading ? <PageSkeleton /> : null}
      {page.isError && !p ? (
        (page.error as { code?: string } | null)?.code === "wiki.no_access" ? (
          <EmptyState icon="lock" title={t("wiki.noAccessTitle")} subtitle={t("wiki.noAccessText")} />
        ) : (page.error as { status?: number } | null)?.status === 404 ? (
          <EmptyState
            size="panel"
            agent={look}
            title={t("wiki.missingTitle")}
            subtitle={t(writes ? "wiki.missingText" : "wiki.missingViewer")}
            {...(writes
              ? {
                  action: (
                    <Button
                      variant="primary"
                      size="sm"
                      icon="plus"
                      label={t("wiki.createPage")}
                      onPress={() => newWikiPage({ title: capitalize(titleOfSlug(slug), i18n.language) })}
                    />
                  ),
                }
              : {})}
          />
        ) : (
          <LoadFailed error={page.error} onRetry={() => void page.refetch()} />
        )
      ) : null}
      {p ? (
        <>
          <View style={styles.words}>
            {body.trim() ? (
              <WikiDoc
                body={body}
                pages={pages}
                onOpenLink={openWikiLink}
                onToggleTask={editable ? toggle : undefined}
              />
            ) : (
              <Text variant="body" tone="faint">
                {t("mobile.wiki.blank")}
              </Text>
            )}
          </View>
          {around ? (
            <>
              <SectionHeader title={t("mobile.wiki.graph")} />
              <View style={styles.around}>
                <Constellation
                  map={around}
                  selected={neighbour ?? p.slug}
                  height={AROUND_HEIGHT}
                  explore={false}
                  onSelect={(id) => {
                    if (id === p.slug || neighbour) return;
                    setNeighbour(id);
                    // Its lines draw bright (240 ms), then the page opens on them; at once with reduced motion.
                    opening.current = setTimeout(() => openWikiPage(id), reducedMotion ? 0 : 260);
                  }}
                />
              </View>
            </>
          ) : null}
          {linksOut.length > 0 ? (
            <>
              <SectionHeader title={t("mobile.wiki.linksOut")} count={linksOut.length} />
              {linksOut.map((x, i) => (
                <ListRow
                  key={x.id}
                  divider={i > 0}
                  leading={<PageTile page={x} />}
                  title={x.title}
                  titleLines={2}
                  sub={x.folder || t("wiki.root")}
                  subLines={1}
                  chevron
                  onPress={() => openWikiPage(x.slug)}
                />
              ))}
            </>
          ) : null}
          {p.backlinks.length > 0 ? (
            <>
              <SectionHeader title={t("wiki.backlinks")} count={p.backlinks.length} />
              {p.backlinks.map((b, i) => (
                <BacklinkRow key={backlinkKey(b)} link={b} divider={i > 0} />
              ))}
            </>
          ) : null}
          {readers.length > 0 ? (
            <>
              <SectionHeader title={t("mobile.wiki.usedBy")} />
              <ListRow
                leading={<Face who={{ type: "agent", id: readers[0]?.agentId ?? null }} size={ROW_TILE} live={false} />}
                title={readers.map((r) => dir.nameOf({ type: "agent", id: r.agentId })).join(", ")}
                titleLines={2}
                sub={t("mobile.wiki.readsWeek", { count: p.reads?.total ?? 0 })}
                subLines={1}
              />
            </>
          ) : null}
          <SectionHeader title={t("wiki.history")} />
          <ListRow
            leading={<Tile icon="clock" size={ROW_TILE} />}
            title={t("wiki.allVersions", { count: p.version })}
            sub={t("wiki.historyText")}
            subLines={2}
            chevron
            onPress={history}
          />
        </>
      ) : null}
    </PaperScreen>
  );
}

/** The writer's face in the chip under a page's title. */
const CHIP_FACE = 22;

/** The widths of the text lines a page's skeleton draws (a paragraph's ragged edge). */
const SKELETON_LINES = [92, 86, 95, 64] as const;

/** A page while it loads: its title and the start of its text, pulsing together, where they will be. */
function PageSkeleton() {
  const { t } = useTranslation();
  const c = useColors();
  const pulse = usePulse();
  const bone = { backgroundColor: c.sunken };
  return (
    <Animated.View
      style={pulse}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("common.loadingPage")}
    >
      <View style={styles.bones}>
        <View style={[styles.boneTitle, bone]} />
        <View style={[styles.boneLine, styles.boneBy, bone]} />
        {SKELETON_LINES.map((w) => (
          <View key={w} style={[styles.boneLine, bone, { width: `${w}%` }]} />
        ))}
      </View>
    </Animated.View>
  );
}

const backlinkKey = (b: WikiBacklink) =>
  b.kind === "page" ? `page:${b.slug}` : b.kind === "message" ? `message:${b.messageId}` : `issue:${b.number}`;

/** Where a page is mentioned: another page, a conversation (opens there) or a task; the list's rows, a tile of 40. */
function BacklinkRow({ link: b, divider }: { link: WikiBacklink; divider: boolean }) {
  switch (b.kind) {
    case "page":
      return (
        <ListRow
          divider={divider}
          leading={<Tile icon="file" size={ROW_TILE} />}
          title={b.title}
          titleLines={2}
          {...(b.excerpt ? { sub: b.excerpt, subLines: 2 } : {})}
          chevron
          onPress={() => openWikiPage(b.slug)}
        />
      );
    case "message":
      return (
        <ListRow
          divider={divider}
          leading={<Tile icon="chat" size={ROW_TILE} />}
          title={`#${b.channelName}`}
          sub={b.excerpt}
          subLines={2}
          chevron
          onPress={() => router.push(chatHref(b.channelId))}
        />
      );
    default:
      return (
        <ListRow
          divider={divider}
          leading={<Tile icon="checkc" size={ROW_TILE} />}
          title={b.title}
          titleLines={2}
          sub={`#${b.number}`}
          subLines={1}
          chevron
          onPress={() => router.push(`/issues/${b.number}`)}
        />
      );
  }
}

/**
 * The page's history (the web's dialog as a screen): every version with who made it, at whose request and
 * what changed; a version opens what it changed from the one before.
 */
export function WikiHistoryScreen({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const dir = useDirectory();
  const api = useApi();
  const failed = useFailed();
  const page = useWikiPage(orgId, slug);
  const history = useWikiHistory(orgId, slug, true);
  const pull = usePullRefresh(() => Promise.allSettled([history.refetch(), page.refetch()]));
  const [open, setOpen] = useState<{ version: number; lines: DiffLine[] } | null>(null);
  // The version whose change is on its way: its row says so (its wheel in the time's place) until it opens.
  const [reading, setReading] = useState<number | null>(null);
  const show = async (version: number) => {
    if (open?.version === version) {
      setOpen(null);
      return;
    }
    if (reading !== null) return;
    setReading(version);
    try {
      const after = await api.wiki.version(orgId, slug, version);
      const before = version > 1 ? await api.wiki.version(orgId, slug, version - 1) : { body: "" };
      setOpen({ version, lines: diffLines(before.body.split("\n"), after.body.split("\n")) });
    } catch (e) {
      failed(e);
    } finally {
      setReading(null);
    }
  };
  const reduced = useReducedMotion();
  const noteOf = (v: WikiVersion) =>
    v.noteCode ? t(`wiki.note.${v.noteCode}`, v.noteParams ?? {}) : (v.note ?? undefined);
  return (
    <PaperScreen title={t("wiki.history")} pull={pull}>
      {/* Under "Histórico", whose page it is (never "Histórico de …" again under the same word). */}
      {page.data ? (
        <Text variant="subhead" tone="muted" numberOfLines={2} style={styles.lead}>
          {page.data.title}
        </Text>
      ) : null}
      {/* Loading: the rows' own shape; failed: what happened and the way to ask again. */}
      {history.isLoading ? <SkeletonList rows={4} /> : null}
      {history.isError && !history.data ? (
        <LoadFailed error={history.error} onRetry={() => void history.refetch()} />
      ) : null}
      {(history.data ?? []).map((v, i) => {
        const person = v.author.onBehalfOf ? dir.memberById.get(v.author.onBehalfOf)?.name : undefined;
        const who = person ? t("wiki.byFor", { name: dir.nameOf(v.author), person }) : dir.nameOf(v.author);
        const note = noteOf(v);
        return (
          <View key={v.version}>
            <Row
              divider={i > 0}
              leading={<Face who={v.author} size={36} />}
              title={`v${v.version} · ${who}`}
              {...(note ? { subtitle: note, subtitleLines: 2 } : {})}
              meta={
                reading === v.version ? (
                  <ActivityIndicator size="small" color={c.muted} />
                ) : (
                  <Text variant="subhead" tone="faint">
                    {relativeTime(t, i18n.language, v.at)}
                  </Text>
                )
              }
              onPress={() => void show(v.version)}
            />
            {open?.version === v.version ? (
              <Animated.View entering={reduced ? undefined : FadeIn.duration(160)} style={styles.diffWrap}>
                <Text variant="footnote" tone="faint">
                  {t("wiki.versionDiff", { version: v.version })}
                </Text>
                <DiffView lines={open.lines} />
              </Animated.View>
            ) : null}
          </View>
        );
      })}
    </PaperScreen>
  );
}

/**
 * "Renomear ou mover": the title (links to it follow) and the folder, with the folders in use as shortcuts and
 * "Raiz". Salvar renames and moves, then shows the page at its new address.
 */
export function WikiMoveScreen({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const page = useWikiPage(orgId, slug);
  const tree = useWikiTree(orgId);
  const action = useWikiAction(orgId);
  const p = page.data;
  const [title, setTitle] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nextTitle = (title ?? p?.title ?? "").trim();
  const nextFolder = cleanFolder(folder ?? p?.folder ?? "");
  const folders = foldersIn(tree.data ?? []);
  const save = async () => {
    if (!p || saving) return;
    if (!nextTitle) {
      toast({ title: t("wiki.form.required"), icon: "x" });
      return;
    }
    setSaving(true);
    try {
      let current = p;
      if (nextFolder !== p.folder)
        current = await action.mutateAsync({ type: "move", slug: p.slug, folder: nextFolder });
      if (nextTitle !== p.title)
        current = await action.mutateAsync({ type: "rename", slug: current.slug, title: nextTitle });
      successHaptic();
      toast({ title: nextTitle !== p.title ? t("wiki.renamed") : t("wiki.saved") });
      leave();
      router.dismissTo(`/wiki/${encodeURIComponent(current.slug)}`);
    } catch (e) {
      failed(e);
    } finally {
      setSaving(false);
    }
  };
  const words = useFieldText("body");
  const input = [styles.input, words, { color: c.ink }];
  const dirty = Boolean(p) && (nextTitle !== p?.title || nextFolder !== p?.folder);
  const leave = useUnsavedGuard(dirty && !saving);
  if (!p)
    return (
      <SettingsPage title={t("wiki.renameOrMove")}>
        {page.isError ? (
          <LoadFailed error={page.error} onRetry={() => void page.refetch()} />
        ) : (
          <SkeletonList rows={2} />
        )}
      </SettingsPage>
    );
  return (
    // A settings form: the fields in a group on the grouped gray, Salvar in the bar.
    <SettingsPage
      title={t("wiki.renameOrMove")}
      action={{ label: t("common.save"), onPress: () => void save(), disabled: saving || !dirty }}
      busy={saving}
    >
      <Gap />
      <GroupedList>
        <GroupedField label={t("wiki.form.title")}>
          <TextInput
            value={title ?? p.title}
            onChangeText={setTitle}
            accessibilityLabel={t("wiki.form.title")}
            placeholder={t("wiki.form.titlePlaceholder")}
            placeholderTextColor={c.faint}
            {...NEXT_FIELD}
            style={input}
          />
        </GroupedField>
        <GroupedField label={t("wiki.form.folder")}>
          <TextInput
            value={folder ?? p.folder}
            onChangeText={setFolder}
            accessibilityLabel={t("wiki.form.folder")}
            placeholder={t("wiki.form.folderPlaceholder")}
            placeholderTextColor={c.faint}
            autoCapitalize="words"
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            style={input}
          />
        </GroupedField>
      </GroupedList>
      {folders.length > 0 ? (
        <>
          <GroupedHeader>{t("wiki.folders")}</GroupedHeader>
          <FolderChips folders={folders} value={nextFolder} onPick={setFolder} />
        </>
      ) : null}
    </SettingsPage>
  );
}

/** A folder as typed: no slashes at its ends. */
export const cleanFolder = (folder: string) => folder.trim().replace(/^\/+|\/+$/g, "");

/**
 * The folders in use as one-tap choices, "Raiz" first: the app's filter pills, on one line that scrolls sideways
 * from the screen's edge (they bleed out of the form's padding, as every row of pills does).
 */
export function FolderChips({
  folders,
  value,
  onPick,
}: {
  folders: string[];
  value: string;
  onPick: (folder: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.bleed}>
      {/* "Raiz" is the empty folder: its key is "" (a folder's own path never is). */}
      <Filters
        items={[{ key: "", label: t("wiki.root") }, ...folders.map((f) => ({ key: f, label: f }))]}
        value={value}
        onChange={onPick}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  lead: { paddingHorizontal: SCREEN_X, marginTop: -4 },
  // Right under the large title, as Drive's.
  search: { paddingHorizontal: SCREEN_X, paddingBottom: 10 },
  around: { marginHorizontal: 16, borderRadius: 20, overflow: "hidden" },
  pickBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  words: { paddingHorizontal: PAGE_X, paddingTop: SPACE[4] },
  diffWrap: { paddingHorizontal: SCREEN_X, paddingBottom: 12, gap: 8 },
  // A page's skeleton: the title's 28-point line, the byline's, then the text's lines on the body's rhythm.
  bones: { gap: 12, paddingHorizontal: PAGE_X },
  boneTitle: { height: 28, width: "70%", borderRadius: 8, marginTop: 4 },
  boneLine: { height: 14, borderRadius: 6 },
  boneBy: { width: "40%", marginBottom: 12 },
  // A form field's input in its row (the label's column beside it).
  input: { flex: 1, paddingVertical: 12, paddingHorizontal: 0 },
  // Pills run from the screen's edge, out of the form's 16 padding.
  bleed: { marginHorizontal: -16 },
});
