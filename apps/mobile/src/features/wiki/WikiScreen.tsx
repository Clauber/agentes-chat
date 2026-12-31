import { useWikiGraph, useWikiTree, type WikiPageSummary } from "@agenteschat/client";
import { mayAsk } from "@agenteschat/client/lib/audience";
import { can } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { mostUrgentSync, syncState, syncsSaid } from "@agenteschat/client/lib/wiki-git-sync";
import { useFocusEffect } from "expo-router/react-navigation";
import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  DOCK,
  Dock,
  type HeaderAction,
  type HeaderMenuItem,
  Icon,
  IconButton,
  PageChip,
  SectionHeader,
  SkeletonList,
} from "@/ui";
import { RoomyPage } from "@/ui/RoomyPage";
import { moreAction } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { FirstUse, LoadFailed, NoMatch, NoneHere } from "../shared/FirstUse";
import { useDirectory, useGrowingList, usePullRefresh } from "../shared/hooks";
import { firstOf } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { picksShape } from "../shared/PicksGlass";
import { goBack, useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SeeMore } from "../shared/SeeMore";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { useSayToAgent } from "../shared/useSayToAgent";
import { SYNC_LOOK } from "./git/parts";
import { useWikiGitHere } from "./git/useWikiGitHere";
import { FOLDER_SHOWS, folderName, inFolder, pathSaid, type WikiGroup, wikiList } from "./logic";
import {
  newWikiPage,
  openWikiFolder,
  openWikiGitConnect,
  openWikiGitSync,
  openWikiMap,
  openWikiPage,
  openWikiTrash,
} from "./open";
import { lastRead } from "./recents";
import { useWikiActs, useWikiBulkDelete } from "./useWikiActs";
import { WikiAccessTray } from "./WikiAccessTray";
import { WikiAgentsTray } from "./WikiAgentsTray";
import { WikiRow } from "./WikiRow";

/** The rows drawn as the page opens, and as many more each time its end comes near. */
const FIRST = 16;

/**
 * The wiki, from the menu, or one of its folders (ADR 0339): its pages by where they are, each as itself made small
 * before its title and a quiet line. The pinned ones lead with their pin, then the pages right there, then each folder
 * with the first of its own under its name, which opens it whole. A big wiki begins with what was last read on this
 * phone.
 *
 * Its glass asks the right hand, who looks it up here, and holds the search. A press opens a page. A hold does what is
 * done to one, or begins picking several: the list stays as it is, the glass holds how many and what may be done to
 * them all, and a folder that shows only its first pages may show the rest.
 */
