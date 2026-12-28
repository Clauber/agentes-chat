import { type Agent, useAgentDetail } from "@agenteschat/client";
import { agentUsageFacts, createdText, lockedText, usageTitle } from "@agenteschat/client/lib/agent-facts";
import { audienceSummary, editorsSummary } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { useDirectory, useOrgId, useOwnerRoles, useWhen } from "../shared/hooks";
import { Part } from "./page/Part";
import { useAgentThinks } from "./useAgentThinks";
import { useOwnerRow } from "./useOwnerRow";

/**
 * A teammate's private agent seen through "Editar agentes" (the web's facts page): who answers for it, who talks to it
 * and edits it, who made it and when, where it works and this month's usage; then what stays locked, and with whom.
 */
export function AgentFacts({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { locale } = useWhen();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const detail = useAgentDetail(useOrgId(), agent.id).data;
  const owner = useOwnerRow(agent);
  const { text: thinks } = useAgentThinks(agent);
  const nameOf = (id: string) => dir.memberById.get(id)?.name;
  const roleName = (id: string) => roles?.find((r) => r.id === id)?.name;
  const g = agentGrammar(agent.name);
  const person = agent.ownerUserId ? nameOf(agent.ownerUserId) : undefined;
  return (
    <>
      <Part headless>
        <GroupedList moves>
          {owner ? <GroupedRow key="owner" {...owner} /> : null}
          <GroupedRow
            key="audience"
            icon="members"
            label={t("audience.section")}
            value={audienceSummary(t, agent, nameOf, roleName)}
            wholeValue
          />
          {detail ? (
            <GroupedRow
              key="editors"
              icon="pen"
              label={t("editors.section")}
              value={editorsSummary(t, { ...agent, editors: detail.editors }, nameOf, roleName)}
              wholeValue
            />
          ) : null}
          {detail ? (
            <GroupedRow
              key="made"
              icon="calendar"
              label={t("agentPage.facts.created", g)}
              value={createdText(t, locale, detail, nameOf)}
              wholeValue
            />
          ) : null}
          {detail ? (
            <GroupedRow
              key="channels"
              icon="hash"
              label={t("agentPage.overview.where", g)}
              value={
                detail.channels.length
                  ? detail.channels.map((c) => `#${c.name}`).join(", ")
                  : t("agentPage.overview.noChannels", { handle: agent.handle })
              }
              wholeValue
            />
          ) : null}
        </GroupedList>
      </Part>
      {detail ? (
        <Part>
          <GroupedHeader>{usageTitle(t, locale)}</GroupedHeader>
          <GroupedList>
            {agentUsageFacts(t, locale, detail, thinks).map((f) => (
              <GroupedRow key={f.key} label={f.label} value={f.value} />
            ))}
          </GroupedList>
        </Part>
      ) : null}
      <Part>
        <GroupedHeader>{t("agentPage.facts.title", g)}</GroupedHeader>
        <GroupedList>
          <GroupedRow icon="lock" label={lockedText(t, agent, person)} labelLines={0} />
        </GroupedList>
      </Part>
    </>
  );
}
