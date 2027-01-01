import type { Memory } from "../api/types";
import { FIELD_LIMITS } from "./field-limits";

/** The lists of an agent's memory page: what it knows, what it learned to do, and what was archived. */
export type MemoryTab = "known" | "lessons" | "archived";

export function inMemoryTab(m: Memory, tab: MemoryTab) {
  if (tab === "archived") return m.archived;
  if (m.archived) return false;
  return tab === "lessons"
    ? m.kind === "lesson" || m.kind === "preference"
    : m.kind === "fact" || m.kind === "decision";
}

/** The tab that lists a memory; none for a rule in force (rules have their own card on the agent's page). */
export const memoryTabOf = (m: Memory): MemoryTab | null =>
  (["archived", "lessons", "known"] as const).find((tab) => inMemoryTab(m, tab)) ?? null;

export function filterMemories(list: Memory[], tab: MemoryTab, query: string) {
  const q = query.trim().toLowerCase();
  return list.filter((m) => inMemoryTab(m, tab) && (!q || `${m.text} ${m.source}`.toLowerCase().includes(q)));
}

/**
 * What the viewer told their own right hand to always do (ADR 0137), in their DM or on its page, newest first: rules
 * nobody else sees, which hold only where it answers them.
 */
export const ownInstructions = (list: Memory[]) =>
  list
    .filter(isOwnInstruction)
    .sort((a, b) => (b.origin?.at ?? b.updatedAt).localeCompare(a.origin?.at ?? a.updatedAt));

/** One of the viewer's own instructions in force; an agent's other rules hold for more than one person. */
export const isOwnInstruction = (m: Memory) => m.kind === "rule" && Boolean(m.onlyYou) && !m.archived;

/** How long one more of them (or `editing`, changed) may be: a memory's own limit, while they all fit together. */
export const ownInstructionRoom = (list: Memory[], editing?: string) =>
  Math.max(
    0,
    Math.min(
      FIELD_LIMITS.memory,
      FIELD_LIMITS.instructions - list.reduce((sum, m) => sum + (m.id === editing ? 0 : m.text.length), 0),
    ),
  );
