import { useTaskManager } from "@agenteschat/client";
import { todayStart } from "@agenteschat/client/lib/task-manager";
import type { WorkItem } from "@agenteschat/client/lib/working";
import { useIsFocused } from "expo-router";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Platform } from "react-native";
import Animated from "react-native-reanimated";
import { LivePause } from "@/agent/live";
import { FADE_OUT, haptics, POP_IN, PressScale, useReducedMotion } from "@/ui";
import { router } from "@/ui/navigation";
import { chooseAction } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useWorkingNow } from "../shared/queries";
import { useStopper } from "../task-manager/hooks";
import { alongHref, alongRunId, alongWords, runMenuItems, workAlong } from "./logic";

/** How often it looks again at how long each piece of work has gone on (a run shows once it is long). */
const ALONG_TICK_MS = 15_000;

const ANDROID = Platform.OS === "android";

/**
 * Its clock: it ticks only while something listens and the app is in use; back in front it reads the time at once, as
 * work may have grown long meanwhile.
 */
const alongClock = (() => {
  let now = Date.now();
  let timer: ReturnType<typeof setInterval> | null = null;
  let appSub: { remove(): void } | null = null;
  const listeners = new Set<() => void>();
  const tick = () => {
    now = Date.now();
    for (const l of [...listeners]) l();
  };
  // `again`: coming back from the background, the time kept is old; on the first listener it is just read.
  const follow = (again: boolean, app: string | null | undefined = AppState.currentState) => {
    const run = listeners.size > 0 && app !== "background" && app !== "inactive";
    if (run && timer === null) {
      if (again) tick();
      else now = Date.now();
      timer = setInterval(tick, ALONG_TICK_MS);
    } else if (!run && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  return {
    now: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      appSub ??= AppState.addEventListener("change", (state) => follow(true, state));
      follow(false);
      return () => {
        listeners.delete(listener);
        follow(false);
        if (listeners.size === 0) {
          appSub?.remove();
          appSub = null;
        }
      };
    },
  };
})();

/** The face's side in the bar's field, and how much more a finger has around it. */
const FACE_IN_BAR = 28;
const FACE_REACH = 8;

/**
 * The phone's Agora (ADR 0128 addendum), at the end of the search's field in the bar at the tabs' foot
 * (`features/tabs`): the face of who is at work, in the aura that says so (ADR 0084 §26). A tap opens the work, or the
 * task manager when there are several, and a long press its steps and "Parar". What waits on you isn't work going on: the
 * list and the Inbox's dot say it. Nothing when nobody is at work. It reads its own clock, so its ticks redraw only it.
 */
export function AlongFace() {
  const { t } = useTranslation();
  const dir = useDirectory();
  const runMenu = useRunMenu();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const along = workAlong(useWorkingNow(), useSyncExternalStore(alongClock.subscribe, alongClock.now));
  if (!along) return null;
  const { lead, others } = along;
  const name = dir.anyAgent(lead.agentId)?.name ?? t("mobile.along.agent");
  const words = alongWords(t, lead, name, lead.forAgentId ? dir.anyAgent(lead.forAgentId)?.name : undefined);
  const runId = alongRunId(lead);
  return (
    <LivePause paused={!focused}>
      <Animated.View entering={reduced ? undefined : POP_IN} exiting={reduced ? undefined : FADE_OUT}>
        <PressScale
          to={0.92}
          onPress={() => router.push(alongHref(lead, others))}
          onLongPress={runId ? () => void runMenu(lead, runId, words) : undefined}
          hitSlop={FACE_REACH}
          accessibilityRole="button"
          accessibilityLabel={others > 0 ? `${words}, ${t("mobile.along.more", { count: others })}` : words}
          ripple={{ borderless: true, radius: FACE_IN_BAR / 2 + FACE_REACH / 2 }}
        >
          <AgentFace agentId={lead.agentId} size={FACE_IN_BAR} mode="run" live />
        </PressScale>
      </Animated.View>
    </LivePause>
  );
}

/**
 * A long press on it: "Ver passos" (the task's screen) and, for who may, "Parar" (asked first when other agents
 * stop with it), from the task manager's list (asked again unless it was read in the last half minute). A run that list
 * doesn't show the reader opens its place instead (`runMenuItems`).
 */
function useRunMenu() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const tasks = useTaskManager(orgId, { since: todayStart(), enabled: false, pollMs: false });
  const { stopTask } = useStopper();
  return async (lead: WorkItem, runId: string, words: string) => {
    // Android's own feedback for a long press; the selection tick on iOS.
    if (ANDROID) haptics.medium();
    else haptics.selection();
    const fresh = Date.now() - tasks.dataUpdatedAt < 30_000;
    const view = fresh ? tasks.data : (await tasks.refetch()).data;
    const task = view?.tasks.find((x) => x.runId === runId);
    const items = runMenuItems(task);
    if (items.length === 0 || !task) {
      router.push(alongHref(lead, 0));
      return;
    }
    chooseAction(
      words,
      items.map((item) =>
        item === "steps"
          ? {
              icon: "list" as const,
              label: t("taskManager.actions.steps"),
              onPress: () => router.push(`/task-manager/${runId}`),
            }
          : {
              icon: "stop" as const,
              label: t("taskManager.actions.stop"),
              destructive: true,
              onPress: () => stopTask(task, dir.anyAgent(task.agentId)?.name ?? t("mobile.along.agent")),
            },
      ),
      t("mobile.common.cancel"),
    );
  };
}
