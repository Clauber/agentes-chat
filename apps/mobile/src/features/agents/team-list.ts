import type { Agent, AgentGroup, AgentWork, AgentWorkState, DirectMessage, WorkingRun } from "@agenteschat/client";
import { agentSections } from "@agenteschat/client/lib/agent-groups";
import { isOutOfOffice } from "@agenteschat/client/lib/presence";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { splitPinned } from "@agenteschat/client/lib/sidebar-view";
import { type WorkItem, workByAgent } from "@agenteschat/client/lib/working";
import { latestFirst } from "../chats/logic";
import type { WaitingItem, WaitingKind } from "../chats/waiting";
import { type AppHref, chatHref } from "../links/logic";
import type { PresenceOf } from "../status/hooks";

/**
 * Agentes as plain values: how each agent stands for me, which of them a filter keeps, the order and the departments
 * they come in, and what a press on one opens. The screen reads, these decide.
 */

/** How an agent stands for me: one state at a time, the one that matters most to me first. */
export type TeamState =
  /** It waits on me: for what, the thing in words, how many more of its wait, and the item itself where it has one. */
  | {
      kind: "asks";
      wait: WaitingKind | null;
      title: string;
      more: number;
      since: string | null;
      item: WaitingItem | null;
    }
  /** At work, on what (`work`, null where I don't read the conversation it is in). */
  | { kind: "works"; work: WorkItem | null; since: string }
  /** Out on a routine: it works in the background, in no conversation. */
  | ({ kind: "routine" } & RoutineNow)
  /** It waits for its computer (offline, by name) or for its computer's internet. */
  | { kind: "away"; computer: string | null; internet: "offline" | "reconnecting" | null }
  /** No AI, out of office, its work waits on somebody else, a return it set, or nothing on. */
  | { kind: "noAi" | "out" | "waits" | "later" | "free" };

/** A routine an agent is out on: since when, and what it is on (null: nothing says). */
export interface RoutineNow {
  since: string;
  what: string | null;
}

/** What the screen reads once for the whole team. */
export interface TeamReads {
  /** What waits on me, in the order it is said everywhere. */
  waiting: readonly WaitingItem[];
  /** Who works now where I read it, missions first, then the newest runs. */
  work: readonly WorkItem[];
  /** The agents out on a routine (`routinesNow`). */
  routines: ReadonlyMap<string, RoutineNow>;
  /** Each agent's presence and its work for me, also where I don't read. */
  presence: Pick<PresenceOf, "agent">;
  /** Agents whose computer is offline while something of theirs waits for it. */
  offline: ReadonlyMap<string, { name: string }>;
  /** Agents whose computer has no internet. */
  cutOff: ReadonlyMap<string, "offline" | "reconnecting">;
  /** Whether an agent has no AI to think with, where that is worth saying. */
  noAi: (agentId: string) => boolean;
}

/** Its work waits on someone or something: the run it has on isn't work, whatever the list of runs says. */
const STOPPED: ReadonlySet<AgentWorkState> = new Set(["approval", "answer", "computer", "outage", "queued"]);

/**
 * The agents out on a routine now. One of several is out since the longest of them, on what the newest is, as its card
 * says. A run still in line hasn't left yet.
 */
export function routinesNow(
  runs:
    | readonly Pick<WorkingRun, "agentId" | "background" | "status" | "startedAt" | "createdAt" | "label">[]
    | undefined,
): ReadonlyMap<string, RoutineNow> {
  const out = new Map<string, RoutineNow>();
  const left = (runs ?? [])
    .filter((r) => r.background && r.status === "running")
    .map((r) => ({ id: r.agentId, since: r.startedAt ?? r.createdAt, what: r.label?.trim() || null }))
    .sort((a, b) => latestFirst(a.since, b.since));
  for (const { id, since, what } of left) out.set(id, { since, what: out.get(id)?.what ?? what });
  return out;
}

