import { agentCardLine, helpersOf, hiddenCount } from "@agenteschat/client/lib/task-manager";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { EmptyState, GroupedList, GroupedRow, RoomyPage, SCREEN_X, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { LIST_FIRST } from "../chats/logic";
import { AgentFace, OpensAgent } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useGrowingList, usePullRefresh } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { useAgentTasks, useStopper } from "./hooks";
import { endedOf, type Place } from "./logic";
import { TaskSections, useRowMotion } from "./rows";

/**
 * An agent's tasks (ADR 0128), pushed from its DM's header the way a thread opens, under the large title "Tarefas de
 * Iara" with its face in the bar: the task manager's sections (`TaskSections`) with no faces, since the agent is the
 * title; each task opens its own screen, where it is said whole, its computer's line opens ("Ver fila") and it is
 * stopped. At the end, a card with the way to the whole manager and, with more than one to stop, "Parar as N tarefas"
 * in red, which asks with the system's alert.
 */
export function AgentTasksScreen({ agentId, from }: { agentId: string; from: Place | null }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <AgentTasks agentId={agentId} from={from} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function AgentTasks({ agentId, from }: { agentId: string; from: Place | null }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const { stopping, stop } = useStopper();
  const { view, query } = useAgentTasks(agentId, { here: from, stopping });
  const pull = usePullRefresh(query.refetch);
  const { fade } = useRowMotion();
  const name = dir.nameOf({ type: "agent", id: agentId }) || t("channel.unknownAgent");
  const data = query.data;
  // Its own of what the list holds: its returns and what it ended or canceled today.
  const mine = useMemo(
    () => ({
      tasks: (view?.rows ?? []).map((r) => r.task),
      returns: (data?.followUps ?? []).filter((r) => r.agentId === agentId),
      ended: endedOf(data).filter((e) => e.agentId === agentId),
      canceled: (data?.canceledFollowUps ?? []).filter((r) => r.agentId === agentId),
    }),
    [view?.rows, data, agentId],
  );
  const { rows, more } = useGrowingList(agentId, LIST_FIRST);
  const hidden = hiddenCount(data?.hidden, agentId);
  const stoppable = view?.stoppable ?? [];
  const helpers = helpersOf(mine.tasks.filter((task) => stoppable.includes(task.runId)));
  return (
    <PaperScreen
      title={t("taskManager.agentTasks", { name })}
      right={
        <OpensAgent agentId={agentId}>
          <AgentFace agentId={agentId} size={28} mode={view && view.working > 0 ? "run" : "idle"} />
        </OpensAgent>
      }
      pull={pull}
      grows={{ of: agentId, more }}
    >
      {query.isLoading ? (
        <SkeletonList rows={4} />
      ) : query.isError && !data ? (
        <LoadFailed error={query.error} onRetry={() => void query.refetch()} size="page" />
      ) : (
        // Loaded, the list fades in over the skeleton; the rows it starts with don't each fade again.
        <Animated.View {...fade}>
          <LayoutAnimationConfig skipEntering>
            {view || mine.returns.length > 0 ? null : (
              <EmptyState
                size="panel"
                agent={agentLook(dir.anyAgent(agentId))}
                mood="deal"
                title={hidden > 0 ? agentCardLine(t, 0, hidden) : t("taskManager.agentPanel.none", { name })}
              />
            )}
            <TaskSections
              tasks={mine.tasks}
              returns={mine.returns}
              ended={mine.ended}
              canceled={mine.canceled}
              computers={data?.computers ?? NO_COMPUTERS}
              stopping={stopping}
              most={rows}
              faces={false}
            />
            <View style={styles.ways}>
              <GroupedList>
                <GroupedRow
                  icon="list"
                  label={t("taskManager.actions.openManager")}
                  chevron
                  onPress={() => router.push("/task-manager")}
                />
                {stoppable.length > 1 ? (
                  <GroupedRow
                    icon="stop"
                    label={t("mobile.taskManager.stopAll", { count: stoppable.length })}
                    danger
                    onPress={() => stop(stoppable, name, helpers)}
                  />
                ) : null}
              </GroupedList>
            </View>
          </LayoutAnimationConfig>
        </Animated.View>
      )}
    </PaperScreen>
  );
}

const NO_COMPUTERS: never[] = [];

const styles = StyleSheet.create({ ways: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[6] } });
