import { useDecideApprovals } from "@agenteschat/client";
import type { approveAllByAgent } from "@agenteschat/client/lib/approval-card";
import { useTranslation } from "react-i18next";
import { confirmAction } from "@/ui";
import { useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { WaitingCard } from "../shared/WaitingCard";
import { ApprovalDecision } from "./ApprovalDecision";
import { approvalRisk } from "./logic";
import { decisionHaptic } from "./parts";

/**
 * "Approve all" / "Refuse all" of one agent, over its requests' own cards, as the web's inbox: how many and whose, then
 * the two keys, which decide exactly the ones one tap may (`approveAllByAgent`). Held when any of them is high risk,
 * and refusing asks first. Each request's own card says how it went.
 */
export function AllOfAgent({ group }: { group: ReturnType<typeof approveAllByAgent>[number] }) {
  const { t } = useTranslation();
  const decide = useDecideApprovals(useOrgId());
  const failed = useErrorToast();
  const { agentId, items, ids } = group;
  const name = useDirectory().agentById.get(agentId)?.name ?? t("channel.unknownAgent");
  const head = t("approval.byAgent.head", { count: ids.length, name });
  const go = (decision: "approve" | "refuse") => {
    decisionHaptic(decision);
    // Not `mutate`'s own callback: the card is gone as soon as they are decided, and a failure must still say so.
    decide.mutateAsync({ ids, decision }).catch(failed);
  };
  return (
    <WaitingCard
      agentId={agentId}
      name={head}
      decision={
        <ApprovalDecision
          high={items.some((a) => ids.includes(a.id) && approvalRisk(a) === "high")}
          label={t("approval.byAgent.approve")}
          refuseLabel={t("approval.byAgent.refuse")}
          onApprove={() => go("approve")}
          onRefuse={() =>
            confirmAction({ title: head, action: t("approval.byAgent.refuse"), onConfirm: () => go("refuse") })
          }
          disabled={decide.isPending}
        />
      }
    />
  );
}
