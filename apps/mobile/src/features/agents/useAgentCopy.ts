import { type Agent, useDuplicateAgent } from "@agenteschat/client";
import { agentCopyLeft, agentCopyName } from "@agenteschat/client/lib/agent-copy";
import { duplicatesAgent } from "@agenteschat/client/lib/audience";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { roleIdsOf } from "../shared/owner";

/**
 * "Duplicar" in an agent's menus: a new agent set up as this one is, whose page opens for its person to name it. What
 * they may not give it stays out of the copy, and is said.
 */
export function useAgentCopy(): { allowed: (agent: Agent) => boolean; run: (agent: Agent) => void } {
  const { t } = useTranslation();
  const { org } = useOrg();
  const meId = useMeId();
  const { memberById } = useDirectory();
  const toast = useToast();
  const failed = useErrorToast();
  const duplicate = useDuplicateAgent(useOrgId());
  return {
    allowed: (agent) => Boolean(meId) && duplicatesAgent(org, agent, meId ?? "", roleIdsOf(memberById, meId ?? "")),
    run: (agent) => {
      if (duplicate.isPending) return;
      // Not `mutate`'s callbacks: they are dropped with the screen the menu was opened from.
      duplicate.mutateAsync({ agentId: agent.id, name: agentCopyName(t, agent.name) }).then(({ agent: copy, left }) => {
        router.push(`/agent/${copy.id}`);
        const without = agentCopyLeft(t, left);
        if (without) toast({ title: without });
      }, failed);
    },
  };
}
