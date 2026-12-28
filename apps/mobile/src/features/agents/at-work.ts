import type { EndedTask, ManagedTask, TaskManagerView } from "@agenteschat/client";
import type { Activity } from "@agenteschat/client/lib/activity";
import { taskProgram, taskSince } from "@agenteschat/client/lib/task-manager";
import type { WorkItem } from "@agenteschat/client/lib/working";
import { latestFirst } from "../chats/logic";
import { taskSection } from "../task-manager/logic";
import { isAtWork, type TeamState } from "./team-list";

/**
 * The strip of who is at work on top of Agentes, as plain values: which agents hold a card and in which order, how
 * each card's agent stands, what its little window shows and its steps in pixels.
 */

/** At most this many cards. Past them, the task manager at the strip's end has them all. */
export const STRIP_MOST = 8;

/** Who is at work, in the strip's order: missions, then the newest runs, then what I don't read, routines last. */
export function atWorkIds(states: ReadonlyMap<string, TeamState>, work: readonly WorkItem[]): string[] {
  const place = new Map<string, number>();
  for (const w of work) if (!place.has(w.agentId)) place.set(w.agentId, place.size);
  const at = [...states].flatMap(([id, state]) =>
    state.kind === "works"
      ? [{ id, turn: state.work ? 0 : 1, since: state.since }]
      : state.kind === "routine"
        ? [{ id, turn: 2, since: state.since }]
        : [],
  );
  return at
    .sort(
      (a, b) =>
        a.turn - b.turn ||
        (a.turn === 0 ? (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0) : latestFirst(a.since, b.since)),
    )
    .map((x) => x.id);
}

/**
 * The strip's cards, from who is at work and the cards already drawn (null: nothing drawn yet, or nobody is looking).
 * Agents start and end by themselves, many times a minute: a card that came, went or moved would take the place under
 * a finger, and a strip that came or went would move the whole list. So while it is looked at a card stays, whoever
 * starts comes in at the end, and with no strip none appears.
 */
export function stripAgents(working: readonly string[], drawn: readonly string[] | null): readonly string[] {
  if (drawn === null) return working.slice(0, STRIP_MOST);
  if (drawn.length === 0) return drawn;
  const news = working.filter((id) => !drawn.includes(id)).slice(0, Math.max(0, STRIP_MOST - drawn.length));
  return news.length > 0 ? [...drawn, ...news] : drawn;
}

/** What a card showed last, for when its run ends under one's eyes: its task, what it said and the page it was on. */
export interface CardSeen {
  task: ManagedTask;
  what: string;
  page: string | null;
}

/** How a card's agent stands. */
export type CardStand =
  /** At work, since then. */
  | { kind: "on"; since: string }
  /** It waits on me. */
  | { kind: "asks" }
  /** What it was on waits for someone or something else. */
  | { kind: "held"; task: ManagedTask }
  /** What it was on ended, and how. */
  | { kind: "ended"; end: EndedTask }
  /** No longer at work, and nothing says how that went. */
  | { kind: "off" };

export interface CardNow {
  stand: CardStand;
  /** What it is on in the task manager, or was when it stopped; null before the manager knows of it. */
  task: ManagedTask | null;
  /** How many things it has at work. */
  tasks: number;
}

/** The task of a run or of a mission, among an agent's own. */
function taskOf(work: WorkItem, own: readonly ManagedTask[]): ManagedTask | undefined {
  if (work.kind !== "mission") return own.find((t) => work.key === `r:${t.runId}`);
  return own.find((t) => t.channelId === work.channelId && t.threadId === work.threadId);
}

/**
 * How a card's agent stands now (`state`, heard at once), with its task in the manager (`view`, asked every few
 * seconds). One that stopped is still at work while the manager says so, for the moment until the next read tells how
 * it ended: the card says it once, never "available" and then "done".
 */
