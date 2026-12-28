import {
  type Issue,
  type IssueStatus,
  type UnreadTask,
  useIssueColumns,
  useIssueProjects,
  useIssues,
  useUnreadTasks,
} from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { liveProjectFilter, NO_PROJECT } from "@agenteschat/client/lib/issue-projects";
import { unreadElsewhere } from "@agenteschat/client/lib/issues";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { Fragment, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { readCached, writeCached } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import { DOCK, Dock, IconButton, PageChip, Refreshing, type RowMenuItem, SectionHeader, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { RoomyPage } from "@/ui/RoomyPage";
import { LIST_FIRST } from "../chats/logic";
import { mayCreate } from "../new/logic";
import { useAskGlass } from "../shared/AskGlass";
import { FirstUse, LoadFailed, NoMatch, NoneHere, NoResults } from "../shared/FirstUse";
import { useDirectory, useGrowingList, useMeId, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { PlaceFilters } from "../shared/PlaceFilters";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider } from "../shared/SheetHost";
import { useSayToAgent } from "../shared/useSayToAgent";
import { issueBoard, passesFilter, type TaskFilter, type TaskGroup, taskGroups, taskTitleText } from "./logic";
import { ProjectDot } from "./parts";
import { openTaskPick } from "./pick";
import { StateMark } from "./StateMark";
import { type BoardPager, TaskBoard } from "./TaskBoard";
import { TaskRow, UnreadTaskRow } from "./TaskRow";

/** Rows whose agent moves (a long list stays light). */
const LIVE_ROWS = 8;
const FILTERS: readonly TaskFilter[] = ["team", "mine", "done"];

type TaskView = "list" | "board";
/** How the person last looked at their tasks, on this phone. */
const VIEW = "tasks-view";

/**
 * Tasks, from the menu (ADR 0339): one page with the words over it that say which ones it shows (everyone's, mine, the
 * ones done), then the tasks by state, each as a conversation is in Conversas: who has it, how it stands in a sentence,
 * when it is for. Its glass asks the right hand for something without leaving the page, and holds the search, which
 * looks in every task.
 *
 * The menu at the words' end turns the list into the board, whose stages take the words' place and are swiped one at a
 * time, and picks a project: the page then shows that project's tasks alone (or those with none), which the server
 * filters, says so under its title, and a new task starts in it. The board's columns are edited on the web.
 */
export function IssuesScreen() {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Tasks />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Tasks() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const meId = useMeId();
  const [view, setView] = useState<TaskView>(() => (readCached(VIEW) === "board" ? "board" : "list"));
  const [filter, setFilter] = useState<TaskFilter>("team");
  const [stage, setStage] = useState<IssueStatus>("todo");
  // "": every task. A project's id, or `none`.
  const [picked, setPicked] = useState("");
  const all = useIssues(orgId);
  const projects = useIssueProjects(orgId).data?.projects ?? [];
  // A project deleted while it was picked: every task again.
  const shown = liveProjectFilter(projects, picked);
  const project = projects.find((p) => p.id === shown);
  const issues = useIssues(orgId, "", shown);
  const columns = useIssueColumns(orgId);
  const { list: unreadList, byTask: unread } = useUnreadByTask();
  const pull = usePullRefresh(() =>
    Promise.all([all.refetch(), columns.refetch(), ...(shown ? [issues.refetch()] : [])]),
  );
  const pager = useRef<BoardPager>(null);

  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("mobile.issues.search"), () => page.current?.scrollTo({ y: 0 }));
  const query = search.q.trim().toLowerCase();
  // A search looks in every task as a list, over whichever view is on.
  const list = view === "list" || query !== "";
  const groups = useMemo(() => {
    const tasks = issues.data ?? [];
    if (!list) return [];
    if (!query) return taskGroups(tasks, filter, meId);
    const found = tasks.filter((i) => `${taskTitleText(i.title)} #${i.number}`.toLowerCase().includes(query));
    return taskGroups(found, "all", meId);
  }, [issues.data, list, query, filter, meId]);
  const board = useMemo(() => issueBoard(issues.data ?? [], columns.data ?? []), [issues.data, columns.data]);
  const mine = useMemo(() => (issues.data ?? []).filter((i) => passesFilter(i, "mine", meId)).length, [issues, meId]);
  // A screenful of rows as the list slides in, and as many more each time its end comes near.
  const held = list
    ? groups.reduce((n, g) => n + g.items.length, 0)
    : Math.max(0, ...board.map((b) => b.groups.reduce((n, g) => n + g.items.length, 0)));
  const of = `${view}|${filter}|${shown}|${query}`;
  const { rows, more } = useGrowingList(of, LIST_FIRST);

  const mayNew = mayCreate(org, "task");
  const openNew = () =>
    project && !project.archived
      ? router.push({ pathname: "/issues/new", params: { project: project.id } })
      : router.push("/issues/new");
  const pickProject = () => {
    openTaskPick({ what: "projectFilter", value: shown, apply: setPicked });
    router.push("/issues/pick");
  };
  const see = (next: TaskView) => {
    setView(next);
    writeCached(VIEW, next);
  };
  // Nothing at all in the workspace (whatever the filter): its first use, with nothing to look for either.
  const empty = all.isSuccess && (all.data ?? []).length === 0;
  const failed = all.isError && !all.data;

  const hand = rightHandOf(useDirectory().agents);
  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: hand,
    hint: hand && isPersonal(org) ? t("issues.askButton", agentGrammar(hand.name)) : t("mobile.issues.ask"),
    keep: "ask:tasks",
    send: (words) => say(hand?.id ?? "", words),
  });
  const finds = empty || failed ? null : search.shape;
  const glass =
    search.on || !ask
      ? finds
      : (ask.shape ??
        ask.rest(
          finds ? <IconButton soft icon="search" label={t("mobile.issues.search")} onPress={search.open} /> : null,
        ));

  const items: RowMenuItem[] = [
    {
      icon: "list",
      label: t("mobile.issues.viewList"),
      checked: view === "list",
      section: "view",
      onPress: () => see("list"),
    },
    {
      icon: "grid",
      label: t("mobile.issues.viewBoard"),
      checked: view === "board",
      section: "view",
      onPress: () => see("board"),
    },
    ...(projects.length > 0
      ? [
          {
            icon: "filter" as const,
            label: t("issues.projects.label"),
            sub: project?.name ?? t(shown === NO_PROJECT ? "issues.projects.none" : "issues.projects.all"),
            section: "project",
            onPress: pickProject,
          },
        ]
      : []),
  ];
  return (
    <PaperScreen
      title={t("mobile.issues.title")}
      chips={
        shown ? (
          <PageChip
            leading={<ProjectDot color={project?.color} />}
            label={project?.name ?? t("issues.projects.none")}
            onPress={pickProject}
          />
        ) : null
      }
      {...(mayNew ? { actions: [{ icon: "plus", sf: "plus", label: t("mobile.issues.new"), onPress: openNew }] } : {})}
      pull={pull}
      scroll={page}
      {...(held > rows ? { grows: { of: `${of}|${rows}`, more } } : {})}
      {...(glass ? { dock: <Dock shape={glass} />, dockHeight: DOCK.height } : {})}
    >
      {all.isLoading ? (
        // Loading: the rows' own shape, never a spinner.
        <SkeletonList rows={6} />
      ) : failed ? (
        <LoadFailed error={all.error} onRetry={() => void all.refetch()} size="page" />
      ) : empty ? (
        <FirstUse place="tasks" acts={mayNew} label={t("mobile.issues.new")} onPress={openNew} />
      ) : (
        <>
          {query ? null : (
            <PlaceFilters<TaskFilter | IssueStatus>
              label={t("mobile.issues.filters")}
              items={
                view === "board"
                  ? board.map((b) => ({ key: b.stage, label: t(`mobile.issues.section.${b.stage}`), count: b.count }))
                  : FILTERS.map((key) => ({
                      key,
                      label: t(`mobile.issues.show.${key === "team" && isPersonal(org) ? "all" : key}`),
                      count: key === "mine" ? mine : 0,
                    }))
              }
              value={view === "board" ? stage : filter}
              onChange={(key) =>
                view === "board" ? pager.current?.go(key as IssueStatus) : setFilter(key as TaskFilter)
              }
              menu={{ icon: "more", label: t("common.more"), items }}
            />
          )}
          {/* A project just picked loads under the words, which stay where they are. */}
          {issues.isLoading ? (
            <SkeletonList rows={6} />
          ) : issues.isError && !issues.data ? (
            <LoadFailed error={issues.error} onRetry={() => void issues.refetch()} size="panel" />
          ) : (
            <Refreshing busy={issues.isPlaceholderData} label={t("common.loading")}>
              {/* A search leaves tasks out on purpose, and so do the words that aren't everyone's. */}
              {query || (view === "list" && filter !== "team") ? null : (
                <UnreadElsewhere
                  unread={unreadList}
                  shown={list ? groups.flatMap((g) => g.items) : (issues.data ?? [])}
                  all={all.data ?? []}
                />
              )}
              {!list ? (
                <TaskBoard
                  ref={pager}
                  board={board}
                  rows={rows}
                  mayNew={mayNew}
                  project={shown}
                  unread={unread}
                  onStage={setStage}
                />
              ) : groups.length > 0 ? (
                <TaskGroups groups={groups} rows={rows} project={shown === ""} unread={unread} />
              ) : query ? (
                <NoMatch q={search.q} onClear={search.clear} />
              ) : shown ? (
                <NoResults
                  icon="filter"
                  title={t("issues.noResults")}
                  label={t("filters.clearAll")}
                  onPress={() => setPicked("")}
                />
              ) : (
                <NoneHere title={t("mobile.issues.columnEmpty")} />
              )}
            </Refreshing>
          )}
        </>
      )}
    </PaperScreen>
  );
}

