import type { TFunction } from "i18next";
import type { Agent, AiStatus, RoutineRun } from "../api/types";
import { ownsAgentMe } from "./agent-owner";
import { managesAgent } from "./audience";
import { isKeyFailure, PLAN_NO_ACCESS } from "./errors";
import { firstName } from "./format";
import { mayConnectAi } from "./no-ai";
import type { can } from "./permissions";

/**
 * The one button in sight where an agent stands still for its AI (its plan's limit, a sign-in that ended, a key that
 * was refused, no AI at all), the same in the chat, a routine's runs, a queue, a task and a call (ADR 0061, addendum of
 * 2026-12-29):
 * - `signInAgain`: the person's own account signed out, `accountId`;
 * - `connect`: Connect an AI, for an agent with none, and for whoever may only bring one;
 * - `useAnother`: Use another AI, its Who thinks with the accounts listed;
 * - `ask`: Ask Ana, whoever may not change it (`AdminAsk` `agent_ai`).
 */
export type AiWayOut =
  | { to: "signInAgain"; accountId: string }
  | { to: "connect" }
  | { to: "useAnother" }
  | { to: "ask" };

type WayOutAgent = Pick<Agent, "ownerUserId" | "ownerRoleId" | "owns" | "canManage" | "builtin">;

export function aiWayOut(
  agent: WayOutAgent,
  ai: AiStatus["agents"][number] | undefined,
  /** `owns`: by name or by the role that answers for it (`ownsAgentAs`). */
  me: { id: string | null | undefined; owns: boolean },
  org: Parameters<typeof can>[0],
): AiWayOut {
  const out = ai?.signedOut;
  if (out && !out.via && !out.hold && me.id && out.ownerUserId === me.id)
    return { to: "signInAgain", accountId: out.accountId };
  const changes = managesAgent(agent) || me.owns || ownsAgentMe(agent, me.id);
  if (changes && ai?.state !== "no_ai") return { to: "useAnother" };
  return changes || mayConnectAi(agent, me.id, org) ? { to: "connect" } : { to: "ask" };
}

/**
 * Beside a sentence that already says when the agent is back, or who may help, another AI and the ask are a side offer:
 * words alone, so the line stays as tall as without them. Connect and Sign in again are what the line is there for.
 */
export const isSideOffer = (to: AiWayOut["to"]) => to === "useAnother" || to === "ask";

/** A longer name has no room on a button at a phone's width, where a button's words never wrap. */
const ASK_NAME_MAX = 24;

/** Whom "Ask" names: the agent's owner by first name, or the role that answers for it; else an admin. */
export function askLabel(t: TFunction, agent: Pick<Agent, "ownerRoleId"> | undefined, owner: string | undefined) {
  const name = owner && (agent?.ownerRoleId ? owner : firstName(owner));
  return name && name.length <= ASK_NAME_MAX ? t("agentPage.facts.ask", { owner: name }) : t("adminAsk.ask");
}

export const aiWayOutLabel = (
  t: TFunction,
  way: AiWayOut,
  agent: Pick<Agent, "ownerRoleId">,
  owner: string | undefined,
) =>
  way.to === "ask"
    ? askLabel(t, agent, owner)
    : t(
        way.to === "signInAgain"
          ? "agentPage.work.brain.signInAgain"
          : way.to === "connect"
            ? "connectAi.title.any"
            : "noAi.useAnother",
      );

/** A failed run's code that its AI caused: the key, the account or the plan refused it, or there was no AI. */
export const isAiFailure = (code: string | null | undefined) => {
  const c = code && (code.startsWith("run.") ? code : `run.${code}`);
  return (
    !!c &&
    (isKeyFailure(c) ||
      c === "run.no_ai" ||
      c === "run.account_missing" ||
      c === "run.plan_not_shared" ||
      c === PLAN_NO_ACCESS)
  );
};

/** What holds a routine's run at work that is its agent's AI. */
const RUN_WAITS_AI = new Set(["waiting_ai", "waiting_plan"]);
/** It found no AI: over once the agent has one (`background`: a routine never falls back on another brain). */
const RUN_FOUND_NO_AI = new Set(["no_ai", "ai_late", "waiting_ai_back"]);

/**
 * A routine's newest run stands still for its agent's AI, or failed for it: its row has the way out (an older run is
 * history). Not once the AI is back: a run skipped or missed for its plan ended with that wait, and one a key or an
 * account failed is over once the agent answered again (`aiBack`).
 */
export function runNeedsAi(
  run: Pick<RoutineRun, "status" | "code" | "aiBack">,
  ai: AiStatus["agents"][number] | undefined,
): boolean {
  if (!run.code || run.status === "reported" || run.status === "silent") return false;
  if (RUN_FOUND_NO_AI.has(run.code)) return (ai?.background ?? ai?.state) === "no_ai";
  if (run.status === "waiting") return RUN_WAITS_AI.has(run.code);
  return run.status === "failed" && !run.aiBack && isAiFailure(run.code);
}
