import { type Agent, useAiStatus, useModels } from "@agenteschat/client";
import { agentThinks } from "@agenteschat/client/lib/brain";
import { useTranslation } from "react-i18next";
import { useDirectory, useOrgId } from "../shared/hooks";

/**
 * What thinks for an agent, in one line with its maker's mark: on a plan, the model by the plan that pays for it
 * ("Sonnet pelo plano do Claude"), its computer only where that tells two agents apart.
 */
export function useAgentThinks(agent: Agent) {
  const { t } = useTranslation();
  const { agents } = useDirectory();
  const models = useModels().data?.models;
  const status = useAiStatus(useOrgId()).data;
  return agentThinks(t, agent, { agents, models: models ?? [], ...(status ? { status } : {}) });
}
