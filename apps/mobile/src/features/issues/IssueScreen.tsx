import { type Issue, keys, useApi, useChannels, useIssue } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { AfterTransition, DOCK, Dock, EmptyState, SCREEN_X, SkeletonList } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { IssueWorkLine } from "../chat/WorkLine";
import { LIST_FIRST } from "../chats/logic";
import { moreAction } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useGrowingList, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { IssueActivityFeed } from "./IssueActivity";
import { taskTitleText } from "./logic";
import { TaskDescription } from "./TaskDescription";
import { TaskFacts } from "./TaskFacts";
import { SubTasks, TaskFiles, TaskLinks } from "./TaskLinks";
import { TaskSteps } from "./TaskSteps";
import { WaitingCard, WorkCard } from "./TaskWork";
import { useFinish, useIssueMenu, useIssuePickers } from "./useTaskEdits";
import { useTaskGlass } from "./useTaskGlass";

/**
 * One task (called "tarefa" in the app), a page: what it is, then what one changes of it (its state, who does it, its
 * date, its priority), what its agent is doing, what has to be done and the steps it is done by, its files, what it is
 * linked to and what happened to it. The glass at its foot is its conversation. The bar: Concluir (Reabrir) and "…". It
 * opens with what the lists already know of it; gone or out of reach, it says so; a failed load offers to try again.
 */
export function IssueScreen({ number, focusId = null }: { number: number; focusId?: string | null }) {
  return (
    <SheetHostProvider>
      <IssueView number={number} focusId={focusId} />
    </SheetHostProvider>
  );
}

function IssueView({ number, focusId }: { number: number; focusId: string | null }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const issue = useIssue(orgId, number);
  const qc = useQueryClient();
  // Out of reach since it opened (someone changed who sees it): what's on screen goes.
  const gone = isGone(issue.error);
  const known = useKnown(orgId, number);
  const i = gone ? undefined : (issue.data ?? known);
  // Pulling down brings the activity too (comments, events), not only the task.
  const pull = usePullRefresh(() =>
    Promise.all([issue.refetch(), i ? qc.refetchQueries({ queryKey: keys.issueActivity(orgId, i.id) }) : null]),
  );
  // The activity at the page's foot is drawn once the push has ended (`AfterTransition`); its read starts now, so it
  // comes no later than before.
  const api = useApi();
  const taskId = i?.id;
  useEffect(() => {
    if (!taskId) return;
    void qc.prefetchQuery({
      queryKey: keys.issueActivity(orgId, taskId),
      queryFn: () => api.issues.activity(orgId, taskId),
    });
  }, [qc, api, orgId, taskId]);
  if (i) return <IssuePage issue={i} pull={pull} focusId={focusId} />;
  return (
    <PaperScreen title={`#${number}`}>
      {gone ? (
        <EmptyState size="page" icon="issue" title={t("issues.notFound")} />
      ) : issue.isError ? (
        <LoadFailed error={issue.error} onRetry={() => void issue.refetch()} />
      ) : (
        // Loading: the rows' own shape, never a spinner.
        <SkeletonList rows={3} />
      )}
    </PaperScreen>
  );
}

/** The task as a list on the phone had it when the page opened: the page stands while its own read is on its way. */
function useKnown(orgId: string, number: number): Issue | undefined {
  const qc = useQueryClient();
  const found = useRef<{ number: number; issue: Issue | undefined } | null>(null);
  if (found.current?.number !== number)
    found.current = {
      number,
      issue: qc
        .getQueriesData<Issue[]>({ queryKey: keys.issues(orgId), predicate: (q) => q.queryKey[3] === "list" })
        .flatMap(([, list]) => list ?? [])
        .find((i) => i.number === number),
    };
  return found.current.issue;
}

function IssuePage({
  issue: i,
  pull,
  focusId,
}: {
  issue: Issue;
  pull: ReturnType<typeof usePullRefresh>;
  focusId: string | null;
}) {
  const { t } = useTranslation();
  const channels = useChannels(useOrgId());
  const channel = i.channelId ? channels.data?.find((x) => x.id === i.channelId) : undefined;
  const finish = useFinish(i);
  const pickers = useIssuePickers(i);
  const glass = useTaskGlass(i);
  const { open } = glass;
  const items = useIssueMenu(i, { pickers, onTalk: () => open() });
  const more = moreAction(t("mobile.issues.more"), items, {
    label: t("mobile.issues.more"),
    cancel: t("common.cancel"),
  });
  // A notice or a link named a message of its conversation: straight there, once.
  const focused = useRef(false);
  useEffect(() => {
    if (!focusId || focused.current) return;
    focused.current = true;
    open(focusId);
  }, [focusId, open]);
  const { rows, more: grow } = useGrowingList(i.id, LIST_FIRST);
  return (
    <PaperScreen
      title={taskTitleText(i.title)}
      subtitle={[`#${i.number}`, channel ? `#${channel.name}` : null].filter(Boolean).join(" · ")}
      pull={pull}
      grows={{ of: i.id, more: grow }}
      action={{ label: finish.label, disabled: finish.pending, onPress: finish.run }}
      actions={more ? [more] : []}
      dock={<Dock shape={glass.shape} />}
      dockHeight={glass.shape ? DOCK.height : 0}
    >
      <TaskFacts issue={i} pickers={pickers} />
      <WaitingCard issue={i} />
      <WorkCard issue={i} />
      <IssueWorkLine issue={i} style={styles.work} />
      <TaskDescription issue={i} />
      <TaskSteps issue={i} />
      <SubTasks issue={i} />
      <TaskFiles issue={i} />
      <TaskLinks issue={i} />
      {/* What happened to it, the page's longest part: out of the slide's frames, faded in if in view. */}
      <AfterTransition fade>
        <IssueActivityFeed issue={i} rows={rows} />
      </AfterTransition>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({ work: { marginHorizontal: SCREEN_X, marginTop: SPACE[4] } });
