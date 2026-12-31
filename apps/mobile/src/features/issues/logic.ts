import type { Actor, Issue, IssueColumn, IssueConversationRef, IssueStatus, IssueWork } from "@agenteschat/client";
import { activityText, toolActivity } from "@agenteschat/client/lib/activity";
import { toYmd } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import {
  BOARD,
  type CardState,
  cardStateText,
  cardWaits,
  idleDays,
  isAssignee,
  isOpen,
  STATUSES,
} from "@agenteschat/client/lib/issues";
import { codeAndBoldParts } from "@agenteschat/client/lib/markdown";
import { foldSteps, stepPhrase } from "@agenteschat/client/lib/work";
import type { TFunction } from "i18next";
import { chatHref } from "../links/logic";
import { sameActor } from "../shared/pick-options";

/**
 * Tasks ("Tarefas", internally issues) on the phone: the list by stage
 * and board column, its filters and counts, the row's state line, the column picker, and the new task's due
 * date choices. The status follows the web's rules: nobody marks an issue
 * "committed"; it moves by itself (in progress when an agent starts, in review when it links a PR),
 * "trabalhando" comes from the agent's live run, and in progress with no run alive is stalled.
 */

/**
 * A task's title as plain words, its `code` and **bold** marks left out: a list row's title is the row's own type, as
 * every list's (the card and the task's screen keep the marks).
 */
export const taskTitleText = (title: string) =>
  codeAndBoldParts(title)
    .map((part) => part.text)
    .join("");

/** What a row shows as its state (the chip). */
export type IssueState = "running" | "waiting" | "stalled" | "review" | "progress" | "todo" | "done" | "canceled";

export function issueState(i: Pick<Issue, "status" | "work">): IssueState {
  if (i.status === "done") return "done";
  if (i.status === "canceled") return "canceled";
  const w = i.work;
  if (w?.state === "running") return "running";
  if (w?.state === "waiting_approval" || w?.state === "waiting_input") return "waiting";
  if (w?.state === "stalled") return "stalled";
  if (i.status === "in_review") return "review";
  if (i.status === "in_progress") return "progress";
  return "todo";
}

/** The agent on it waits on a person (an approval, an answer): the dark strip on top and "Com você". */
export const waitsOnYou = (i: Pick<Issue, "status" | "work">) => issueState(i) === "waiting";

export type IssueFilter = "open" | "mine" | "done";

export function passesFilter(
  i: Pick<Issue, "status" | "work" | "assignees">,
  filter: IssueFilter,
  meId: string | null,
): boolean {
  switch (filter) {
    case "open":
      return isOpen(i);
    case "mine":
      return isOpen(i) && ((meId !== null && isAssignee(i, "person", meId)) || waitsOnYou(i));
    case "done":
      return !isOpen(i);
  }
}

/** The list's stages: what is moving first, then what waits to start; closed ones under "Concluídas". */
const OPEN_STAGES: IssueStatus[] = ["in_progress", "in_review", "todo"];
const CLOSED_STAGES: IssueStatus[] = ["done", "canceled"];

/** A column's tasks inside a stage; `column` null when the board's columns aren't known yet. */
export interface IssueColumnGroup<T> {
  key: string;
  column: IssueColumn | null;
  items: T[];
}

export interface IssueSection<T> {
  /** The stage (the issue status). */
  key: IssueStatus;
  count: number;
  /** Show each column's name: the stage has more than one column, or a named one. */
  showColumns: boolean;
  groups: IssueColumnGroup<T>[];
}

/** The stage's columns, in board order. */
export const stageColumns = (columns: IssueColumn[], stage: IssueStatus) => columns.filter((c) => c.stage === stage);

/** The board is customized in this stage: more than one column, or a column with its own name. */
export const stageCustomized = (columns: IssueColumn[]) => columns.length > 1 || columns.some((c) => c.name !== null);

/** The column an issue sits in: its own when it belongs to its stage, else the stage's first. */
export function columnOfIssue(i: Pick<Issue, "columnId" | "status">, columns: IssueColumn[]): IssueColumn | null {
  const own = i.columnId ? columns.find((c) => c.id === i.columnId && c.stage === i.status) : undefined;
  return own ?? columns.find((c) => c.stage === i.status) ?? null;
}

/** Inside a column: the board's order (lowest rank first), then the newest number. */
const byBoard = (a: Issue, b: Issue) => a.boardRank - b.boardRank || b.number - a.number;

/**
 * The list's sections, one per stage (Em andamento, Em revisão, A fazer; Feitas and Canceladas under the
 * "Concluídas" filter), and inside each stage its columns in board order, each in the board's order.
 * Column names show only where the board is customized. Empty stages and columns are left out.
 */
