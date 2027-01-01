import { type OrgDeletion, type OrgSummary, useClosingMe, usePlanMove, useRestoreWorkspace } from "@agenteschat/client";
import { deletedByText, deletingText, restorable } from "@agenteschat/client/lib/deletion";
import { errorText } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, useToast } from "@/ui";
import { keptInShort, PlanMoveButtons, usePlanKept } from "../settings/PlanMove";
import { HomeNotice } from "./HomeNotice";

/**
 * How long a plan whose payment had failed may still show after the deletion that ends it, which the billing service
 * does within minutes. One seen late past that failed later: it is still tried, and still moves.
 */
const ENDS_WITHIN_MS = 10 * 60_000;

/**
 * On top of Conversas while the workspace is being deleted (ADR 0088 §7), in the outage notices' style: when it goes
 * and who deleted it, then Restaurar for its owners (the others read that only an owner can). The workspace reads as
 * ever meanwhile and takes no message, which its message boxes say. Its plan's payer reads in one thought what becomes
 * of it, and may move it. Nobody hears of a restore, so `GET /me` is asked again: a restore takes the notice away, and
 * once it's gone for good it leaves the list.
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
  const kept = usePlanKept(org.id);
  const me = useClosingMe().data;
  const owner = restorable(org);
  const due = !!deletion.dueAt && Date.parse(deletion.dueAt) > Date.now();
  // Just deleted, only a plan known to be paid for is offered: a move of one that ended is refused after the app said
  // that it is on its way.
  const justDeleted = Date.now() - Date.parse(deletion.requestedAt ?? "") < ENDS_WITHIN_MS;
  const mayHaveEnded = justDeleted && kept !== null && (kept.late || !kept.date);
  const moves = due && plan.targets.length > 0 && !plan.movedTo && !mayHaveEnded;
  const title = deletingText(t, i18n.language, org.name, deletion);
  const sub = [deletedByText(t, i18n.language, deletion, me?.user.id), due && !owner ? t("deleting.membersOnly") : null]
    .filter(Boolean)
    .join(" ");
  const more = plan.movedTo
    ? { words: t("planMove.moving", { name: plan.movedTo }), loading: false }
    : due && kept?.mine
      ? { words: keptInShort(t, kept, justDeleted), loading: kept.loading }
      : null;
  return (
    <HomeNotice icon="trash" waiting title={title} sub={sub} more={more}>
      {moves ? <PlanMoveButtons plan={plan} size="sm" disabled={justDeleted && kept?.loading} /> : null}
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