export function WikiScreen({ folder = "" }: { folder?: string }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Pages folder={folder} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Pages({ folder }: { folder: string }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const acts = useWikiActs();
  const bulkDelete = useWikiBulkDelete();
  const { writes } = acts;
  // Who reads the pages, agents too, is set by whoever says who may do what (the server checks it again).
  const setsAccess = writes && can(org, "manage_roles");
  const tree = useWikiTree(orgId);
  const pages = tree.data;
  const git = useWikiGitHere();
  // Only whether anything links to anything: a sky of lone stars says nothing.
  const graph = useWikiGraph(orgId, folder === "");
  const pull = usePullRefresh(() => Promise.allSettled([tree.refetch(), ...(folder ? [] : [graph.refetch()])]));
  // Read again each time the page shows: one opened from here comes first on the way back.
  const [read, setRead] = useState(() => lastRead(orgId));
  useFocusEffect(
    useCallback(() => {
      const now = lastRead(orgId);
      setRead((was) => (was.join() === now.join() ? was : now));
    }, [orgId]),
  );

  const [picks, setPicks] = useState<ReadonlySet<string> | null>(null);
  /** The folders that show all of their pages, as one picks. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const hint = t(folder ? "filters.search" : "wiki.searchPlaceholder");
  const search = useSearchDock(hint, () => page.current?.scrollTo({ y: 0 }));
  const q = useDeferredValue(search.q.trim());
  const groups = useMemo(
    () => (pages ? wikiList(pages, { folder, q, read, whole: (path) => whole.has(path) }) : []),
    [pages, folder, q, read, whole],
  );
  const held = (groups ?? []).reduce((n, g) => n + g.items.length, 0);
  const { rows, more } = useGrowingList(q, FIRST);
  // Every page of the folder, whatever the search shows: what deleting it takes.
  const ofFolder = useMemo(() => (pages ?? []).filter((p) => inFolder(p, folder)), [pages, folder]);
  // All that is here or was found, whatever a folder shows of it: what "Select all" picks.
  const here = useMemo(() => (q ? (groups ?? []).flatMap((g) => g.items) : ofFolder), [q, groups, ofFolder]);
  const chosen = picks ? (pages ?? []).filter((p) => picks.has(p.id)) : [];
  const stop = () => setPicks(null);

  // Moved to the trash from here, a folder is on its way back: it doesn't say so of itself.
  const out = useRef(false);
  const open = useLatest((p: WikiPageSummary) => openWikiPage(p.slug));
  const menuWords = { label: t("common.more"), cancel: t("common.cancel") };
  const hold = useLatest((p: WikiPageSummary) =>
    moreAction(
      p.title,
      acts.rowMenu(p, () => setPicks(new Set([p.id]))),
      menuWords,
    )?.onPress(),
  );
  const pick = useCallback(
    (p: WikiPageSummary) =>
      setPicks((was) => {
        const next = new Set(was);
        if (!next.delete(p.id)) next.add(p.id);
        return next;
      }),
    [],
  );

  const some = (pages ?? []).length > 0;
  // A folder's own repository, or the wiki's syncs, which one page shows.
  const syncs = git.syncs.data ?? [];
  const sync = folder ? syncs.find((one) => one.folder === folder) : mostUrgentSync(syncs);
  const stuck = !folder && sync && SYNC_LOOK[syncState(sync)].warn ? syncsSaid(t, syncs, sync) : "";
  const title = folder ? folderName(folder) : t("wiki.title");
  const items: HeaderMenuItem[] = [
    ...(writes && some
      ? [
          {
            icon: "checkc",
            sf: "checklist",
            label: t("wiki.bulk.select"),
            onPress: () => setPicks(new Set()),
          } satisfies HeaderMenuItem,
        ]
      : []),
    ...(graph.data?.edges.some((e) => e.from !== e.to)
      ? [{ icon: "star", sf: "sparkles", label: t("wiki.openGraph"), onPress: openWikiMap } satisfies HeaderMenuItem]
      : []),
    ...(setsAccess
      ? [
          {
            icon: "members",
            sf: "person.2",
            label: folder ? t("wiki.audience") : t("wiki.audienceRootTitle"),
            section: "wiki",
            onPress: () => sheet.open(<WikiAccessTray folder={folder} />),
          } satisfies HeaderMenuItem,
        ]
      : []),
    ...(git.syncs.data
      ? [
          {
            icon: "gitPull",
            sf: "arrow.triangle.pull",
            label: t(sync ? "wiki.gitSync.see" : "wiki.gitSync.connectGit"),
            section: "wiki",
            onPress: () => (sync ? openWikiGitSync(folder && sync.id) : openWikiGitConnect(folder)),
          } satisfies HeaderMenuItem,
        ]
      : []),
    ...(!folder && writes
      ? [
          {
            icon: "trash",
            sf: "trash",
            label: t("wiki.trash.title"),
            section: "wiki",
            onPress: openWikiTrash,
          } satisfies HeaderMenuItem,
        ]
      : []),
    ...(folder && writes && ofFolder.length > 0
      ? [
          {
            icon: "trash",
            sf: "trash",
            label: t("wiki.bulk.deleteFolder", { folder: title }),
            destructive: true,
            section: "out",
            disabled: bulkDelete.pending,
            onPress: () =>
              bulkDelete.ask(
                { folder },
                ofFolder.length,
                t("wiki.bulk.deleteFolderTitle", { folder: pathSaid(folder), count: ofFolder.length }),
                () => {
                  out.current = true;
                  goBack();
                },
              ),
          } satisfies HeaderMenuItem,
        ]
      : []),
  ];
  const menu = moreAction(title, items, menuWords);
  const actions: HeaderAction[] = picks
    ? chosen.length < here.length
      ? [
          {
            icon: "checks",
            sf: "checkmark.circle",
            text: true,
            label: t("mobile.picks.all"),
            onPress: () => setPicks(new Set(here.map((p) => p.id))),
          },
        ]
      : []
    : [
        ...(writes
          ? [
              {
                icon: "plus",
                sf: "plus",
                label: t("wiki.newPage"),
                onPress: () => newWikiPage(folder ? { folder } : {}),
              } satisfies HeaderAction,
            ]
          : []),
        ...(menu ? [menu] : []),
      ];

  const hand = rightHandOf(dir.agents);
  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: hand && mayAsk(org, hand) ? hand : null,
    hint: t("mobile.wiki.ask"),
    keep: `ask:wiki:${orgId}/${folder}`,
    send: (text) =>
      say(
        hand?.id ?? "",
        folder ? t("mobile.wiki.tellFolder", { folder: pathSaid(folder), text }) : t("mobile.wiki.tell", { text }),
      ),
  });
  const trash = () =>
    bulkDelete.ask(
      { ids: chosen.map((p) => p.id) },
      chosen.length,
      t("wiki.bulk.deleteTitle", { count: chosen.length }),
      stop,
    );
  const glass = picks
    ? picksShape({
        count: chosen.length,
        said: t("wiki.bulk.selected", { count: chosen.length }),
        hint: t("wiki.bulk.select"),
        busy: bulkDelete.pending,
        onClose: stop,
        ...(setsAccess
          ? {
              act: {
                label: t("wiki.bulk.agents"),
                onPress: () =>
                  sheet.open(
                    <WikiAgentsTray
                      ids={chosen.map((p) => p.id)}
                      // What couldn't be changed stays picked, so one sees which it was.
                      onSaved={(left) => setPicks(left.length > 0 ? new Set(left) : null)}
                    />,
                  ),
              },
              others: [{ icon: "trash" as const, label: t("wiki.bulk.delete"), onPress: trash }],
            }
          : { act: { label: t("wiki.bulk.delete"), onPress: trash } }),
      })
    : pages && !some
      ? null
      : search.on || !ask
        ? search.shape
        : (ask.shape ?? ask.rest(<IconButton soft icon="search" label={hint} onPress={search.open} />));

  // What was last read leads a big wiki: the groups after it are named then, so each says what it is.
  const led = groups?.[0]?.kind === "read";
  const headOf = (g: WikiGroup, before: WikiGroup | undefined) => {
    switch (g.kind) {
      case "folder":
        return g.name;
      case "read":
        return t("mobile.wiki.continue");
      case "found":
        return t("wiki.results", { count: g.count });
      case "pinned":
        return led ? t("wiki.pinnedPages") : null;
      default:
        return led || before?.kind === "folder" ? t("wiki.tree") : null;
    }
  };
  const above = folder.split("/").slice(0, -1).join("/");
  return (
    <PaperScreen
      title={title}
      {...(above ? { subtitle: pathSaid(above) } : {})}
      {...(actions.length > 0 ? { actions } : {})}
      chips={
        sync && stuck ? (
          <PageChip
            label={stuck}
            said={`${t("wiki.gitSync.page")}, ${stuck}`}
            leading={(color) => <Icon name={SYNC_LOOK[syncState(sync)].icon} size={18} color={color} />}
            onPress={() => openWikiGitSync()}
          />
        ) : undefined
      }
      pull={pull}
      scroll={page}
      {...(held > rows ? { grows: { of: `${q}|${rows}`, more } } : {})}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      {!pages ? (
        tree.isError ? (
          <LoadFailed error={tree.error} onRetry={() => void tree.refetch()} size="page" />
        ) : (
          <SkeletonList rows={6} />
        )
      ) : !some ? (
        <FirstUse
          place="wiki"
          acts={writes}
          label={t("wiki.newPage")}
          onPress={() => newWikiPage(folder ? { folder } : {})}
        />
      ) : !groups ? (
        out.current ? null : (
          <NoneHere title={t("mobile.wiki.folderGone")} />
        )
      ) : held === 0 ? (
        <NoMatch q={search.q} onClear={search.clear} />
      ) : (
        firstOf(groups, rows).map((g, i) => {
          const head = headOf(g, groups[i - 1]);
          return (
            <View key={g.key}>
              {head ? (
                <SectionHeader
                  title={head}
                  {...(g.kind !== "folder"
                    ? {}
                    : picks
                      ? { count: g.count }
                      : {
                          action: {
                            label: t("wiki.pageCount", { count: g.count }),
                            onPress: () => openWikiFolder(g.key),
                            said: true,
                          },
                        })}
                />
              ) : null}
              {g.items.map((p) => (
                <WikiRow
                  key={p.id}
                  page={p}
                  at={g.kind === "folder" ? g.key : folder}
                  marked={g.kind === "pinned"}
                  picked={picks?.has(p.id) ?? false}
                  onOpen={open}
                  onHold={hold}
                  onPick={picks ? pick : undefined}
                />
              ))}
              {picks && g.more > 0 && g.items.length === FOLDER_SHOWS ? (
                <SeeMore of={g.name} onPress={() => setWhole((was) => new Set(was).add(g.key))} />
              ) : null}
            </View>
          );
        })
      )}
    </PaperScreen>
  );
}
