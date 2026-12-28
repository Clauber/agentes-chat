import { useAllAgents } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { EmptyState, SkeletonList } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";

/** An agent's page with no agent to show: the list still loading, one that failed, or an agent that is gone. */
export function AgentMissing() {
  const { t } = useTranslation();
  const agents = useAllAgents(useOrgId());
  if (agents.data) return <EmptyState icon="agent" title={t("mobile.agentEdit.missing")} />;
  if (agents.isError) return <LoadFailed error={agents.error} onRetry={() => void agents.refetch()} />;
  return <SkeletonList rows={3} />;
}
