import { type Agent, useAgentDetail, useAgentForYou, useModels, useUsage } from "@agenteschat/client";
import { modeOf } from "@agenteschat/client/lib/audience";
import { modelUnpriced } from "@agenteschat/client/lib/endpoints";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { GroupedList, GroupedRow, type GroupedRowProps, ProviderLogo } from "@/ui";
import { openAgentAi } from "../../ai/AgentAiScreen";
import { usePersonalView } from "../../settings/hooks";
import { useMeId, useNow, useOrgId, useWhen } from "../../shared/hooks";
import { changesAgentAi } from "../../shared/owner";
import { useWaitingApprovals } from "../../shared/queries";
import { openAgentUsage } from "../../usage/parts";
import { useAgentProfileSectionRows } from "../AgentAccessExtras";
import { useApprovalsLevelRow } from "../ApprovalsLevelRow";
import { didLines, profileAiRows, profileFormats } from "../logic";
import { useAgentRights } from "../rights";
import { useAgentEmailRow } from "../useAgentEmailRow";
import { useAgentThinks } from "../useAgentThinks";
import { useAudienceRow } from "../useAudienceRow";
import { useOwnerRow } from "../useOwnerRow";
import { openAgentView } from "../view-link";
import { Part } from "./Part";

/**
 * What is set about an agent, a row each: what it thinks with, when it asks, who it answers and what it remembers;
 * then who answers for it, its email, its month's use and what it did for the person. Each is changed on its row or
 * opens a screen of its own.
 */
export function AgentRows({ agentId }: { agentId: string }) {
  const { agent } = useAgentRights(agentId);
  return agent ? <Rows agent={agent} /> : null;
}

function Rows({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { solo } = usePersonalView();
  const meId = useMeId();
  const { thinks, usage } = useAiRows(agent);
  const approvals = useApprovalsLevelRow(agent);
  const audience = useAudienceRow(agent);
  const owner = useOwnerRow(agent);
  const email = useAgentEmailRow(agent);
  const sectionRows = useAgentProfileSectionRows(agent);
  const did = useDidCount(agent.id);
  // Alone in a personal workspace, being its owner and the one who talks to it says nothing new (ADR 0159). A list of
  // people always shows.
  const ownerShown = owner && !(solo && agent.ownerUserId === meId);
  const audienceShown = !solo || modeOf(agent) === "people";
  return (
    <>
      <Part headless>
        <GroupedList moves>
          <GroupedRow key="thinks" {...thinks} />
          <GroupedRow key="approvals" {...approvals} />
          {audienceShown ? <GroupedRow key="audience" {...audience} /> : null}
          <GroupedRow
            key="memory"
            icon="brain"
            label={t("agentPage.tabs.memory")}
            chevron
            onPress={() => openAgentView(agent.id, "memory")}
          />
        </GroupedList>
      </Part>
      <Part headless>
        <GroupedList moves>
          {sectionRows.map(({ key, ...row }) => (
            <GroupedRow key={key} {...row} />
          ))}
        </GroupedList>
      </Part>
      <Part headless>
        <GroupedList moves>
          {ownerShown ? <GroupedRow key="owner" {...owner} /> : null}
          {email ? <GroupedRow key="email" {...email} /> : null}
          <GroupedRow key="usage" {...usage} />
          <GroupedRow
            key="did"
            icon="checkc"
            label={t("mobile.intentAgents.did.title", agentGrammar(agent.name))}
            {...(did > 0 ? { value: String(did), figure: true } : {})}
            chevron
            onPress={() => openAgentView(agent.id, "did")}
          />
        </GroupedList>
      </Part>
    </>
  );
}

/** What it thinks with, opening its AI for who may change it, and the month's use of it. */
function useAiRows(agent: Agent): { thinks: GroupedRowProps; usage: GroupedRowProps } {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { dir } = useAgentRights(agent.id);
  const meId = useMeId();
  const { locale } = useWhen();
  const now = useNow();
  const models = useModels().data?.models;
  const detail = useAgentDetail(orgId, agent.id).data;
  const spent = useUsage(orgId).data?.find((u) => u.agentId === agent.id);
  const { text, mark } = useAgentThinks(agent);
  const { thinks, usage } = profileAiRows(t, profileFormats(locale), now, {
    brain: agent.brain,
    fallback: text,
    name: agent.name,
    unpriced: modelUnpriced(models, agent.model),
    month: detail
      ? {
          budgetUsedPercent: detail.budgetUsedPercent,
          monthlyBudgetUsd: detail.monthlyBudgetUsd ?? null,
          ...(detail.defaultBudgetUsd !== undefined ? { defaultBudgetUsd: detail.defaultBudgetUsd } : {}),
          usage: spent ?? null,
        }
      : null,
  });
  return {
    thinks: {
      ...(mark ? { logo: <ProviderLogo id={mark} size="row" /> } : { icon: "sparkle" as const }),
      ...thinks,
      ...(changesAgentAi(dir.memberById, meId, agent) ? { chevron: true, onPress: () => openAgentAi(agent.id) } : {}),
    },
    usage: { icon: "chart", ...usage, chevron: true, onPress: () => openAgentUsage(agent.id) },
  };
}

/** How many things it did for the person, without the requests that wait on them: those have their cards. */
function useDidCount(agentId: string) {
  const forYou = useAgentForYou(useOrgId(), agentId);
  const waiting = new Set(useWaitingApprovals().map((a) => a.id));
  return didLines(forYou.data?.items).filter(({ href }) => !(href?.kind === "approval" && waiting.has(href.id))).length;
}
