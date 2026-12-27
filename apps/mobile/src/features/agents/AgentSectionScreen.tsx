import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { useColors, useDirectory } from "../shared/hooks";
import { SheetHostProvider } from "../shared/SheetHost";
import { AgentGateScreen } from "./AgentAccessExtras";
import { AgentChannelsScreen } from "./AgentChannelsScreen";
import { AgentFilesView } from "./AgentFilesView";
import { AgentInstructionsView } from "./AgentInstructionsView";
import { AgentProfileScreen } from "./AgentProfileScreen";
import { AgentRoutinesView } from "./AgentRoutinesView";
import { AgentSkillsView } from "./AgentSkillsView";
import { type AgentSectionView, agentAccessGate } from "./sections";

export function AgentSectionScreen({ id, view }: { id: string; view: AgentSectionView }) {
  const { t } = useTranslation();
  const c = useColors();
  const gate = agentAccessGate(useDirectory().anyAgent(id));

  if (gate.kind === "missing" || gate.kind === "hidden") {
    return <AgentGateScreen title="" icon="agent" message={t("agent.notFound")} bg={c.bg} />;
  }
  if (gate.kind === "former") {
    return <AgentGateScreen title={gate.name} icon="agent" message={t("profile.former")} bg={c.bg} />;
  }
  if (gate.kind === "denied") {
    return (
      <AgentGateScreen
        title={gate.agent.name}
        icon="lock"
        message={t("profile.detailsHidden", agentGrammar(gate.agent.name))}
        bg={c.bg}
      />
    );
  }

  const { agent } = gate;
  if (view === "access" || view === "memory" || view === "did") {
    return <AgentProfileScreen id={id} view={view} />;
  }

  return (
    <SheetHostProvider>
      {view === "instructions" ? (
        <AgentInstructionsView agent={agent} />
      ) : view === "routines" ? (
        <AgentRoutinesView agent={agent} />
      ) : view === "skills" ? (
        <AgentSkillsView agent={agent} />
      ) : view === "files" ? (
        <AgentFilesView agent={agent} />
      ) : (
        <AgentChannelsScreen agent={agent} />
      )}
    </SheetHostProvider>
  );
}
