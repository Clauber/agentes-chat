import type { Agent, Memory } from "@agenteschat/client";
import { memoryTabOf } from "@agenteschat/client/lib/memories";
import { matchesWords } from "@agenteschat/ui/search";
import { latestFirst } from "../chats/logic";

/** The choice "every agent" and one per agent that knows something, the one who knows most first. */
export function agentFilters(memories: Memory[], agents: Pick<Agent, "id" | "name">[], all: string) {
  const count = new Map<string, number>();
  for (const m of memories) count.set(m.agentId, (count.get(m.agentId) ?? 0) + 1);
  const each = agents
    .filter((a) => count.has(a.id))
    .map((a) => ({ key: a.id, label: a.name, count: count.get(a.id) ?? 0 }))
    .sort((a, b) => b.count - a.count);
  return [{ key: "all", label: all }, ...each];
}

export const inAgent = (memories: Memory[], agent: string) =>
  agent === "all" ? memories : memories.filter((m) => m.agentId === agent);

/**
 * What a memory is about: a rule somebody gave, how one likes things done, what is so, how something is done. What was
 * archived stands on its own, whatever it is about.
 */
export interface MemoryGroup {
  key: "rules" | "ways" | "facts" | "howTo" | "archived";
  items: Memory[];
}

const TAB = { known: "facts", lessons: "ways", archived: "archived" } as const;

const groupOf = (m: Memory): MemoryGroup["key"] => {
  const tab = memoryTabOf(m);
  return tab !== "archived" && (m.howTo || m.playbook) ? "howTo" : tab ? TAB[tab] : "rules";
};

/**
 * Whether I may change one: a rule's own answer (`removable`: whoever gave it takes it back too), else `editable`, who
 * may change what its agent knows. Only an agent's own list says it of its rules.
 */
export const mayChange = (m: Pick<Memory, "removable">, editable: boolean) => m.removable ?? editable;

/** The memories by what they are about, the newest first in each; a group with none isn't there. */
export function memoryGroups(memories: readonly Memory[]): MemoryGroup[] {
  const groups: MemoryGroup[] = (["rules", "ways", "facts", "howTo", "archived"] as const).map((key) => ({
    key,
    items: [],
  }));
  const by = new Map(groups.map((g) => [g.key, g.items]));
  for (const m of [...memories].sort((a, b) => latestFirst(a.updatedAt, b.updatedAt))) by.get(groupOf(m))?.push(m);
  return groups.filter((g) => g.items.length > 0);
}

/**
 * What changes how a memory is read: another one says otherwise, or who else sees it. The right hand's (`hand`) are for
 * who asked them or for a channel's people (ADR 0137), so one of theirs names its channel.
 */
export const memoryNote = (m: Memory, hand?: string): "disputed" | "onlyYou" | { channel: string } | null =>
  m.disputed
    ? "disputed"
    : m.onlyYou
      ? "onlyYou"
      : m.agentId === hand && m.origin?.channel
        ? { channel: m.origin.channel }
        : null;

/** The memories whose words, or the name of the agent that keeps them, hold every word looked for. */
export const searchMemories = (memories: Memory[], q: string, nameOf: (agentId: string) => string) =>
  memories.filter((m) => matchesWords(`${m.summary ?? ""} ${m.text} ${nameOf(m.agentId)}`, q));
