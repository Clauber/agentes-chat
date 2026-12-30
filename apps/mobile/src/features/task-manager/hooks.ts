import { type ManagedTask, useStopTasks, useTaskManager } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { taskTitle, todayStart } from "@agenteschat/client/lib/task-manager";
import { useIsFocused } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { confirmAction, haptics, useToast } from "@/ui";
import { askToStopRun } from "../routines/hooks";
import { useOrgId } from "../shared/hooks";
import { agentTasksOf, doneTodayOf, type Place } from "./logic";

/**
 * A stopped task stays "Parando…" on screen this long after the server took the stop, so it doesn't flash back to
 * its old state before the list asks again; one still listed after it shows what it really is.
 */
const STOPPING_HOLD_MS = 8_000;

/** Nothing being stopped from here. */
const NO_STOPS: ReadonlySet<string> = new Set();

/**
 * The task manager with what ended today (ADR 0128), asked again while this screen is on top: every screen that
 * shows it (the list, a task, an agent's tasks, Agentes' row, a DM's header) reads the same entry, so moving between
 * them is instant. `doneToday` (the list's "done today") asks the count too, in an entry the others start from.
 */
export function useTasksToday(options: { enabled?: boolean; pollMs?: number; doneToday?: boolean } = {}) {
  const orgId = useOrgId();
  const focused = useIsFocused();
  return useTaskManager(orgId, {
    since: todayStart(),
    enabled: (options.enabled ?? true) && focused,
    doneToday: options.doneToday ?? false,
    ...(options.pollMs ? { pollMs: options.pollMs } : {}),
  });
}

/**
 * One agent's tasks now (null while it has none; `agentId` null asks nothing) and what it finished today. `here` tags
 * the ones asked in that conversation; `stopping` the ones this screen asked to stop.
 */
export function useAgentTasks(
  agentId: string | null,
  options: { here?: Place | null; stopping?: ReadonlySet<string>; pollMs?: number } = {},
) {
  const query = useTasksToday({ enabled: agentId !== null, ...(options.pollMs ? { pollMs: options.pollMs } : {}) });
  const list = query.data?.tasks;
  const ended = query.data?.ended;
  const channelId = options.here?.channelId ?? null;
  const threadId = options.here?.threadId ?? null;
  const stopping = options.stopping ?? NO_STOPS;
  const view = useMemo(() => {
    if (!agentId || !list) return null;
    return agentTasksOf(list, agentId, channelId ? { channelId, threadId } : null, stopping);
  }, [agentId, list, channelId, threadId, stopping]);
  const doneToday = useMemo(() => (agentId && ended ? doneTodayOf(ended, agentId) : 0), [agentId, ended]);
  return { view, doneToday, query };
}

/**
 * "Parar": stops an agent's tasks and keeps them "Parando…" until they leave the list. One stops at once: Continue
 * picks it up. Several, or one that asked other agents (`helpers`, which stop with it), are asked first: Continue
 * brings back one at a time. `stopTask`, for one of the list's own: a routine's run is asked about too, for nothing
 * brings it back.
 */
export function useStopper() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const { mutateAsync } = useStopTasks(orgId);
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const release = useCallback((runIds: readonly string[]) => {
    setStopping((was) => {
      const next = new Set(was);
      for (const id of runIds) next.delete(id);
      return next;
    });
  }, []);
  const end = useCallback(
    (runIds: readonly string[], chain: boolean) => {
      haptics.firm();
      setStopping((was) => new Set([...was, ...runIds]));
      void mutateAsync({ runIds: [...runIds], ...(chain ? { chain: true } : {}) }).then(
        (result) => {
          if (result.failed > 0) toast({ title: t("taskManager.failed"), icon: "x" });
          setTimeout(() => release(runIds), STOPPING_HOLD_MS);
        },
        () => {
          toast({ title: t("taskManager.failed"), icon: "x" });
          release(runIds);
        },
      );
    },
    [mutateAsync, release, toast, t],
  );
  const stop = useCallback(
    (runIds: readonly string[], name: string, helpers = 0) => {
      if (runIds.length === 0) return;
      const one = runIds.length === 1;
      const go = () => end(runIds, one || helpers > 0);
      if (one && helpers === 0) return go();
      const count = runIds.length + helpers;
      confirmAction({
        title:
          helpers > 0
            ? t("taskManager.confirm.chainTitle", { name, count: helpers })
            : t("taskManager.confirm.title", { name, count }),
        text: helpers > 0 ? t("taskManager.confirm.chainBody") : t("taskManager.confirm.body", agentGrammar(name)),
        action: t("taskManager.confirm.stop", { count }),
        onConfirm: go,
      });
    },
    [end, t],
  );
  const stopTask = useCallback(
    (task: ManagedTask | { runId: string; background: boolean; helpers?: number | undefined }, name: string) => {
      if (!task.background) return stop([task.runId], name, task.helpers);
      const known = "agentId" in task ? task : null;
      askToStopRun(
        t,
        {
          title: known && (known.routine?.name ?? taskTitle(t, known)),
          agent: name,
          helpers: task.helpers,
          atLimit: known?.held === "plan" || known?.held === "budget",
        },
        () => end([task.runId], true),
      );
    },
    [stop, end, t],
  );
  return { stopping, stop, stopTask };
}
