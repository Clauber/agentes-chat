import { useQuery } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import { useAuthConfig } from "./queries";

/** How long the billing service may take: past it the apps go on without its words. */
const BILLING_WAIT_MS = 4000;

/** The billing service's answer at `url`, or null when it has none; it throws when none comes in time. */
export async function readBilling(url: string, init?: RequestInit): Promise<unknown> {
  // Not `AbortSignal.timeout`: the phone's engine may lack it.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), BILLING_WAIT_MS);
  try {
    const res = await fetch(url, { ...init, signal: stop.signal });
    return res.ok ? ((await res.json()) as unknown) : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the billing service answers for this workspace and person, in the person's language: the plan in force
 * (`planFactsOf`), what it takes off each plan (`planDiscountOf`), the decision Checkout's coupon follows, and the plan
 * picked before signing up (`planChoiceOf`). Read at the address this server seals for the workspace
 * (`orgs.billingOffer`, ADR 0079), with the browser's cookies: before its first billing link, the workspace is nobody's
 * referral yet, and only the billing service's own cookies know the link the person came by and the plan they picked.
 * Null without a billing service and for whoever doesn't manage billing (`enabled` false). Under the workspace's
 * limits: what changes those (a new plan) reads this again.
 */
export function useBillingAnswer(orgId: string | null, locale: string, enabled: boolean) {
  const api = useApi();
  const billingUrl = useAuthConfig().data?.billingUrl ?? null;
  const offer = useQuery({
    queryKey: [...keys.limits(orgId ?? ""), "billing", billingUrl, locale],
    queryFn: async () => {
      const url = new URL((await api.orgs.billingOffer(orgId as string)).url);
      url.searchParams.set("locale", locale);
      return readBilling(url.href, { credentials: "include" });
    },
    enabled: billingUrl !== null && orgId !== null && enabled,
    retry: 0,
    staleTime: 10 * 60_000,
  });
  // Read again after no answer came, what is drawn without it stays.
  return { answer: offer.data ?? null, loading: offer.isLoading && !offer.isFetchedAfterMount };
}
