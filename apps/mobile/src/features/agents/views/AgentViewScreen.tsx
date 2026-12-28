import { routinesQuery, useApi } from "@agenteschat/client";
import { createsRoutinesFor, seesDetails } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, SCREEN_X } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { VoiceSection } from "../../calls/VoiceSection";
import { useDirectory, useOrgId } from "../../shared/hooks";
import { PaperScreen } from "../../shared/PaperScreen";
import { AgentGate } from "../AgentGate";
import { isRefused } from "../sections";
import type { AgentView } from "../view-link";
import { AccessView } from "./AccessView";
import { AgentChannelsView } from "./AgentChannelsView";
import { AgentFilesView } from "./AgentFilesView";
import { AgentRoutinesView, openNewAgentRoutine } from "./AgentRoutinesView";
import { AgentSkillsView } from "./AgentSkillsView";
import { DidView } from "./DidView";
import { MemoryView } from "./MemoryView";

/** One part of an agent on its own pushed screen (`openAgentView`), with the large title of the app's pushed lists. */
export function AgentViewScreen({ id, view }: { id: string; view: AgentView }) {
  const { t } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const dir = useDirectory();
  const agent = dir.agentById.get(id);
  const name = dir.anyAgent(id)?.name ?? "";
  const title = {
    access: t("agentPage.tabs.access"),
    memory: t("agentPage.tabs.memory"),
    did: t("mobile.intentAgents.did.title", agentGrammar(name)),
    voice: t("mobile.phoneCall.voice.title"),
    routines: t("routines.title"),
    skills: t("agentPage.tabs.skills"),
    files: t("agentPage.tabs.files"),
    channels: t("newAgent.channels"),
  }[view];
  const routines = useQuery({
    ...routinesQuery(api, orgId),
    enabled: Boolean(view === "routines" && agent && seesDetails(agent) && orgId),
  });
  const routinesRefused = routines.isError && isRefused(routines.error);
  const actions =
    view === "routines" && agent && createsRoutinesFor(agent) && !routinesRefused
      ? [
          {
            icon: "plus" as const,
            sf: "plus" as const,
            label: t("routines.new"),
            onPress: () => openNewAgentRoutine(agent.id),
          },
        ]
      : undefined;
  const blockedRightHand = view === "channels" && Boolean(agent && isRightHand(agent));
  const edgeToEdge = view === "files";

  return (
    <AgentGate id={id} detailsOnly title={title}>
      <PaperScreen title={title} actions={actions}>
        <View style={edgeToEdge ? styles.edge : styles.page}>
          {blockedRightHand ? (
            <EmptyState size="page" icon="agent" title={t("agent.notFound")} />
          ) : view === "access" ? (
            <AccessView id={id} />
          ) : view === "memory" ? (
            <MemoryView id={id} />
          ) : view === "did" ? (
            <DidView id={id} />
          ) : view === "routines" && agent ? (
            <AgentRoutinesView agent={agent} />
          ) : view === "skills" && agent ? (
            <AgentSkillsView agent={agent} />
          ) : view === "files" && agent ? (
            <AgentFilesView agent={agent} />
          ) : view === "channels" && agent ? (
            <AgentChannelsView agent={agent} />
          ) : agent ? (
            <VoiceSection agent={agent} />
          ) : null}
        </View>
      </PaperScreen>
    </AgentGate>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[2] },
  edge: { paddingTop: SPACE[2] },
});
