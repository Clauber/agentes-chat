import type { Memory } from "../api/types";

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