export function issueSections(
  list: Issue[],
  filter: IssueFilter,
  meId: string | null,
  columns: IssueColumn[] = [],
): IssueSection<Issue>[] {
  const shown = list.filter((i) => passesFilter(i, filter, meId));
  const out: IssueSection<Issue>[] = [];
  for (const stage of filter === "done" ? CLOSED_STAGES : OPEN_STAGES) {
    const items = shown.filter((i) => i.status === stage);
    if (items.length === 0) continue;
    const cols = stageColumns(columns, stage);
    const byColumn = new Map<string | null, Issue[]>();
    for (const i of items) {
      const id = columnOfIssue(i, cols)?.id ?? null;
      byColumn.set(id, [...(byColumn.get(id) ?? []), i]);
    }
    const groups: IssueColumnGroup<Issue>[] = [];
    const loose = byColumn.get(null);
    if (loose) groups.push({ key: `${stage}:none`, column: null, items: loose.sort(byBoard) });
    for (const c of cols) {
      const inColumn = byColumn.get(c.id);
      if (inColumn) groups.push({ key: c.id, column: c, items: inColumn.sort(byBoard) });
    }
    out.push({ key: stage, count: items.length, showColumns: stageCustomized(cols), groups });
  }
  return out;
}

/** Which tasks Tarefas shows as a list: everyone's, mine (and what waits on me), or what is finished. */
export type TaskFilter = "team" | "mine" | "done";

/** The groups of the list, by state: what asks for a look, what moves, what waits to start, then what is over. */
export type TaskGroupKey = "in_review" | "in_progress" | "todo" | "doneToday" | "doneBefore" | "canceled";

export interface TaskGroup {
  key: TaskGroupKey;
  /** The state its mark draws. */
  status: IssueStatus;
  items: Issue[];
}

/**
 * Tarefas as one list (the board is the other view): the tasks a filter keeps by state, each once, the groups with none
 * left out. In a group of open ones what waits on someone comes first, then what moves, then the board's order; what is
 * over goes from the newest. `"all"`: a search, which looks in every one of them.
 */
export function taskGroups(
  list: Issue[],
  filter: TaskFilter | "all",
  meId: string | null,
  now = new Date(),
): TaskGroup[] {
  const today = toYmd(now);
  const mine = filter === "mine";
  const open = (key: "in_review" | "in_progress" | "todo"): TaskGroup => ({
    key,
    status: key,
    items: list
      .filter((i) => i.status === key && (!mine || passesFilter(i, "mine", meId)))
      .sort((a, b) => urgency(a) - urgency(b) || byBoard(a, b)),
  });
  const over = (key: TaskGroupKey, status: "done" | "canceled", when: (i: Issue) => boolean = () => true) => ({
    key,
    status,
    items: list
      .filter((i) => i.status === status && when(i))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
  });
  const isToday = (i: Issue) => toYmd(new Date(i.updatedAt)) === today;
  const groups = [
    ...(filter === "done" ? [] : [open("in_review"), open("in_progress"), open("todo")]),
    ...(filter === "done" || filter === "all"
      ? [
          over("doneToday", "done", isToday),
          over("doneBefore", "done", (i) => !isToday(i)),
          over("canceled", "canceled"),
        ]
      : []),
  ];
  return groups.filter((g) => g.items.length > 0);
}

/**
 * What a task's row says under its title, in one sentence: what its agent is doing or waits for, why it stopped, else
 * who has it (`who`), and for how long nobody has touched it once that is a month.
 */
export function taskLine(
  t: TFunction,
  i: Pick<Issue, "work" | "idleSince">,
  state: CardState | null,
  agent: { id: string; name: string } | null,
  who: string,
  now = new Date(),
): string {
  if (!state) {
    const days = idleDays(i, now.getTime());
    return days === null ? who : `${who} · ${t("issues.idle.chip", { count: days })}`;
  }
  // What asks for work stopped says why in words of its own, so who has it goes before them.
  if (state.kind === "blocked") return `${who} · ${cardStateText(t, state, now)}`;
  if (!agent) return cardStateText(t, state, now);
  if (cardWaits(state)) return t("issues.work.waitingTitle", agentGrammar(agent.name));
  if (state.kind !== "running") return cardStateText(t, state, now, agent.name);
  const step = currentStep(i.work);
  return activityText(t, [{ ...agent, type: "agent", activity: toolActivity(step?.tool, null, step?.detail) }]);
}

/** The board's columns on the phone, always these four in the web's order (`BOARD`), so a swipe lands in the same place. */
export const BOARD_STAGES: readonly IssueStatus[] = BOARD;

/** What needs someone comes first in a column, then what is moving. */
const urgency = (i: Issue) => {
  const state = issueState(i);
  return state === "waiting" ? 0 : state === "running" ? 1 : state === "stalled" ? 2 : 3;
};

export interface BoardColumn {
  stage: IssueStatus;
  count: number;
  showColumns: boolean;
  groups: IssueColumnGroup<Issue>[];
}

/**
 * The board: each stage with its tasks, canceled ones in "Feito"; a stage with nothing stays as an empty column. A
 * customized A fazer shows each of its columns, empty ones too, since each takes a new task from its "+".
 */
