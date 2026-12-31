import { usePauseAgents } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { hiddenCount } from "@agenteschat/client/lib/task-manager";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { EmptyState, PAGE_X, RoomyPage, SkeletonList, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { LIST_FIRST } from "../chats/logic";
import { moreAction } from "../settings/parts";
import { LoadFailed, useEmptyLook } from "../shared/FirstUse";
import { useErrorToast, useGrowingList, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { useStopper, useTasksToday } from "./hooks";
import { endedOf } from "./logic";
import { AgentsPaused } from "./parts";
import { TaskSections, useRowMotion } from "./rows";

/** Nothing listed: the arrays a list without its data hands its sections. */
const NONE: never[] = [];

/**
 * The task manager (ADR 0128), pushed from Agentes under its large title "Em andamento": the tasks by how each stands
 * (`TaskSections`), what waits on you first, then what works, what comes later and what ended today, each a row as
 * Conversas' that opens its own screen, where it is said whole and where it is stopped. The tasks the viewer may not
 * see are counted in one faint line; with nothing on, the empty state says so. Admins pause every agent from the bar's "…"
 * (ADR 0340); while they are paused, who did it leads the page, with Resume for admins.
 */
export function TaskManagerScreen() {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <TaskManager />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function TaskManager() {
  const { t } = useTranslation();
  const look = useEmptyLook();
  const tasks = useTasksToday();
  const pull = usePullRefresh(tasks.refetch);
  // Tasks being stopped from their screens read "Parando…" here too.
  const { stopping } = useStopper();
  const { fade } = useRowMotion();
  const admin = can(useOrg().org, "administrator");
  const pause = usePauseAgents(useOrgId());
  const failed = useErrorToast();
  // Not `mutate`'s own callback: left before the reply, the screen would never say that the agents weren't paused.
  const setPaused = (on: boolean) => void pause.mutateAsync(on).catch(failed);
  const view = tasks.data;
  const ended = useMemo(() => endedOf(view), [view]);
  const { rows, more: grow } = useGrowingList("ended", LIST_FIRST);
  const listed = (view?.tasks.length ?? 0) + (view?.followUps?.length ?? 0);
  const hidden = hiddenCount(view?.hidden, null);
  // Undefined on an older server, which can't pause them.
  const more = moreAction(
    t("mobile.taskManager.title"),
    admin && view?.paused === null
      ? [
          {
            icon: "pause",
            sf: "pause",
            label: t("taskManager.pause.button"),
            disabled: pause.isPending,
            onPress: () => setPaused(true),
          },
        ]
      : [],
    { label: t("common.more"), cancel: t("common.cancel") },
  );
  return (
    <PaperScreen
      title={t("mobile.taskManager.title")}
      pull={pull}
      grows={{ of: "ended", more: grow }}
      {...(more ? { actions: [more] } : {})}
    >
      {tasks.isLoading ? (
        // Loading: the rows' own shape, never a spinner.
        <SkeletonList rows={4} />
      ) : tasks.isError && !view ? (
        <LoadFailed error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : (
        // Loaded, the list fades in over the skeleton; the rows it starts with don't each fade again.
        <Animated.View {...fade}>
          <LayoutAnimationConfig skipEntering>
            {view?.paused ? (
              <AgentsPaused
                paused={view.paused}
                resuming={pause.isPending}
                onResume={admin ? () => setPaused(false) : null}
              />
            ) : null}
            {listed + hidden > 0 ? null : (
              <EmptyState
                size="panel"
                agent={look}
                mood="deal"
                title={t("taskManager.empty.title")}
                subtitle={t("taskManager.empty.body")}
              />
            )}
            {hidden > 0 ? (
              <Text variant="footnote" tone="faint" style={styles.hidden}>
                {t("taskManager.hiddenLine", { count: hidden })}
              </Text>
            ) : null}
            <TaskSections
              tasks={view?.tasks ?? NONE}
              returns={view?.followUps ?? NONE}
              ended={ended}
              canceled={view?.canceledFollowUps ?? NONE}
              computers={view?.computers ?? NONE}
              stopping={stopping}
              most={rows}
              faces
            />
          </LayoutAnimationConfig>
        </Animated.View>
      )}
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  // Under the large title's words, before the sections.
  hidden: { paddingHorizontal: PAGE_X, paddingTop: SPACE[1] },
});
