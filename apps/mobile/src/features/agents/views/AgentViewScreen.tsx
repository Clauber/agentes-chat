import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SCREEN_X } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { VoiceSection } from "../../calls/VoiceSection";
import { useDirectory } from "../../shared/hooks";
import { PaperScreen } from "../../shared/PaperScreen";
import { AgentGate } from "../AgentGate";
import type { AgentView } from "../view-link";
import { AccessView } from "./AccessView";
import { DidView } from "./DidView";
import { MemoryView } from "./MemoryView";

/** One part of an agent on its own pushed screen (`openAgentView`), with the large title of the app's pushed lists. */
export function AgentViewScreen({ id, view }: { id: string; view: AgentView }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const agent = dir.agentById.get(id);
  const name = dir.anyAgent(id)?.name ?? "";
  const title = {
    access: t("agentPage.tabs.access"),
    memory: t("agentPage.tabs.memory"),
    did: t("mobile.intentAgents.did.title", agentGrammar(name)),
    voice: t("mobile.phoneCall.voice.title"),
  }[view];
  return (
    <AgentGate id={id}>
      <PaperScreen title={title}>
        <View style={styles.page}>
          {view === "access" ? (
            <AccessView id={id} />
          ) : view === "memory" ? (
            <MemoryView id={id} />
          ) : view === "did" ? (
            <DidView id={id} />
          ) : agent ? (
            <VoiceSection agent={agent} />
          ) : null}
        </View>
      </PaperScreen>
    </AgentGate>
  );
}

const styles = StyleSheet.create({ page: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[2] } });
