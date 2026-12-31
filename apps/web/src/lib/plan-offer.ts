import { readBilling, useAuthConfig, useBillingAnswer } from "@agenteschat/client";
import {
  openingOfferOf,
  type PlanChoice,
  planFactsOf,
  planOfferOf,
  sparePlanOf,
} from "@agenteschat/client/lib/billing";
import { useQuery } from "@tanstack/react-query";

/**
 * The plan the onboarding offers (or the one `key` names, a paid return's), read by the browser from the billing service's public plan list in the person's
 * language: this server never names a plan nor a price (ADR 0079 §6). `offer` is null without a billing service, and
 * when the list can't be read in time: the onboarding then names no plan. `loading` while the list is on its way.
 * `alone`: a personal workspace, offered the plan for one person. `choice`: the plan picked before signing up, which the
 * onboarding opens on (`openingOfferOf`).
 */
export function usePlanOffer(
  locale: string,
  {
    key,
    alone = false,
    choice = null,
    enabled = true,
  }: { key?: string; alone?: boolean; choice?: PlanChoice | null; enabled?: boolean } = {},
) {
  const billingUrl = useAuthConfig().data?.billingUrl ?? null;
  const plans = useQuery({
    queryKey: ["planOffer", billingUrl, locale],
    queryFn: () => readBilling(`${billingUrl?.replace(/\/+$/, "")}/plans.json?locale=${encodeURIComponent(locale)}`),
    select: (json: unknown) => (key ? planOfferOf(json, key) : openingOfferOf(json, choice, alone)),
    enabled: billingUrl !== null && enabled,
    retry: 0,
    staleTime: 10 * 60_000,
  });
  // Not asked for: no plan, even from the list another caller already read.
  return { offer: enabled ? (plans.data ?? null) : null, loading: plans.isLoading };
}

/**
 * A plan the person already paid for that this workspace, held with none in force, can use (`sparePlanOf`), by the name
 * the plan list gives it: null without one, or with no name to say. `starting`: the billing service already names a plan
 * in force here (that one, once used), so the hold lifts on its next pass.
 */
export function useSparePlan(orgId: string | null, locale: string, enabled: boolean) {
  const { answer, loading } = useBillingAnswer(orgId, locale, enabled);
  const spare = sparePlanOf(answer);
  const list = usePlanOffer(locale, { key: spare?.key, enabled: spare !== null });
  const plan = spare && list.offer ? { ...spare, name: list.offer.name } : null;
  const starting = planFactsOf(answer)?.name ?? null;
  return { plan, starting, loading: loading || (spare !== null && list.loading) };
}
