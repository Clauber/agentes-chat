import { useAiStatus } from "@agenteschat/client";
import { type AiWayOut, aiWayOut, aiWayOutLabel } from "@agenteschat/client/lib/ai-way-out";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { useAskAdmin } from "../shared/AdminAsk";
import { useDirectory, useMeId, useOwnerRoles, useOwnsAgent } from "../shared/hooks";
import { ownerNameIn } from "../shared/owner";
import { openAgentAi } from "./AgentAiScreen";
import { openConnectAi } from "./NoAiCard";
import { usePlanHold } from "./parts";

export interface WayOut {
  label: string;
  /** `ask`: someone else's to do. It sends the ask, and is off once sent. */
  to: AiWayOut["to"];
  disabled: boolean;
  onPress: () => void;
}

/**
 * The web's `useAiWayOut`: the one button where an agent stands still for its AI (`aiWayOut`): Sign in again, Connect
 * an AI, Use another AI (its AI's screen), or Ask Ana for whoever may not change it. Null on a billing hold and for an
 * agent this person doesn't have. `from`: the message it answers once connected.
 */
export function useAiWayOut(agentId: string, from?: string): WayOut | null {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useOwnerRoles();
  const owns = useOwnsAgent();
  const status = useAiStatus(orgId).data;
  const held = usePlanHold(orgId, org) !== null;
  const ask = useAskAdmin({ what: "agent_ai", agentId });
  const agent = dir.agentById.get(agentId);
  if (!agent || held) return null;
  const ai = status?.agents.find((a) => a.agentId === agentId);
  const way = aiWayOut(agent, ai, { id: meId, owns: owns(agent) }, org);
  const label = aiWayOutLabel(t, way, agent, ownerNameIn(agent, dir.memberById, roles));
  if (way.to === "ask") return { ...ask, label, to: "ask" };
  const answers = from ? { from } : {};
  return {
    label,
    to: way.to,
    disabled: false,
    onPress: () =>
      way.to === "useAnother"
        ? openAgentAi(agentId)
        : openConnectAi(way.to === "signInAgain" ? { again: way.accountId, ...answers } : { agentId, ...answers }),
  };
}