/** Each task's unread replies and mentions of me (ADR 0145), read once for a whole view, never by each card or row. */
function useUnreadByTask() {
  const list = useUnreadTasks(useOrgId()).data;
  const byTask = useMemo(() => {
    const map = new Map<string, UnreadTask>();
    for (const u of list ?? []) if (!map.has(u.issueId)) map.set(u.issueId, u);
    return map;
  }, [list]);
  return { list, byTask };
}

/** The tasks by state, under each state's mark and name: `rows` of them for now. */
function TaskGroups({
  groups,
  rows,
  project,
  unread,
}: {
  groups: TaskGroup[];
  rows: number;
  project: boolean;
  unread: ReadonlyMap<string, UnreadTask>;
}) {
  const { t } = useTranslation();
  let row = 0;
  return groups.map((g) =>
    row >= rows ? null : (
      <Fragment key={g.key}>
        <SectionHeader
          title={t(g.key === "canceled" ? "mobile.issues.section.canceled" : `mobile.issues.list.${g.key}`)}
          count={g.items.length}
          mark={<StateMark status={g.status} />}
        />
        {g.items.map((i) => {
          row += 1;
          const counts = unread.get(i.id);
          return row > rows ? null : (
            <TaskRow
              key={i.id}
              issue={i}
              live={row <= LIVE_ROWS}
              project={project}
              unread={counts?.unread ?? 0}
              mentions={counts?.mentions ?? 0}
            />
          );
        })}
      </Fragment>
    ),
  );
}

/**
 * The tasks the menu's count stands for that the page doesn't show (another project's, one that is done or canceled),
 * first, so the count always leads to them.
 */
function UnreadElsewhere({
  unread,
  shown,
  all,
}: {
  unread: UnreadTask[] | undefined;
  shown: readonly Issue[];
  all: readonly Issue[];
}) {
  const { t } = useTranslation();
  const tasks = unreadElsewhere(
    unread,
    shown.map((i) => i.id),
  );
  if (tasks.length === 0) return null;
  return (
    <>
      <SectionHeader title={t("mobile.issues.unreadElsewhere")} count={tasks.length} />
      {tasks.map((u) => {
        const task = all.find((i) => i.id === u.issueId);
        return task ? (
          <TaskRow key={u.issueId} issue={task} live={false} project unread={u.unread} mentions={u.mentions} />
        ) : (
          <UnreadTaskRow key={u.issueId} task={u} />
        );
      })}
    </>
  );
}
