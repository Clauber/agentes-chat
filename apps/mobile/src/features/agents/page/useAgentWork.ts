import { useIsFocused } from "expo-router";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useAppActive } from "@/lib/useAppActive";
import { useSettled } from "../../shared/hooks";
import { useTasksToday } from "../../task-manager/hooks";
import { isAtWork } from "../team-list";
import { useTeamReads } from "../useTeamReads";
import { QUIET_POLL_MS, useWorkCards, WORKING_POLL_MS } from "../useWorkCards";
import type { WorkCardFacts } from "../work-card";
import { jobState } from "./job";

const NOBODY: readonly string[] = [];

/**
 * What an agent is at work on, told on its page as on its card in Agentes (`AtWorkStrip`); null with nothing on. Work
 * that ends while somebody looks stays and says how it went; the page tells it anew when it comes in front again.
 * `key`: which of what the agent has on this is.
 */
export function useAgentWork(agentId: string): { work: WorkCardFacts | null; key: string | null } {
  const { reads } = useTeamReads();
  const state = useMemo(() => jobState(agentId, reads), [agentId, reads]);
  const focused = useIsFocused();
  const active = useAppActive();
  const settled = useSettled(focused && active);
  const drawn = useRef(false);
  const on = isAtWork(state);
  const shown = on || (settled && drawn.current);
  useLayoutEffect(() => {
    drawn.current = shown;
  });
  const tasks = useTasksToday({ enabled: shown, pollMs: on ? WORKING_POLL_MS : QUIET_POLL_MS });
  const states = useMemo(() => new Map([[agentId, state]]), [agentId, state]);
  const facts = useWorkCards(shown ? [agentId] : NOBODY, states, tasks.data)[0]?.facts;
  return {
    // One that ended before anything knew what it was has nothing to say.
    work: facts && (facts.on || facts.since !== null) ? facts : null,
    key: state.kind === "works" ? (state.work?.key ?? null) : null,
  };
}