export function issueBoard(list: Issue[], columns: IssueColumn[] = []): BoardColumn[] {
  const sections = [...issueSections(list, "open", null, columns), ...issueSections(list, "done", null, columns)];
  const todo = stageColumns(columns, "todo");
  return BOARD_STAGES.map((stage) => {
    const here = sections.filter((s) => s.key === stage || (stage === "done" && s.key === "canceled"));
    const count = here.reduce((n, s) => n + s.count, 0);
    const groups = here.flatMap((s) =>
      s.groups.map((g) => ({
        ...g,
        items: [...g.items].sort((x, y) => urgency(x) - urgency(y)),
      })),
    );
    if (stage !== "todo" || !stageCustomized(todo))
      return { stage, count, showColumns: here.some((s) => s.showColumns), groups };
    const byColumn = new Map(groups.map((g) => [g.column?.id ?? null, g]));
    return {
      stage,
      count,
      showColumns: true,
      groups: [
        ...groups.filter((g) => g.column === null),
        ...todo.map((c) => byColumn.get(c.id) ?? { key: c.id, column: c, items: [] }),
      ],
    };
  });
}

/** The column picker: the stages in board order, each with its columns (stages without columns left out). */
export function columnChoices(columns: IssueColumn[]): { stage: IssueStatus; columns: IssueColumn[] }[] {
  return STATUSES.map((stage) => ({ stage, columns: stageColumns(columns, stage) })).filter((s) => s.columns.length);
}

/**
 * The agent a change of a task's assignees puts on it as its first agent (`next` adds an agent while `was` has none):
 * that agent is asked and starts. With an agent on it already, another one only gets the task (ADR 0188).
 */
export const firstAgentAdded = (was: readonly Actor[], next: readonly Actor[]): Actor | null =>
  was.some((a) => a.type === "agent")
    ? null
    : (next.find((a) => a.type === "agent" && !was.some((w) => sameActor(w, a))) ?? null);

/** Criteria checked and in all ("2/4"); null without criteria. */
export function criteriaProgress(i: Pick<Issue, "criteria">): { done: number; total: number } | null {
  if (i.criteria.length === 0) return null;
  return { done: i.criteria.filter((c) => c.done).length, total: i.criteria.length };
}

/** The last PR linked (in review shows "PR #212"). */
export const latestPr = (i: Pick<Issue, "pullRequests">) => i.pullRequests.at(-1) ?? null;

/** The step the agent is on now (its last tool call), only while it works. */
export const currentStep = (w: Pick<IssueWork, "steps" | "state"> | null | undefined) =>
  w && w.state !== "stalled" ? (w.steps.at(-1) ?? null) : null;

/**
 * The work card's steps as its lines: the same words in a row once, with how many ("Rodou: npm test ×3") and the
 * last one's time. The last line is the step the agent is on while the run works (`going`), and reads as going on
 * ("…") unless its command was refused or waits on a person.
 */
export function workLines(t: TFunction, steps: IssueWork["steps"], running: boolean, locale?: string) {
  const lines = foldSteps(steps, (s) => stepPhrase(t, s, locale));
  return lines.map(({ step, text, count }, k) => {
    const last = k === lines.length - 1;
    const going = last && running;
    const dots = going && !step.outcome ? "…" : "";
    const times = count > 1 ? ` ${t("chat.work.times", { count })}` : "";
    return { key: `${step.at}-${step.tool}-${k}`, step, text: `${text}${dots}${times}`, last, going };
  });
}

/** Whole minutes since the run started ("trabalhando há 6 min"), at least 0. */
export const minutesSince = (iso: string, now = Date.now()) =>
  Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));

/** The due dates one gives most, each a tap (`pickDue`). */
export type DueChoice = "none" | "today" | "tomorrow" | "friday" | "nextWeek";
export const DUE_CHOICES: DueChoice[] = ["none", "today", "tomorrow", "friday", "nextWeek"];

/** The day a choice means, `YYYY-MM-DD` (null for none). "Sexta" is this week's, or next week's from Friday on. */
export function dueDateOf(choice: DueChoice, now = new Date()): string | null {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  switch (choice) {
    case "none":
      return null;
    case "today":
      break;
    case "tomorrow":
      d.setDate(d.getDate() + 1);
      break;
    case "friday": {
      const ahead = (5 - d.getDay() + 7) % 7 || 7;
      d.setDate(d.getDate() + ahead);
      break;
    }
    case "nextWeek":
      d.setDate(d.getDate() + 7);
      break;
  }
  return toYmd(d);
}

/**
 * Where "Conversar" goes: the task's own conversation (ADR 0145), the phone's thread screen, at `messageId` when a
 * notice or a link named one.
 */
export const taskConversationHref = (at: IssueConversationRef, messageId?: string | null) =>
  chatHref(at.channelId, at.rootId, messageId ?? null);

/** The issue number from a route param ("134"); null when it isn't one. */
export function issueNumberOf(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 ? n : null;
}
