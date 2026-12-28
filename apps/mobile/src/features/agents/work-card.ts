import type { ManagedTask } from "@agenteschat/client";
import { capitalize, upperFirst } from "@agenteschat/client/lib/format";
import { endedState, endedText, taskTitle } from "@agenteschat/client/lib/task-manager";
import type { TFunction } from "i18next";
import { type AppHref, chatHref } from "../links/logic";
import { saidOnce } from "../shared/logic";
import { type AgentSays, doingWords } from "../status/logic";
import { agentTasksHref, rowState, taskDoing, taskHref, taskScreenHref, taskStateWords } from "../task-manager/logic";
import { type CardNow, type CardSeen, type StepsShown, stepsOf, type WindowShown, windowOf } from "./at-work";
import { agoOf } from "./logic";
import type { TeamState } from "./team-list";
import { agoText, workTitle } from "./work";

/** What a card of the strip shows and says, as plain values: the card is a drawing of these. */
export interface WorkCardFacts {
  name: string;
  /** Under its name: how long it has been at it, or how it stands once it isn't. */
  stands: string;
  /** It waits on me: those words in the ink. */
  calls: boolean;
  /** What it is on, in two lines. */
  what: string;
  window: WindowShown;
  /** What its open tool does now ("Reading GitHub"). */
  doing: string;
  steps: StepsShown;
  /** At work: its face wears its aura and its square beats. */
  on: boolean;
  /** When the work it shows began; null before the task manager knows of it. */
  since: string | null;
  /** What a press opens. */
  opens: AppHref | ReturnType<typeof taskScreenHref> | ReturnType<typeof agentTasksHref>;
  /** Read aloud, whole. */
  said: string;
}

export interface WorkCardContext {
  t: TFunction;
  locale: string;
  now: number;
  meId: string | null;
  agentName: (id: string) => string | undefined;
}

const NOT_STOPPING: ReadonlySet<string> = new Set();

/** What an agent is on (`doingWords`; its work is named by its task first), else where it is. */
function whatOf(t: TFunction, says: AgentSays | null, task: ManagedTask | null, state: TeamState | undefined): string {
  const work = state?.kind === "works" ? state.work : null;
  const heard = state?.kind === "routine" ? state.what : work?.what ? workTitle(t, work) : null;
  const named = (task && (task.label?.trim() || task.routine?.name || task.subject)) || heard;
  const doing = doingWords(says, named);
  if (doing) return doing;
  if (task) return taskTitle(t, task);
  return work ? workTitle(t, work) : t("mobile.chats.working");
}

/** How it stands, under its name. */
function standsOf(card: CardNow, state: TeamState | undefined, ctx: WorkCardContext): string {
  const { t, locale, now } = ctx;
  const { stand } = card;
  switch (stand.kind) {
    case "on":
      return [
        agoText(t, agoOf(stand.since, now)),
        card.tasks > 1 ? t("taskManager.tasks", { count: card.tasks }) : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "asks":
      return upperFirst(
        t(state?.kind === "asks" && state.wait ? `mobile.homeNow.rowWait.${state.wait}` : "agentWork.you"),
        locale,
      );
    case "held":
      return taskStateWords(t, locale, stand.task, rowState(stand.task, NOT_STOPPING), now).state;
    case "ended":
      return endedText(t, stand.end, ctx.meId, ctx.agentName);
    default:
      return t("presence.available");
  }
}

/** Where a press leads: the work itself, all of its agent's when it has several, or what it said once it is over. */
function opensOf(agentId: string, card: CardNow, state: TeamState | undefined): WorkCardFacts["opens"] {
  const { stand, task } = card;
  if (stand.kind === "asks" && state?.kind === "asks" && state.item?.href) return state.item.href;
  if (stand.kind === "on" && card.tasks > 1) return agentTasksHref(agentId, null);
  if (stand.kind === "on" || stand.kind === "held") {
    if (task) return taskScreenHref(task.runId);
    const work = state?.kind === "works" ? state.work : null;
    return work ? chatHref(work.channelId, work.threadId) : `/agent/${agentId}`;
  }
  return task ? (taskHref(task) ?? taskScreenHref(task.runId)) : `/agent/${agentId}`;
}

export function workCardFacts(
  agent: { id: string; name: string },
  card: CardNow,
  {
    state,
    seen,
    says,
  }: {
    state: TeamState | undefined;
    /** What the card showed last. */
    seen: CardSeen | null;
    says: AgentSays | null;
  },
  ctx: WorkCardContext,
): WorkCardFacts {
  const { t, locale } = ctx;
  const { stand, task } = card;
  const on = stand.kind === "on";
  const work = state?.kind === "works" ? state.work : null;
  // Once it stops its words stay: only how it stands changes.
  const what =
    stand.kind === "asks" && state?.kind === "asks" && state.title
      ? upperFirst(state.title, locale)
      : on || !seen
        ? whatOf(t, on ? says : null, task, state)
        : seen.what;
  const window = windowOf(task, seen?.page ?? null);
  const doing = capitalize(task ? taskDoing(t, task) : t("taskManager.program.thinking"), locale);
  const plan = work?.plan ?? task?.plan ?? null;
  const stands = standsOf(card, state, ctx);
  const detail = window.kind === "page" ? window.address : null;
  return {
    name: agent.name,
    stands,
    calls: stand.kind === "asks",
    what,
    window,
    doing,
    steps: stepsOf({
      plan,
      calls: task?.steps ?? 0,
      going: on,
      finished: stand.kind === "ended" && endedState(stand.end) === "done",
    }),
    on,
    since: task ? (task.startedAt ?? task.createdAt) : null,
    opens: opensOf(agent.id, card, state),
    said: saidOnce(
      agent.name,
      stands,
      what,
      on && [doing, detail].filter(Boolean).join(" · "),
      plan && plan.total > 0 && t("taskManager.plan", plan),
    ),
  };
}

/** What a card must remember for when its run ends under one's eyes; what it remembered, while it has nothing new. */
export function cardSeen(card: CardNow, facts: WorkCardFacts, seen: CardSeen | null): CardSeen | null {
  if (card.stand.kind !== "on" || !card.task) return seen;
  return {
    task: card.task,
    page: facts.window.kind === "page" ? facts.window.address : null,
    what: facts.what,
  };
}
