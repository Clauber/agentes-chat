import { type Agent, type AgentSkill, ApiError, type ArtifactFilters, type Routine } from "@agenteschat/client";
import { hidesAgentPage } from "@agenteschat/client/lib/agent-facts";
import { editsAgent, seesDetails } from "@agenteschat/client/lib/audience";
import { isRefused as clientIsRefused } from "@agenteschat/client/lib/errors";
import { type DriveType, driveFilters } from "../drive/logic";
import { isDoneOnce, isEventDriven, isPaused, zoneOf } from "../routines/logic";

export type AgentAccessGate =
  | { kind: "missing" }
  | { kind: "former"; name: string }
  | { kind: "hidden" }
  | { kind: "denied"; agent: Agent }
  | { kind: "allowed"; agent: Agent };

export function agentAccessGate(agent: Agent | undefined): AgentAccessGate {
  if (!agent) return { kind: "missing" };
  if (agent.former) return { kind: "former", name: agent.name };
  if (hidesAgentPage(agent)) return { kind: "hidden" };
  if (!seesDetails(agent)) return { kind: "denied", agent };
  return { kind: "allowed", agent };
}

export function isRefused(error: unknown): boolean {
  if (clientIsRefused(error)) return true;
  if (error instanceof ApiError) return error.status === 403;
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 403;
}

export type AgentEmailMode = "manage" | "copy" | "hidden";

export function agentEmailMode(agent: Pick<Agent, "email" | "canEdit"> | undefined): AgentEmailMode {
  if (!agent?.email) return "hidden";
  if (editsAgent(agent)) return "manage";
  return agent.email.state === "on" ? "copy" : "hidden";
}

export type AgentRoutineStatusFilter = "all" | "active" | "paused" | "event";

export const AGENT_ROUTINE_STATUS_FILTERS: readonly AgentRoutineStatusFilter[] = ["all", "active", "paused", "event"];

export interface AgentRoutinesSplit {
  active: Routine[];
  paused: Routine[];
  done: Routine[];
  total: number;
  nextRun: { at: string; zone: string } | null;
}

export function agentRoutinesSplit(routines: readonly Routine[] | undefined, agentId: string): AgentRoutinesSplit {
  const mine = (routines ?? []).filter((r) => r.agentId === agentId);
  const active: Routine[] = [];
  const paused: Routine[] = [];
  const done: Routine[] = [];
  let nextRun: { at: string; zone: string } | null = null;
  let earliest = Number.POSITIVE_INFINITY;

  for (const r of mine) {
    if (isDoneOnce(r)) {
      done.push(r);
      continue;
    }
    if (isPaused(r)) {
      paused.push(r);
      continue;
    }
    active.push(r);
    if (r.nextRunAt) {
      const ts = Date.parse(r.nextRunAt);
      if (Number.isFinite(ts) && ts < earliest) {
        earliest = ts;
        nextRun = { at: r.nextRunAt, zone: zoneOf(r) || "UTC" };
      }
    }
  }

  return { active, paused, done, total: mine.length, nextRun };
}

export function filterAgentRoutines(
  split: AgentRoutinesSplit,
  status: AgentRoutineStatusFilter,
  query: string,
  whenText: (r: Routine) => string,
): { live: Routine[]; paused: Routine[]; done: Routine[]; filtered: boolean } {
  const needle = query.trim().toLowerCase();
  const matches = (r: Routine) =>
    needle === "" ||
    r.name.toLowerCase().includes(needle) ||
    (r.prompt ?? "").toLowerCase().includes(needle) ||
    whenText(r).toLowerCase().includes(needle);
  const byStatus = (r: Routine) =>
    status === "all" ||
    (status === "active" && !isPaused(r) && !isDoneOnce(r)) ||
    (status === "paused" && isPaused(r)) ||
    (status === "event" && isEventDriven(r));

  return {
    live: split.active.filter((r) => byStatus(r) && matches(r)),
    paused: split.paused.filter((r) => byStatus(r) && matches(r)),
    done: split.done.filter(matches),
    filtered: status !== "all" || needle !== "",
  };
}

export interface AgentSkillsSplit {
  enabled: AgentSkill[];
  available: AgentSkill[];
  enabledCount: number;
  totalCount: number;
}

export function agentSkillsSplit(skills: readonly AgentSkill[] | undefined): AgentSkillsSplit {
  const list = skills ?? [];
  const enabled = list
    .filter((s) => s.enabled)
    .sort((a, b) => (b.agentWeekUses ?? 0) - (a.agentWeekUses ?? 0) || a.name.localeCompare(b.name));
  const available = list.filter((s) => !s.enabled).sort((a, b) => a.name.localeCompare(b.name));
  return { enabled, available, enabledCount: enabled.length, totalCount: list.length };
}

export function agentFilesFilters(agentId: string, q: string, type: DriveType): ArtifactFilters {
  return { author: { type: "agent", id: agentId }, changed: true, ...driveFilters(q, type) };
}
