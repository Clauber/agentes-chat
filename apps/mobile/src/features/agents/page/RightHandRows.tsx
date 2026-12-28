import { type Agent, useAiStatus, useModelLabel } from "@agenteschat/client";
import { seesDetails } from "@agenteschat/client/lib/audience";
import { apiModelName, autoMakerOf } from "@agenteschat/client/lib/providers";
import { tellsNameStory } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, ProviderLogo } from "@/ui";
import { RightHandMine } from "../../right-hand/SettingsScreen";
import { useOrgId } from "../../shared/hooks";
import { useAgentProfileSectionRows } from "../AgentAccessExtras";
import { modelRow } from "../logic";
import { useAgentEmailRow } from "../useAgentEmailRow";
import { openAgentView } from "../view-link";
import { Part } from "./Part";

/**
 * What only the right hand's page says (ADR 0137): the person's own AI for it, then how it works, its model and what
 * it keeps for whoever looks, theirs to see and take back.
 */
export function RightHandRows({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const modelLabel = useModelLabel();
  const maker = autoMakerOf(useAiStatus(useOrgId()).data, agent.id);
  const email = useAgentEmailRow(agent);
  const sectionRows = useAgentProfileSectionRows(agent);
  const how = t("rightHand.profile.how");
  const permissions = t("rightHand.profile.permissions");
  return (
    <>
      <Part>
        <GroupedHeader>{t("rightHand.settings.mine")}</GroupedHeader>
        <RightHandMine agent={agent} />
      </Part>
      {seesDetails(agent) ? (
        <Part headless>
          <GroupedList moves>
            {sectionRows.map(({ key, ...row }) => (
              <GroupedRow key={key} {...row} />
            ))}
            <GroupedRow
              key="access"
              icon="key"
              label={t("agentPage.tabs.access")}
              chevron
              onPress={() => openAgentView(agent.id, "access")}
            />
          </GroupedList>
        </Part>
      ) : null}
      <Part>
        <GroupedHeader
          {...(tellsNameStory(agent)
            ? { hint: { name: t("common.about", { label: how }), text: t("rightHand.profile.nameStory") } }
            : {})}
        >
          {how}
        </GroupedHeader>
        <GroupedList>
          <GroupedRow
            icon="shield"
            label={permissions}
            hint={{ name: t("common.about", { label: permissions }), text: t("rightHand.profile.apps") }}
          />
          <GroupedRow icon="lock" label={t("rightHand.profile.private")} />
          <GroupedRow icon="hash" label={t("rightHand.profile.channels")} />
          <GroupedRow
            {...(agent.brain?.maker
              ? { logo: <ProviderLogo id={agent.brain.maker} size="row" /> }
              : { icon: "sparkle" as const })}
            label={t("rightHand.profile.model")}
            {...modelRow(t, agent.brain, apiModelName(t, agent.model, modelLabel(agent.model) ?? undefined, maker))}
          />
          {email ? <GroupedRow {...email} /> : null}
          <GroupedRow
            icon="brain"
            label={t("agentPage.tabs.memory")}
            chevron
            onPress={() => openAgentView(agent.id, "memory")}
          />
        </GroupedList>
        <GroupedFooter>{t("rightHand.profile.shared")}</GroupedFooter>
      </Part>
    </>
  );
}
