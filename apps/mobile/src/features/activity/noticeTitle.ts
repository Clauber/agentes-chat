import type { AppNotification } from "@agenteschat/client";
import { appCreatedLine } from "@agenteschat/client/lib/apps";
import { newSignInLine } from "@agenteschat/client/lib/devices";
import { formatUsd, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import {
  departmentBudgetLine,
  headlineName,
  isCardAsk,
  restrictionOf,
  workspaceHeadline,
} from "@agenteschat/client/lib/notifications";
import { usageWhen } from "@agenteschat/client/lib/plan-usage";
import { teamWatchLine } from "@agenteschat/client/lib/team-watch";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { useRowDirectory } from "../chat/row-data";
import { isDashboardNotice } from "../dashboards/logic";
import { deviceNoticeOf, deviceNoticeTitle } from "../devices/logic";
import { useNoticePerson } from "../devices/notices";
import { runFailedLines, whoOf } from "./logic";

/** Stands in for the names in the translated title, so they can be drawn bold. */
const NAMES = "⁣names⁣";

/**
 * What agents applied today (ADR 0219), by who applied it: one agent ("Ada applied 2 improvements"), several (the
 * verb agrees with them), or none (a workspace-wide lesson, applied automatically).
 */
const proposalAppliedKind = (who: { first: string; second: string | null }) =>
  !who.first ? "proposal_applied_auto" : who.second ? "proposal_applied_agents" : "proposal_applied";

/**
 * What a card an agent posted waits for (`isCardAsk`): its team, the app to connect or the skill to install, in the
 * web's own sentence. Null for any other notice.
 */
function cardAskLine(t: TFunction, n: AppNotification): string | null {
  if (!isCardAsk(n)) return null;
  const name = NAMES;
  const label = n.source.label ?? "";
  const sentence =
    n.source.action === "team_proposal"
      ? t("notifications.what.changeRequestTeam", { name, count: n.latest.agents ?? 0 })
      : n.source.action === "connect_app"
        ? t("notifications.what.adminAskConnector", { names: name, count: 1, service: label })
        : t("notifications.what.changeRequestSkill", { name, skill: label });
  return sentence.replace(/<\/?b>/g, "");
}

/** A plan almost at its weekly or monthly limit, in the web's own sentence. */
const planNearLine = (t: TFunction, { window, plan = "", percent = 0 }: AppNotification["latest"]) =>
  t(window === "monthly" ? "notifications.what.planNearMonthly" : "notifications.what.planNearWeekly", {
    plan,
    percent: Math.round(percent),
  }).replace(/<\/?b>/g, "");

/** The routines that wait on one plan and when it comes back. Null without a reset still to come. */
function planWaitLine(t: TFunction, locale: string, n: AppNotification): string | null {
  const { plan, resetsAt } = n.latest;
  if (n.kind !== "routine_waiting_plan" || !plan || !resetsAt || Date.parse(resetsAt) <= Date.now()) return null;
  return t("notifications.what.routineWaitingPlanAt", {
    count: n.count,
    plan,
    when: usageWhen(t, locale, resetsAt),
  });
}

/**
 * Who did what, as Atividade and the island (ADR 0071 §9) say it: the sentence's pieces around the names (drawn
 * bold between them), the names, and the whole sentence (for VoiceOver). With a restriction on agentes.chat Cloud
 * or several agents' failures of one cause, what goes under it too.
 */
export function useNoticeTitle(n: AppNotification) {
  const { t, i18n } = useTranslation();
  // The app's one directory (`WorkspaceRowData`, above every screen and the island): no reads of its own per row.
  const dir = useRowDirectory();
  // A restriction on agentes.chat Cloud: its whole line under the headline, and a held agent's name heads it.
  const restriction = restrictionOf(n);
  const held = restriction?.code === "agent.paused";
  const who = whoOf(n.actors, (a) => dir.nameOf({ type: a.type === "agent" ? "agent" : "person", id: a.id }));
  const names = held
    ? (n.source.label ?? "")
    : who.second
      ? who.more > 0
        ? t("mobile.names.more", { first: who.first, second: who.second, count: who.more })
        : t("mobile.names.two", { first: who.first, second: who.second })
      : who.first;
  const kind =
    n.kind === "browser_handoff" && n.source.screen === "desktop"
      ? "desktop_handoff"
      : n.kind === "catch_up_closed_asker" && n.latest.reason === "task_canceled"
        ? "catch_up_closed_asker_task"
        : n.kind === "usage_limit"
          ? `usage_limit_${n.latest.statusTo ?? "refused"}`
          : n.kind === "approval_cover" && (n.latest.statusTo === "declined" || n.latest.statusTo === "ended")
            ? `approval_cover_${n.latest.statusTo}`
            : n.kind === "admin_ask"
              ? `admin_ask_${n.latest.reason ?? "create_agents"}`
              : n.kind === "proposal_applied"
                ? proposalAppliedKind(who)
                : n.kind === "change_request" &&
                    n.source.proposalId &&
                    n.actors[0]?.type === "agent" &&
                    (!n.source.agentId || n.actors[0].id === n.source.agentId)
                  ? "proposal_waiting"
                  : n.kind;
  const device = deviceNoticeOf(n);
  const person = useNoticePerson(n);
  const orgName = useOrg().org?.name ?? "";
  // What the right hand found (ADR 0177 §1): the problem itself, in the reader's language. Who found it is the face.
  const problem = teamWatchLine(t, n);
  // An agent's work paused on its monthly budget: its pause line, the agent's name bold.
  const said =
    problem ??
    cardAskLine(t, n) ??
    planWaitLine(t, i18n.language, n) ??
    (n.kind === "plan_near_limit" ? planNearLine(t, n.latest) : null) ??
    (n.kind === "department_budget" ? departmentBudgetLine(t, n) : null) ??
    (n.kind === "budget_paused"
      ? t("chat.body.usage_paused_budget", { agent: NAMES, percent: n.latest.percent ?? 0 })
      : n.kind === "new_sign_in"
        ? newSignInLine(t, n)
        : n.kind === "platform_ai_refused"
          ? // No purchase and no way to one on the phone (App Store 3.1.1): only the key's way out.
            t("billing.platformAiRefusedPhone", { name: n.source.label ?? "" })
          : n.kind === "talk_request"
            ? t("talkAsk.requestTitle", {
                person: NAMES,
                name: (n.source.agentId && dir.nameOf({ type: "agent", id: n.source.agentId })) || n.source.label || "",
              })
            : n.kind === "routine_stalled" && n.latest.reason === "waiting_ai"
              ? t("routines.outcome.waitingAi")
              : n.kind === "mail_unanswered"
                ? t("agentEmail.unansweredNotice", { name: NAMES, count: n.count })
                : n.kind === "server_key_gone"
                  ? (n.latest.text ?? null)
                  : null);
  // A widget's alert or failure, an agent asking to publish a dashboard (ADR 0135): the dashboards' own words.
  const template = held
    ? t("standing.notification.agentHold", { name: NAMES })
    : said !== null
      ? said
      : device
        ? deviceNoticeTitle(t, device, NAMES, person, orgName)
        : n.kind === "app_created"
          ? appCreatedLine(t, n)
          : isDashboardNotice(n.kind)
            ? t(`mobile.dashboards.notice.${n.kind}`, { names: NAMES, count: who.total, defaultValue: NAMES })
            : n.kind === "skill_update" ||
                n.kind === "agents_no_internet" ||
                n.kind === "mail_paused" ||
                n.kind === "mail_domain"
              ? t(workspaceHeadline(n) ?? "skills.notice.updated", { name: headlineName(n) ?? "" })
              : t(`mobile.activity.kind.${kind}`, {
                  names: NAMES,
                  // `catch_up_closed`: the conversations it skipped; `proposal_applied`: the changes applied.
                  count: n.kind === "catch_up_closed" || n.kind === "proposal_applied" ? n.count : who.total,
                  // `plan_reset_unknown`: the plan's name (`plan_lent`, `plan_model_dropped`: in `plan`).
                  plan:
                    (n.kind === "plan_lent" || n.kind === "plan_serves" || n.kind === "plan_model_dropped"
                      ? n.latest.plan
                      : n.latest.title) ?? "",
                  // `plan_model_dropped`: the model that left the plan's list and what runs now.
                  model: n.latest.title ?? "",
                  runs: n.latest.nowModel ?? "",
                  // `catch_up_closed_asker`: who was credited.
                  who: n.latest.title ?? "",
                  // `usage_limit`: the limit (who decides only) and the share used.
                  amount: n.latest.limitUsd !== undefined ? formatUsd(i18n.language, n.latest.limitUsd) : "",
                  percent: Math.round(n.latest.percent ?? 0),
                  // `desktop_taken`: whose computer, said with its name's gender; `plan_lent`: the agent given the plan.
                  ...(n.kind === "desktop_taken" || n.kind === "plan_lent"
                    ? { agent: n.source.label ?? "", context: agentGrammar(n.source.label ?? "").context }
                    : {}),
                  // `admin_ask`: the agent to add and where, or the service whose webhook.
                  ...(n.kind === "admin_ask"
                    ? {
                        agent: n.source.agentId ? dir.nameOf({ type: "agent", id: n.source.agentId }) : "",
                        label: n.source.label ?? "",
                        service: n.latest.title ?? "",
                      }
                    : {}),
                  // A kind from a server newer than this app: who did it, else what lets the person read it.
                  defaultValue: who.first ? NAMES : t("mobile.activity.kind.unknown"),
                });
  // Agents that failed for one cause close together: one line for all, who they are under it.
  const failed = runFailedLines(t, n, (id) => dir.nameOf({ type: "agent", id }));
  const split = failed ? [failed.title] : template.split(NAMES);
  // While who did it isn't known (the team didn't load), what they did still reads as a sentence.
  const title = names || split.length === 1 ? split.join(names) : upperFirst(split.join("").trim(), i18n.language);
  return { parts: names ? split : [title], names, title, restriction, failed };
}
