import { type BillingFrom, useApi } from "@agenteschat/client";
import type { PlanPeriod } from "@agenteschat/client/lib/billing";
import { Button, type ButtonProps } from "@agenteschat/ui";
import { useMutation } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { navigateAway } from "@/lib/navigate";
import { useToast } from "@/lib/toast";

/**
 * Mints the workspace's billing link and leaves for it (ADR 0079), saying `billing.failed` when it can't. The link
 * goes nowhere but the address bar: it opens once and lasts minutes. The billing service sends the person back to
 * the page they opened it from, and opens its pages in the app's theme (`withTheme`). `period`: the one `plan` was
 * offered on, outside the signed token like the theme, for its Checkout to open on. `page`: the billing service's own
 * page to open, out there too: one that doesn't know it opens where it always does.
 */
export function useOpenBilling(
  orgId: string,
  from: BillingFrom,
  plan?: string,
  beside: { period?: PlanPeriod; page?: "cancel" } = {},
) {
  const { t } = useTranslation();
  const api = useApi();
  const toast = useToast();
  const here = useRouterState({ select: (s) => s.location.pathname });
  return useMutation({
    mutationFn: () => api.orgs.billingLink(orgId, from, here, plan),
    onSuccess: ({ url }) => navigateAway(withAsked(withTheme(url), beside)),
    onError: () => toast.show(t("billing.failed"), "error"),
    meta: { silent: true },
  });
}

/**
 * The link with the theme the app is drawn in now (`theme=light|dark`), for the billing service's pages to open in
 * instead of the system's. A look, never a claim: it rides outside the signed token, and a link without it still opens.
 */
export function withTheme(url: string) {
  const theme = document.documentElement.dataset.theme;
  if (theme !== "light" && theme !== "dark") return url;
  const link = new URL(url);
  link.searchParams.set("theme", theme);
  return link.href;
}

function withAsked(url: string, asked: Record<string, string | undefined>) {
  const link = new URL(url);
  for (const [name, value] of Object.entries(asked)) if (value) link.searchParams.set(name, value);
  return link.href;
}

/**
 * Opens the workspace's plan and billing on the billing service, signed in, minted on the click; `plan` straight to
 * that plan's Checkout.
 */
export function BillingLinkButton({
  orgId,
  from,
  plan,
  children,
  ...button
}: { orgId: string; from: BillingFrom; plan?: string } & Omit<ButtonProps, "onClick" | "loading">) {
  const open = useOpenBilling(orgId, from, plan);
  return (
    <Button {...button} loading={open.isPending} onClick={() => open.mutate()}>
      {children}
    </Button>
  );
}
