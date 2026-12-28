import { hidesAgentPage } from "@agenteschat/client/lib/agent-facts";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/ui";
import { useDirectory } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";

/** An agent's page or a part of it, where it opens for me; else why it doesn't, under a bar that goes back. */
export function AgentGate({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useTranslation();
  const agent = useDirectory().anyAgent(id);
  // No longer in the team (archived or deleted): its messages name it, it has no page.
  if (agent?.former) return <Closed name={agent.name} why={t("profile.former")} />;
  // A teammate's private agent whose page doesn't open for me: as on the web, and as the server answers its link.
  if (hidesAgentPage(agent)) return <Closed name="" why={t("agent.notFound")} />;
  return <SheetHostProvider>{children}</SheetHostProvider>;
}

const Closed = ({ name, why }: { name: string; why: string }) => (
  <PaperScreen title={name}>
    <EmptyState size="page" icon="agent" title={why} />
  </PaperScreen>
);