/** Every agent's state, by id. */
export function teamStates(agents: readonly Pick<Agent, "id">[], reads: TeamReads): ReadonlyMap<string, TeamState> {
  const asked = new Map<string, WaitingItem[]>();
  for (const item of reads.waiting)
    if (item.agentId) asked.set(item.agentId, [...(asked.get(item.agentId) ?? []), item]);
  const works = new Map(workByAgent([...reads.work]).map((w) => [w.agentId, w]));
  const stateOf = (id: string): TeamState => {
    const shown = reads.presence.agent(id);
    const job = shown?.work ?? null;
    const [first, ...others] = asked.get(id) ?? [];
    if (first)
      return {
        kind: "asks",
        wait: first.kind,
        title: first.title,
        more: others.length,
        since: first.createdAt,
        item: first,
      };
    if (job?.state === "you") return { kind: "asks", wait: null, title: "", more: 0, since: job.since, item: null };
    const computer = reads.offline.get(id);
    if (computer) return { kind: "away", computer: computer.name, internet: null };
    const work = works.get(id);
    // A mission goes on while one of its runs waits.
    if (work && (work.kind === "mission" || !job || !STOPPED.has(job.state)))
      return { kind: "works", work, since: work.since };
    if (job?.state === "working" && !job.routine) return { kind: "works", work: null, since: job.since };
    const routine = reads.routines.get(id) ?? (job?.state === "working" ? { since: job.since, what: null } : undefined);
    if (routine) return { kind: "routine", ...routine };
    const internet = reads.cutOff.get(id);
    if (internet) return { kind: "away", computer: null, internet };
    if (reads.noAi(id)) return { kind: "noAi" };
    if (isOutOfOffice(shown?.status?.status)) return { kind: "out" };
    if (job && STOPPED.has(job.state)) return { kind: "waits" };
    if (job?.state === "later") return { kind: "later" };
    return { kind: "free" };
  };
  return new Map(agents.map((a) => [a.id, stateOf(a.id)]));
}

/** At work: on something of mine or of the team's, or out on a routine. */
export const isAtWork = (state: TeamState | undefined): boolean => state?.kind === "works" || state?.kind === "routine";

/** Can take something new now. One with no AI, out of office or waiting on something can't. */
export const isFree = (state: TeamState | undefined): boolean => state?.kind === "free" || state?.kind === "later";

/** Which agents the list keeps. The archived ones are a list of their own. */
export type TeamFilter = "all" | "working" | "free" | "archived";

/** By department, by the latest conversation, or by name. */
export const TEAM_ORDERS = ["sector", "recent", "name"] as const;
export type TeamOrder = (typeof TEAM_ORDERS)[number];

/** The order this phone kept (`STORED.agentsOrder`), or none. */
export const keptOrder = (kept: string | null): TeamOrder | null => TEAM_ORDERS.find((o) => o === kept) ?? null;

/** The order in effect: the one chosen on this phone, else by department where the team has some. */
export function orderOf(chosen: TeamOrder | null, sectors: boolean): TeamOrder {
  if (chosen && (chosen !== "sector" || sectors)) return chosen;
  return sectors ? "sector" : "recent";
}

/** When I last talked with each agent: its direct conversation's last message. */
export function lastTalks(
  dms: readonly Pick<DirectMessage, "with" | "lastMessage">[] | undefined,
): ReadonlyMap<string, NonNullable<DirectMessage["lastMessage"]>> {
  const out = new Map<string, NonNullable<DirectMessage["lastMessage"]>>();
  for (const d of dms ?? []) {
    if (d.with.type !== "agent" || !d.lastMessage) continue;
    const before = out.get(d.with.id);
    if (!before || d.lastMessage.createdAt > before.createdAt) out.set(d.with.id, d.lastMessage);
  }
  return out;
}

/** A stretch of the list: a department's agents under its name, or the ones that need no heading (`group` null). */
export interface TeamSection {
  group: AgentGroup | null;
  agents: Agent[];
}

/**
 * The list, each agent once. First, with no heading: who waits on me, in the order it was asked, then the right hand
 * (ADR 0137: never sorted, pinned or put away), then the agents in no department. Then each department, by the
 * workspace's order. Inside each, the person's favorites lead. A filter keeps this order and drops the headings.
 */
