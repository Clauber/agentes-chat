import { hidesAgentPage } from "@agenteschat/client/lib/agent-facts";
import { seesDetails } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/ui";
import { useDirectory } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { AgentMissing } from "./AgentMissing";

/** An agent's page or a part of it, where it opens for me; else why it doesn't, under a bar that goes back. */
export function AgentGate({
  id,
  detailsOnly = false,
  title = "",
  children,
}: {
  id: string;
  detailsOnly?: boolean;
  title?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const agent = dir.anyAgent(id);
  let body: ReactNode = children;
  if (agent?.former) body = <Closed name={agent.name} why={t("profile.former")} />;
  else if (hidesAgentPage(agent)) body = <Closed name="" why={t("agent.notFound")} />;
  else if (detailsOnly) {
    if (!agent) {
      body = (
        <PaperScreen title={title}>
          <AgentMissing />
        </PaperScreen>
      );
    } else if (!seesDetails(agent)) {
      body = <Closed name={agent.name} icon="lock" why={t("profile.detailsHidden", agentGrammar(agent.name))} />;
    }
  }
  return <SheetHostProvider>{body}</SheetHostProvider>;
}

const Closed = ({ name, why, icon = "agent" }: { name: string; why: string; icon?: "agent" | "lock" }) => (
  <PaperScreen title={name}>
    <EmptyState size="page" icon={icon} title={why} />
  </PaperScreen>
);
