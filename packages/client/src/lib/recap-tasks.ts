import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import type { Actor } from "../api/types";
import type { CallRecapItem, RecapTaskInput, RecapTasksMade } from "../calls/types";
import { memberNamed } from "./call-card";
import { errorText } from "./errors";
import { dateOnly, dueLabel, joinNames, toYmd } from "./format";
import { agentGrammar } from "./grammar";

/**
 * "Create tasks" on a call's recap, as both apps ask it (the web's `RecapTasksDialog`, the phone's `RecapTasksSheet`):
 * what a step proposes, what a press sends and what its answer says of each step.
 */

/** A task's title, as New task's route takes it. */
export const STEP_TITLE_MAX = 300;

/** What a step's task will hold: what the recap proposes, until somebody writes over it. */
export interface StepDraft {
  title: string;
  description: string;
  assignees: Actor[];
  dueDate: string | null;
}

interface People {
  agentById: { has(id: string): boolean };
  memberById: ReadonlyMap<string, { userId: string; name: string }>;
}

/**
 * What the recap says of a step, `title` being its words cut to a title's length. `said`: who took it on, where no
 * member can be proposed by that name.
 */
export function proposedStep(
  t: TFunction,
  step: CallRecapItem,
  title: string,
  dir: People,
): StepDraft & { said: string } {
  const member = step.ownerName ? memberNamed([...dir.memberById.values()], step.ownerName) : null;
  const owner: Actor | null = step.owner
    ? { type: step.owner.kind, id: step.owner.id }
    : member && { type: "person", id: member.userId };
  const here = owner && (owner.type === "agent" ? dir.agentById : dir.memberById).has(owner.id);
  const said = step.ownerName && !here ? t("callRecap.tookOn", { name: step.ownerName }) : "";
  return {
    title,
    // A step too long for a title keeps all its words.
    description: [step.text.length > STEP_TITLE_MAX ? step.text : "", said].filter(Boolean).join("\n\n"),
    assignees: owner && here ? [owner] : [],
    dueDate: step.due && toYmd(dateOnly(step.due)) === step.due ? step.due : null,
    said,
  };
}

/** The agent that starts on a task once it exists: the first one picked, as in New task; the others only have it. */
export const starterOf = (assignees: readonly Actor[]) => assignees.find((a) => a.type === "agent");

/** What a press sends of a step, who starts on its task, and who else it is for. */
export function stepSent(id: string, { title, description, assignees, dueDate }: StepDraft) {
  const starter = starterOf(assignees);
  const others = assignees.filter((a) => a !== starter);
  const item: RecapTaskInput = {
    id,
    // Emptied, it is the step's own words.
    ...(title.trim() ? { title: title.trim() } : {}),
    description: description.trim(),
    assignees: others,
    dueDate,
  };
  return { item, starter, others };
}

/**
 * What an answer says of the steps pressed: the ones made now (`done`), why each that has no task has none (`why`), and
 * the ones that had theirs from another press (`taken`).
 */
export function stepsAnswered(
  t: TFunction,
  chosen: readonly CallRecapItem[],
  { made, failed, actionItems }: Pick<RecapTasksMade, "made" | "failed" | "actionItems">,
  locale?: string,
) {
  const why: Record<string, string> = Object.fromEntries(
    failed.map(({ id, code }) => [id, errorText(t, new ApiError(400, code, ""), locale)]),
  );
  const done: ReadonlySet<string> = new Set(made.map(({ id }) => id));
  const has = new Set(actionItems.flatMap((item) => (item.taskNumber === null ? [] : [item.id])));
  const rest = chosen.filter(({ id }) => !done.has(id) && !why[id]);
  for (const { id } of rest) if (!has.has(id)) why[id] = t("callRecap.beingMade");
  return { done, why, taken: rest.filter(({ id }) => has.has(id)) };
}

/** Under a step's words, what its task will hold besides them: who has it, by when, and the agent that starts. */
export function stepLine(
  t: TFunction,
  locale: string,
  { assignees, description, dueDate, said }: StepDraft & { said: string },
  nameOf: (who: Actor) => string,
): string {
  const starter = starterOf(assignees);
  const names = assignees.filter((a) => a !== starter).map(nameOf);
  return [
    names.length > 0 && joinNames(names, t),
    said && description.includes(said) && said,
    dueDate && t("callRecap.due", { date: dueLabel(t, locale, dueDate) }),
    starter && t("issues.form.agentStarts", agentGrammar(nameOf(starter))),
  ]
    .filter(Boolean)
    .join(" · ");
}