export function teamSections({
  agents,
  states,
  waiting,
  filter,
  order,
  groups,
  pinned,
  talked,
}: {
  agents: readonly Agent[];
  states: ReadonlyMap<string, TeamState>;
  waiting: readonly Pick<WaitingItem, "agentId">[];
  filter: Exclude<TeamFilter, "archived">;
  order: TeamOrder;
  groups: readonly AgentGroup[];
  pinned: readonly string[];
  talked: ReadonlyMap<string, { createdAt: string }>;
}): TeamSection[] {
  const idOf = (a: Agent) => a.id;
  const favoritesFirst = (list: Agent[]) => {
    const { top, rest } = splitPinned(list, pinned, idOf);
    return [...top, ...rest];
  };
  const byName = (a: Agent, b: Agent) => a.name.localeCompare(b.name);
  const byTalk = (a: Agent, b: Agent) => {
    const at = talked.get(a.id)?.createdAt;
    const other = talked.get(b.id)?.createdAt;
    if (at && other) return latestFirst(at, other);
    return at ? -1 : other ? 1 : byName(a, b);
  };
  const asks = (a: Agent) => states.get(a.id)?.kind === "asks";
  const askedBefore = new Map<string, number>();
  for (const [i, { agentId }] of waiting.entries())
    if (agentId && !askedBefore.has(agentId)) askedBefore.set(agentId, i);
  const sinceOf = (a: Agent) => {
    const state = states.get(a.id);
    return (state?.kind === "asks" && state.since) || "";
  };
  const asking = agents
    .filter(asks)
    .sort(
      (a, b) =>
        (askedBefore.get(a.id) ?? waiting.length) - (askedBefore.get(b.id) ?? waiting.length) ||
        latestFirst(sinceOf(b), sinceOf(a)),
    );
  const rightHand = agents.filter((a) => isRightHand(a) && !asks(a));
  const others = agents.filter((a) => !isRightHand(a) && !asks(a)).sort(order === "name" ? byName : byTalk);
  const { ungrouped, groups: sectors } =
    order === "sector" ? agentSections(others, groups, idOf) : { ungrouped: others, groups: [] };
  const sections: TeamSection[] = [
    { group: null, agents: [...asking, ...rightHand, ...favoritesFirst(ungrouped)] },
    ...sectors.map(({ group, items }) => ({ group, agents: favoritesFirst(items) })),
  ];
  const kept = filter === "working" ? isAtWork : filter === "free" ? isFree : null;
  if (kept)
    return [{ group: null, agents: sections.flatMap((s) => s.agents).filter((a) => kept(states.get(a.id))) }].filter(
      (s) => s.agents.length > 0,
    );
  return sections.filter((s) => s.agents.length > 0);
}

/**
 * The sections with their first `most` rows, for a list that grows as it is read. A closed department keeps its
 * heading and counts no row. `whole`: nothing was left out.
 */
export function firstRows(
  sections: readonly TeamSection[],
  most: number,
  closed: (groupId: string) => boolean,
): { sections: TeamSection[]; whole: boolean } {
  const out: TeamSection[] = [];
  let left = most;
  for (const s of sections) {
    if (s.group && closed(s.group.id)) {
      out.push(s);
      continue;
    }
    if (left <= 0) return { sections: out, whole: false };
    out.push(s.agents.length > left ? { ...s, agents: s.agents.slice(0, left) } : s);
    if (s.agents.length > left) return { sections: out, whole: false };
    left -= s.agents.length;
  }
  return { sections: out, whole: true };
}

/** What a press on an agent's row opens: where it waits on me, its AI to connect, our conversation, or its page. */
export type RowOpens = { kind: "at"; href: AppHref } | { kind: "connect" } | { kind: "talk" } | { kind: "page" };

/**
 * A row that says something waits must lead to that thing: asked in another conversation, the press opens it there. In
 * our own conversation what it asks stands at its end, so the press opens that, as for everybody else.
 */
export function rowOpens(
  state: TeamState | undefined,
  {
    work,
    dm,
    talks,
    connects,
  }: {
    /** Its work for me, for a wait no item stands for. */
    work: Pick<AgentWork, "channelId" | "threadId" | "messageId" | "private"> | null;
    /** Our direct conversation, null before the first one. */
    dm: string | null;
    /** Its conversation opens for me to write. */
    talks: boolean;
    /** I may connect an AI for it. */
    connects: boolean;
  },
): RowOpens {
  if (state?.kind === "asks") {
    const { item } = state;
    if (item) {
      if (item.href && (!item.channelId || item.channelId !== dm)) return { kind: "at", href: item.href };
    } else if (work?.channelId && !work.private && work.channelId !== dm)
      return { kind: "at", href: chatHref(work.channelId, work.threadId, work.messageId) };
  }
  if (state?.kind === "noAi" && connects) return { kind: "connect" };
  return { kind: talks ? "talk" : "page" };
}
