import { meQuery, type OrgSummary, useApi } from "@agenteschat/client";
import { sparePlanText } from "@agenteschat/client/lib/billing";
import { Icon } from "@agenteschat/ui";
import { useQuery } from "@tanstack/react-query";
import { type ComponentProps, cloneElement, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { BillingLinkButton } from "@/components/BillingLinkButton";
import { HoldLifting, PAID_POLL_MS, UNSEEN } from "@/components/Standing";
import { useSparePlan } from "@/lib/plan-offer";

/**
 * The hold's banner of a workspace with no plan in force (`children`, null where it says nothing), or in its place, to
 * whoever manages billing here and already paid for a plan no workspace uses (ADR 0079), that plan and the way to use
 * it, after what happened here (`ended`) when a plan ended. Once a plan is in force, that it starts, until the hold
 * lifts. The banner waits unseen for the billing service's answer, its room kept: its words never change under the
 * person.
 */
export function SparePlanFirst({
  org,
  ended,
  children,
}: {
  org: OrgSummary;
  ended?: string;
  children: ReactElement<ComponentProps<"section">> | null;
}) {
  const { t, i18n } = useTranslation();
  const { plan, starting, loading } = useSparePlan(org.id, i18n.language, true);
  useQuery({ ...meQuery(useApi()), refetchInterval: starting ? PAID_POLL_MS : false });
  if (starting) return <HoldLifting>{t("sparePlan.on", { name: starting })}</HoldLifting>;
  if (loading) return children && cloneElement(children, UNSEEN);
  if (!plan || !children) return children;
  const { title, text } = sparePlanText(t, i18n.language, plan);
  return (
    <section className="outages" aria-label={t("standing.label")}>
      <div className="outage hold-banner" role="status">
        {ended && <Icon name="pause" size={20} className="outage__icon" />}
        <span className="outage__text">
          {ended && <b>{ended}</b>}
          <b>{title}</b>
          <span>{text}</span>
        </span>
        <span className="outage__acts">
          <BillingLinkButton orgId={org.id} from="hold" size="sm" variant="primary">
            {t("sparePlan.use")}
          </BillingLinkButton>
        </span>
      </div>
    </section>
  );
}
