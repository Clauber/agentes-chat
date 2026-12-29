import { type Dashboard, useDecideDashboardProposal } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { Button, DecisionRow, Text, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useOrgId, useSince } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { WaitingCard } from "../shared/WaitingCard";
import { useAgentLook, useCustomRoles } from "./hooks";
import { roleNamesOf } from "./logic";

/**
 * An agent asks to show its board to more people (ADR 0135 §11), over the board's widgets: the question, why it asks,
 * and the two answers. Only for the person it asked, who may also answer in the Inbox. Publishing shows it to the
 * workspace, or to the roles it named.
 */
export function BoardProposal({ board }: { board: Dashboard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const since = useSince();
  const roles = useCustomRoles();
  const decide = useDecideDashboardProposal(useOrgId());
  const p = board.proposal;
  const { name } = useAgentLook(p?.agentId);
  if (!p?.canDecide) return null;
  const named = p.audience === "roles" ? roleNamesOf(p.roleIds, roles).join(", ") : "";
  const send = (decision: "publish" | "keep") =>
    void decide.mutateAsync({ dashboardId: board.id, decision }).then(() => {
      successHaptic();
      toast({
        title: t(decision === "publish" ? "dashboards.proposal.published" : "dashboards.proposal.kept", {
          title: board.title,
        }),
        icon: "check",
      });
    }, failed);
  return (
    <WaitingCard
      agentId={p.agentId}
      name={name || t("channel.unknownAgent")}
      from={since(p.at)}
      title={named ? t("mobile.dashboards.publish.roles", { roles: named }) : t("mobile.dashboards.publish.workspace")}
      titleLines={0}
      decision={
        <DecisionRow
          main={
            <Button
              variant="primary"
              size="ask"
              wide
              label={t(named ? "mobile.dashboards.publish.show" : "mobile.dashboards.publish.act")}
              disabled={decide.isPending}
              onPress={() => send("publish")}
            />
          }
          other={
            <Button
              variant="secondary"
              size="ask"
              wide
              label={t("dashboards.proposal.keep")}
              disabled={decide.isPending}
              onPress={() => send("keep")}
            />
          }
        />
      }
    >
      <Text variant="small" tone="muted">
        {p.why || t("mobile.dashboards.publish.now")}
      </Text>
    </WaitingCard>
  );
}
