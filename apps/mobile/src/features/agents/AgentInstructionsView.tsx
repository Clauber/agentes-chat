import { type Agent, useAgentDetail } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GROUPED_ROW, GroupedFooter, GroupedList, SCREEN_X } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { MessageText } from "../chat/MessageText";
import { useOrgId, useOwnsAgent } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { openAgentEdit } from "./AgentEditScreen";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { canEditInstructions, isRefused } from "./sections";

export function AgentInstructionsView({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const owns = useOwnsAgent();
  const detail = useAgentDetail(orgId, agent.id);
  const g = agentGrammar(agent.name);
  const canEdit = canEditInstructions(agent, { owner: owns(agent) });
  const body = (agent.instructions || detail.data?.instructions || "").trim();
  const edit = () => openAgentEdit(agent.id);

  if (detail.isError && !body && isRefused(detail.error)) {
    return (
      <PushedLargeTitle title={t("agentPage.tabs.instructions")} grouped>
        <View style={styles.page}>
          <AgentIdentityBar agent={agent} />
          <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", g)} />
        </View>
      </PushedLargeTitle>
    );
  }

  return (
    <PushedLargeTitle
      title={t("agentPage.tabs.instructions")}
      grouped
      {...(canEdit ? { action: { label: t("agent.edit"), opens: true, onPress: edit } } : {})}
    >
      <View style={styles.page}>
        <AgentIdentityBar agent={agent} />
        {body ? (
          <GroupedList>
            <View style={styles.body}>
              <MessageText body={body} />
            </View>
          </GroupedList>
        ) : (
          <EmptyState
            size="panel"
            icon="doc"
            title={t("agent.noInstructions", g)}
            {...(canEdit ? { action: <Button variant="primary" label={t("agent.edit")} onPress={edit} /> } : {})}
          />
        )}
        {!canEdit ? <GroupedFooter>{t("mobile.agentEdit.adminsOnly")}</GroupedFooter> : null}
      </View>
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: SCREEN_X,
    paddingTop: SPACE[2],
  },
  body: {
    paddingHorizontal: GROUPED_ROW.padX,
    paddingVertical: SPACE[3],
  },
});