export function cardNow(
  agentId: string,
  state: TeamState | undefined,
  view: Pick<TaskManagerView, "tasks" | "ended"> | undefined,
  seen: CardSeen | null,
): CardNow {
  const own = (view?.tasks ?? []).filter((t) => t.agentId === agentId);
  const working = own.filter((t) => taskSection(t) === "working").sort((a, b) => taskSince(b) - taskSince(a));
  if (state && isAtWork(state) && (state.kind === "works" || state.kind === "routine")) {
    const task =
      (state.kind === "works" && state.work ? taskOf(state.work, own) : undefined) ??
      working.find((t) => t.background === (state.kind === "routine")) ??
      working[0] ??
      null;
    return { stand: { kind: "on", since: state.since }, task, tasks: working.length };
  }
  const last = seen?.task ?? null;
  if (state?.kind === "asks") return { stand: { kind: "asks" }, task: last, tasks: working.length };
  const still = last ? own.find((t) => t.runId === last.runId) : undefined;
  if (still)
    return taskSection(still) === "working"
      ? { stand: { kind: "on", since: still.startedAt ?? still.createdAt }, task: still, tasks: working.length }
      : { stand: { kind: "held", task: still }, task: still, tasks: 0 };
  const end = last ? view?.ended.find((e) => e.runId === last.runId) : undefined;
  return { stand: end ? { kind: "ended", end } : { kind: "off" }, task: last, tasks: 0 };
}

/** What a card's little window shows of what the agent has open. */
export type WindowShown =
  /** A page in its browser, by its address (null before it has one). */
  | { kind: "page"; address: string | null }
  /** Its computer's screen. */
  | { kind: "screen" }
  /** Its terminal, at the command it runs. */
  | { kind: "terminal"; command: string | null }
  /** An app or one of our own tools, on its desk; nothing yet (`activity` null): it thinks. */
  | { kind: "desk"; activity: Activity | null; detail: string | null };

/** The window of a task: its last tool stays there while the agent thinks about the next one. */
export function windowOf(task: Pick<ManagedTask, "brain" | "now" | "status"> | null, page: string | null): WindowShown {
  const program = task ? taskProgram(task) : null;
  const on = program?.kind === "brain" ? program.inner : program;
  switch (on?.kind) {
    case "browser":
      return { kind: "page", address: on.detail ?? page };
    case "screen":
      return { kind: "screen" };
    case "terminal":
      return { kind: "terminal", command: on.detail };
    case "app":
    case "agentes":
      return { kind: "desk", activity: on.activity, detail: on.detail };
    default:
      return { kind: "desk", activity: null, detail: null };
  }
}

/** A card's row of pixels: the steps done, the one it is on (`now`), and the ones left where a plan says how many. */
export interface StepsShown {
  done: number;
  now: boolean;
  rest: number;
}

/** The squares that fit a card. */
export const STEPS_MOST = 17;

/**
 * Its steps in pixels. A plan of more steps than fit is drawn to scale: some of it done never reads as none, nor all
 * but the last as all. With no plan nobody knows how much is left, so each tool it used is a square and nothing is
 * promised after the one it is on. `going` false: nothing beats, and what was left stays left unless it is done.
 */
export function stepsOf({
  plan,
  calls,
  going,
  finished = false,
}: {
  plan: { done: number; total: number } | null;
  /** The tools it used so far. */
  calls: number;
  going: boolean;
  finished?: boolean;
}): StepsShown {
  if (plan && plan.total > 0) {
    const all = Math.min(plan.total, STEPS_MOST);
    if (finished || plan.done >= plan.total) return { done: all, now: false, rest: 0 };
    const part = plan.total > STEPS_MOST ? Math.round((plan.done / plan.total) * all) : plan.done;
    const done = Math.min(all - 1, Math.max(plan.done > 0 ? 1 : 0, part));
    return going ? { done, now: true, rest: all - done - 1 } : { done, now: false, rest: all - done };
  }
  const done = Math.min(calls, STEPS_MOST - 1);
  return { done: finished ? Math.max(1, done) : done, now: going, rest: 0 };
}
