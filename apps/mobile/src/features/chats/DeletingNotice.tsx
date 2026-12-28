import { type OrgDeletion, type OrgSummary, useClosingMe, usePlanMove, useRestoreWorkspace } from "@agenteschat/client";
import { deletedByText, deletingText, restorable } from "@agenteschat/client/lib/deletion";
import { errorText } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, useToast } from "@/ui";
import { PlanMoveButtons } from "../settings/PlanMove";
import { HomeNotice } from "./HomeNotice";

/**
 * On top of Conversas while the workspace is being deleted (ADR 0088 §7), in the outage notices' style: when it goes
 * and who deleted it, then Restaurar for its owners (the others read that only an owner can). The workspace reads as
 * ever meanwhile and takes no message, which its message boxes say. Nobody hears of a restore, so `GET /me` is asked
 * again: a restore takes the notice away, and once it's gone for good it leaves the list.
 */
export function DeletingNotice() {
  const { org } = useOrg();
  return org?.deletion ? <Deleting org={org} deletion={org.deletion} /> : null;
}

function Deleting({ org, deletion }: { org: OrgSummary; deletion: OrgDeletion }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const restore = useRestoreWorkspace(org.id);
  const plan = usePlanMove(org.id);
  const me = useClosingMe().data;
  const owner = restorable(org);
  const due = !!deletion.dueAt && Date.parse(deletion.dueAt) > Date.now();
  const moves = due && plan.targets.length > 0 && !plan.movedTo;
  const title = deletingText(t, i18n.language, org.name, deletion);
  const sub = [
    deletedByText(t, i18n.language, deletion, me?.user.id),
    due && !owner ? t("deleting.membersOnly") : null,
    moves ? t("common.joinSentences", { a: t("planMove.deleting"), b: t("planMove.how") }) : null,
    plan.movedTo ? t("planMove.moving", { name: plan.movedTo }) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <HomeNotice icon="trash" waiting title={title} sub={sub}>
      {moves ? <PlanMoveButtons plan={plan} size="sm" /> : null}
      {owner ? (
        <Button
          variant="primary"
          size="sm"
          wide
          label={t("deleting.restore")}
          loading={restore.isPending}
          disabled={restore.isPending}
          onPress={() =>
            restore.mutate(undefined, {
              onSuccess: () => toast({ title: t("deleting.restored", { name: org.name }) }),
              onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
            })
          }
        />
      ) : null}
    </HomeNotice>
  );
}
