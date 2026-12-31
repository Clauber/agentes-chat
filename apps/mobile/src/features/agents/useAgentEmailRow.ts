import type { Agent } from "@agenteschat/client";
import { shownEmailState } from "@agenteschat/client/lib/agent-email";
import { editsAgent } from "@agenteschat/client/lib/audience";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import type { GroupedRowProps } from "@/ui";
import { usePlanHold } from "../ai/parts";
import { openAgentEmail, useCopyAddress } from "./AgentEmailScreen";

/**
 * The row of an agent's own email address (ADR 0333), to copy; whoever edits the agent opens its email from it. One
 * that doesn't work says why in its address's place, to them alone: null to the rest.
 */
export function useAgentEmailRow(agent: Agent | undefined): GroupedRowProps | null {
  const { t } = useTranslation();
  const copy = useCopyAddress();
  const { orgId, org } = useOrg();
  const held = usePlanHold(orgId, org) !== null;
  if (!agent?.email) return null;
  const { address, state } = agent.email;
  const works = state === "on";
  const opens = editsAgent(agent);
  if (!works && !opens) return null;
  return {
    icon: "mail",
    label: t("agentPage.tabs.email"),
    // Under its name, whole: beside it, one address fit there and the next one didn't.
    sub: works ? address : t(`agentEmail.state.${shownEmailState(state, held)}`),
    subLines: 0,
    ...(works ? { buttons: [{ icon: "copy", label: t("agentEmail.copy"), onPress: () => copy(address) }] } : {}),
    ...(opens ? { chevron: true, onPress: () => openAgentEmail(agent.id) } : {}),
  };
}
