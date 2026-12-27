import { type Agent, type AgentSkill, ApiError, type ArtifactFilters, type Routine } from "@agenteschat/client";
import { hidesAgentPage } from "@agenteschat/client/lib/agent-facts";
import { editsAgent, managesAgent, seesDetails } from "@agenteschat/client/lib/audience";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { type DriveType, driveFilters } from "../drive/logic";
import { isDoneOnce, isPaused, zoneOf } from "../routines/logic";
import { editableFields } from "./edit";

export const AGENT_SECTION_VIEWS = [
  "access",
  "memory",
  "did",
  "instructions",
  "routines",
  "skills",
  "files",
  "channels",
] as const;

export type AgentSectionView = (typeof AGENT_SECTION_VIEWS)[number];

export const isAgentSectionView = (v: string | undefined): v is AgentSectionView =>
  typeof v === "string" && (AGENT_SECTION_VIEWS as readonly string[]).includes(v);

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
  if (error instanceof ApiError) return error.status === 403;
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 403;
}

export type AgentEmailMode = "manage" | "copy" | "hidden";

/**
 * Email visibility for both Profile and Edit: hidden when unconfigured, manageable by editors even when paused or
 * off, copy-only for other viewers when active ("on"), and hidden otherwise.
 */
export function agentEmailMode(agent: Pick<Agent, "email" | "canEdit"> | undefined): AgentEmailMode {
  if (!agent?.email) return "hidden";
  if (editsAgent(agent)) return "manage";
  return agent.email.state === "on" ? "copy" : "hidden";
}

export interface AgentRoutinesSplit {
  active: Routine[];
  paused: Routine[];
  done: Routine[];
  total: number;
  nextRun: { at: string; zone: string } | null;
}

/** Filters routines strictly to `agentId`, splits active/paused/done, and finds the earliest upcoming run. */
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

export interface AgentSkillsSplit {
  enabled: AgentSkill[];
  available: AgentSkill[];
  enabledCount: number;
  totalCount: number;
}

/** Splits an agent's skills into enabled (most-used this week first, then name) and available (by name). */
export function agentSkillsSplit(skills: readonly AgentSkill[] | undefined): AgentSkillsSplit {
  const list = skills ?? [];
  const enabled = list
    .filter((s) => s.enabled)
    .sort((a, b) => (b.agentWeekUses ?? 0) - (a.agentWeekUses ?? 0) || a.name.localeCompare(b.name));
  const available = list.filter((s) => !s.enabled).sort((a, b) => a.name.localeCompare(b.name));
  return { enabled, available, enabledCount: enabled.length, totalCount: list.length };
}

/** Artifact filters scoped strictly to files created or changed by `agentId`. */
export function agentFilesFilters(agentId: string, q: string, type: DriveType): ArtifactFilters {
  return { author: { type: "agent", id: agentId }, changed: true, ...driveFilters(q, type) };
}

export function canEditInstructions(agent: Agent | undefined, viewer: { owner: boolean }): boolean {
  if (!agent) return false;
  return editableFields({
    admin: managesAgent(agent),
    editor: editsAgent(agent),
    owner: viewer.owner,
    rightHand: isRightHand(agent),
  }).has("instructions");
}

export function applyChannelChanges(
  current: readonly { id: string; autoReply: boolean }[],
  changes: ReadonlyMap<string, boolean>,
): { channelId: string; autoReply?: boolean }[] {
  const kept = current
    .filter((c) => changes.get(c.id) !== false)
    .map((c) => ({ channelId: c.id, autoReply: c.autoReply }));
  const have = new Set(kept.map((c) => c.channelId));
  const added: { channelId: string }[] = [];
  for (const [channelId, on] of changes) {
    if (on && !have.has(channelId)) added.push({ channelId });
  }
  return [...kept, ...added];
}
