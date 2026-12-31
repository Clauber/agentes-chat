import {
  type ThreadInfo,
  useApi,
  useMarkAllThreadsRead,
  useTasksUnread,
  useThreadList,
  useThreadMutation,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { MISSIONS_RETIRED } from "@agenteschat/client/lib/missions-retired";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { stopThreadWork } from "@agenteschat/client/lib/threads";
import { Fragment, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { STORED } from "@/lib/storage";
import { Button, DOCK, Dock, type HeaderAction, SkeletonList, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { RoomyPage } from "@/ui/RoomyPage";
import { useAskGlass } from "../shared/AskGlass";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { picksShape } from "../shared/PicksGlass";
import { THREAD_LIST } from "../shared/queries";
import { SheetHostProvider } from "../shared/SheetHost";
import { TeamSkyEmpty } from "../shared/TeamSkyEmpty";
import { useSayToAgent } from "../shared/useSayToAgent";
import { ConversationItem } from "./ConversationRowView";
import { CollapsibleSection, useCollapsedSections } from "./HomeSection";
import { type ConversationRow, THREAD_SECTIONS, threadRows, threadSections, unreadThreadCount } from "./logic";
import { askThreadWork } from "./thread-work";
import { useRowStates } from "./useHomeNow";
import { useConversationRows, useRowFacts } from "./useRows";
import { useWaitingItems } from "./useWaitingItems";

/** Rows whose agent moves (a long list stays light). */
const LIVE_ROWS = 8;
/** The rows say what waits on me in each thread, never who works: a thread knows its own (`threadWorkState`). */
const NO_WORK: never[] = [];

/**
 * Threads: the threads I follow, that mention me or that wait on me, a page pushed (`/conversations/threads`) from the
 * menu or a link to them, in a team's workspace and a personal one alike (ADR 0339). Conversas' rows, each with its
 * faint line ("Thread · #produto") over the name and what waits on you there or its state in words, as Conversas says
 * it; what is closed sits at the end. A mission still open is one of them since missions were retired (ADR 0029; the
 * section Missões stays off). What waits on you is in Caixa, not repeated here. Loading: rows of its own shape. Empty:
 * the sky with the team, and the way to the conversations. One pane on every screen: a row pushes its thread, on a large
 * screen too (ADR 0212), where the list keeps to the readable column. With replies unread, the bar's "Marcar tudo como lido" reads every thread the count counts and
 * the tasks' conversations.
 *
 * Its glass asks the right hand what was left open, without leaving the page. "Selecionar" lists the open threads I may
 * close, each a check, and the glass holds what is picked: "Fechar" asks first whether to stop work still running, as
 * the web does.
 */
export function ThreadsScreen() {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Threads />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Threads() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const markAllRead = useMarkAllThreadsRead(orgId);
  const unreadTasks = useTasksUnread(orgId).unread;
  // Rows kept while nothing in them changes, their words worked out once here: a row redraws only when its own did.
  const list = useConversationRows();
  const factsOf = useRowFacts();
  const stateOf = useRowStates({ rows: list.rows, work: NO_WORK, waiting: useWaitingItems().items });
  const { collapsed, toggle } = useCollapsedSections(STORED.threadsCollapsed, THREAD_SECTIONS);
  const rows = threadRows(list.rows);
  const pull = usePullRefresh(() => list.refetch());
  const bulk = useBulkClose();
  // The rows' threads as the server sent them: who may close each, and whether work runs there.
  const threads = useThreadList(orgId, THREAD_LIST);
  const threadData = threads.data;
  const infos = useMemo(
    () => new Map((threadData?.pages.flatMap((p) => p.threads) ?? []).map((x) => [x.id, x])),
    [threadData],
  );
  const [picks, setPicked] = useState<ReadonlySet<string> | null>(null);
  const closable = rows.filter(
    (r): r is Extract<ConversationRow, { kind: "thread" | "mission" }> =>
      r.kind === "thread" && !r.closed && infos.get(r.threadId)?.canManage === true,
  );
  // The last one closed meanwhile, by somebody else too: nothing is left to pick from.
  const picked = closable.length > 0 ? picks : null;
  const sections = threadSections(picked ? closable : rows);
  const onPick = useCallback(
    (r: ConversationRow) =>
      r.kind === "thread" &&
      setPicked((now) => {
        const next = new Set(now);
        if (next.has(r.threadId)) next.delete(r.threadId);
        else next.add(r.threadId);
        return next;
      }),
    [],
  );
  const chosen = closable.flatMap((r) => (picked?.has(r.threadId) ? (infos.get(r.threadId) ?? []) : []));
  const actions: HeaderAction[] = picked
    ? chosen.length < closable.length
      ? [
          {
            icon: "checks",
            sf: "checkmark.circle",
            text: true,
            label: t("mobile.picks.all"),
            onPress: () => setPicked(new Set(closable.map((r) => r.threadId))),
          },
        ]
      : []
    : [
        ...(unreadThreadCount(list.rows) + unreadTasks > 0 || markAllRead.isPending
          ? [
              {
                icon: "checks",
                sf: "checkmark.circle",
                label: t("unreads.markAll"),
                disabled: markAllRead.isPending,
                onPress: () =>
                  markAllRead.mutate(undefined, {
                    onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
                  }),
              } satisfies HeaderAction,
            ]
          : []),
        ...(closable.length > 0
          ? [
              {
                icon: "checkc",
                sf: "checklist",
                label: t("threads.pickShort"),
                onPress: () => setPicked(new Set()),
              } satisfies HeaderAction,
            ]
          : []),
      ];
  const hand = rightHandOf(useDirectory().agents);
  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: hand,
    hint: t("mobile.threads.ask"),
    keep: `ask:threads:${orgId}`,
    send: (words) => say(hand?.id ?? "", words),
  });
  const glass = picked
    ? picksShape({
        count: chosen.length,
        said: t("threads.selected", { count: chosen.length }),
        hint: t("threads.pickShort"),
        act: { label: t("threads.actions.close"), onPress: () => bulk(chosen, () => setPicked(null)) },
        onClose: () => setPicked(null),
      })
    : ask && rows.length > 0
      ? (ask.shape ?? ask.rest())
      : null;
  let live = 0;
  return (
    <PaperScreen
      title={t("mobile.threads.title")}
      {...(actions.length > 0 ? { actions } : {})}
      pull={pull}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      {list.loading && MISSIONS_RETIRED ? (
        // Threads alone, with no heading, as the rows will stand (missions are retired, ADR 0029).
        <SkeletonList rows={5} />
      ) : list.loading ? (
        // The sections as they will stand (closed if closed, no count until known): nothing moves when rows land.
        <>
          <CollapsibleSection
            title={t("mobile.threads.section.missions")}
            collapsed={collapsed.includes("missions")}
            onToggle={() => toggle("missions")}
          >
            <SkeletonList rows={2} />
          </CollapsibleSection>
          <CollapsibleSection
            title={t("mobile.threads.section.threads")}
            collapsed={collapsed.includes("threads")}
            onToggle={() => toggle("threads")}
          >
            <SkeletonList rows={3} />
          </CollapsibleSection>
        </>
      ) : (list.failed || (threads.isError && !threadData)) && rows.length === 0 ? (
        // Nothing kept to read: the list's error, with the way to ask again.
        <LoadFailed
          error={threads.error}
          onRetry={() => {
            void list.refetch();
            void threads.refetch();
          }}
          size="page"
        />
      ) : rows.length === 0 ? (
        <TeamSkyEmpty
          title={t("mobile.empty.threads.title")}
          text={t("mobile.empty.threads.text")}
          action={
            <Button
              variant="secondary"
              size="sm"
              label={t("mobile.empty.threads.action")}
              onPress={() => router.navigate("/")}
            />
          }
        />
      ) : (
        sections.map((s) => {
          // One kind alone needs no heading: "Threads" under the title "Threads" said it twice, and a heading folded
          // away would hide the whole list.
          const alone = sections.length === 1;
          const off = !alone && collapsed.includes(s.key);
          const items = s.rows.map((r) => (
            <ConversationItem
              key={r.key}
              row={r}
              facts={factsOf(r, stateOf(r))}
              live={!off && live++ < LIVE_ROWS}
              {...(picked ? { onPick, picked: picked.has(r.threadId) } : {})}
            />
          ));
          return alone ? (
            <Fragment key={s.key}>{items}</Fragment>
          ) : (
            <CollapsibleSection
              key={s.key}
              title={t(`mobile.threads.section.${s.key}`)}
              collapsed={off}
              onToggle={() => toggle(s.key)}
            >
              {items}
            </CollapsibleSection>
          );
        })
      )}
    </PaperScreen>
  );
}

/** Closes the picked threads, all at once. Work still on in one asks first (`askThreadWork`). */
function useBulkClose() {
  const { t } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const api = useApi();
  const mutation = useThreadMutation(orgId);
  return (threads: ThreadInfo[], done: () => void) => {
    const close = async (stop: boolean) => {
      if (stop && !(await stopThreadWork(api, orgId, threads)))
        return toast({ title: t("agentComputer.kept.stopFailed"), icon: "x" });
      done();
      const closed = await Promise.all(
        threads.map((thread) =>
          mutation.mutateAsync({ type: "action", thread, action: "close" }).then(
            () => null,
            (error: unknown) => errorText(t, error),
          ),
        ),
      );
      const why = closed.find((said) => said !== null);
      const count = closed.filter((said) => said === null).length;
      if (count > 0) toast({ title: t("threads.toast.closeMany", { count }), icon: "check" });
      if (why) toast({ title: why, icon: "x" });
    };
    askThreadWork(t, threads, "close", (stop) => void close(stop));
  };
}
