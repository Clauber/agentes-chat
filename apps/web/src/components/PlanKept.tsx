import { useBillingAnswer, useMe } from "@agenteschat/client";
import { planFactsOf } from "@agenteschat/client/lib/billing";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { useOpenBilling } from "@/components/BillingLinkButton";
import { PlanKeptLines } from "@/components/Standing";

/**
 * What becomes of the plan of a workspace being deleted, to whoever pays for it: `keptPlan`'s words, and while it
 * renews, the way to the billing page's cancel, which comes back here. Both take managing billing: a payer who no
 * longer does reads the words without them. Unseen, its room kept, until it is known.
 */
export function PlanKept({ orgId }: { orgId: string }) {
  const { i18n } = useTranslation();
  const manages = can(
    useMe().data?.organizations.find((o) => o.id === orgId),
    "manage_billing",
  );
  const { answer, loading } = useBillingAnswer(orgId, i18n.language, manages);
  const cancel = useOpenBilling(orgId, "settings", undefined, { page: "cancel" });
  return <PlanKeptLines plan={loading ? undefined : planFactsOf(answer)} manages={manages} cancel={cancel} />;
}
