import { keys, useAuthConfig, useBillingAnswer, useMachines, useWorkspaceLimits } from "@agenteschat/client";
import {
  billingHoldOf,
  chargeTaxText,
  heldPlan,
  latePayment,
  nextChargeText,
  planEndText,
  planFactsOf,
  planLine,
} from "@agenteschat/client/lib/billing";
import { billingMeters } from "@agenteschat/client/lib/limits";
import { computerStorage } from "@agenteschat/client/lib/machines";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { planNextHere } from "@/lib/store";
import { useOrg } from "@/providers/org";
import {
  EmptyState,
  GROUPED_ROW,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Notice,
  SkeletonList,
  Text,
  weights,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { LoadFailed } from "../shared/FirstUse";
import { useRefetchOnReturn } from "../shared/hooks";
import { Gap, Meter, SettingsPage } from "./parts";

/**
 * Whether this phone lists Plan and billing: where a billing service runs, for whoever its words tell where the plan is
 * chosen (`planNextKey`): who manages billing, and never on the iPhone.
 */
export function useBillingShown(): boolean {
  const { org } = useOrg();
  return Boolean(useAuthConfig().data?.billingUrl) && planNextHere(org) === "connectAi.billingWeb";
}

/**
 * Settings › Plan and billing (ADR 0079), as the web's: the plan and its next charge (or the day it ends) as the billing
 * service answers them, and people and storage against the plan's limits. A late payment, or the workspace held for its
 * plan, leads the page. Words only: Google Play allows no button nor link to a page that takes a payment, but the
 * website may be named to whoever pays, where the plan, the card and the invoices are.
 */
export function BillingScreen() {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const qc = useQueryClient();
  const shown = useBillingShown();
  const limits = useWorkspaceLimits(orgId, shown);
  const { answer, loading } = useBillingAnswer(orgId, i18n.language, shown);
  const computer = computerStorage(useMachines(orgId, shown).data?.find((m) => m.kind === "managed")?.disk ?? null);
  // The billing service's answer is under the limits' key: both are read again, back in the app (paid by then) too.
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: keys.limits(orgId) }), [qc, orgId]);
  useRefetchOnReturn(refresh);
  const title = t("settings.section.billing");
  if (!shown)
    return (
      <SettingsPage title={title}>
        <EmptyState size="page" icon="wallet" title={t("common.gone")} />
      </SettingsPage>
    );
  if (limits.isPending || loading)
    return (
      <SettingsPage title={title}>
        <SkeletonList rows={4} />
      </SettingsPage>
    );
  const plan = planFactsOf(answer);
  // The phone has no banner over the app: a hold is said here.
  const hold = billingHoldOf(org?.standing);
  const payer = limits.data?.members.payer;
  const said = hold ? heldPlan(t, hold, payer) : latePayment(t, i18n.language, plan, payer);
  const notice = said ? (
    <Notice icon="alert" style={styles.notice}>
      <Text variant="small" tone="ink" style={styles.title}>
        {said.title}
      </Text>
      {said.text ? (
        <Text variant="small" tone="ink2">
          {said.text}
        </Text>
      ) : null}
    </Notice>
  ) : null;
  // The plan alone would pass for the whole page: without people and storage, it says it couldn't be read. A hold or a
  // late payment is known all the same, and still leads.
  if (limits.isError && !limits.data)
    return (
      <SettingsPage title={title}>
        {notice ? <Gap /> : null}
        {notice}
        <LoadFailed size="page" error={limits.error} onRetry={() => void refresh()} />
      </SettingsPage>
    );
  const charge = nextChargeText(t, i18n.language, plan);
  const ends = planEndText(i18n.language, plan);
  // A card, invoices and a plan to cancel are only whoever pays': a plan the team set up has no payer (`membersRoomWay`).
  // An unpaid one names none any more, and on the other holds the notice says where a plan is chosen.
  const managesOnWeb = hold ? hold === "unpaid" && payer?.you !== false : payer?.you === true;
  const meters = limits.data ? billingMeters(t, i18n.language, limits.data, computer?.usedGb ?? null) : [];
  return (
    <SettingsPage title={title} onRefresh={refresh}>
      <Gap />
      {notice}
      {plan ? (
        <>
          <GroupedList>
            <GroupedRow label={t("billing.plan")} value={planLine(t, plan.name, plan.period)} />
            {charge ? (
              <GroupedRow
                label={t("billing.nextCharge")}
                value={charge}
                sub={chargeTaxText(t, plan) ?? undefined}
                subLines={0}
              />
            ) : null}
            {ends ? <GroupedRow label={t("billing.ends")} value={ends} /> : null}
          </GroupedList>
          <Gap />
        </>
      ) : null}
      {meters.length > 0 ? (
        <GroupedList>
          {meters.map((m) => (
            <View key={m.key} style={styles.meter}>
              <View style={styles.words}>
                <Text>{m.name}</Text>
                <Text variant="subhead" tone="muted" style={styles.value}>
                  {m.value}
                </Text>
              </View>
              {m.limit !== null ? <Meter value={m.used} max={m.limit} label={m.name} /> : null}
              {m.note ? (
                <Text variant="footnote" tone="muted">
                  {m.note}
                </Text>
              ) : null}
            </View>
          ))}
        </GroupedList>
      ) : null}
      {managesOnWeb ? <GroupedFooter>{t("billing.onWeb")}</GroupedFooter> : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  meter: { gap: SPACE[2], paddingHorizontal: GROUPED_ROW.padX, paddingVertical: SPACE[3] },
  words: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: SPACE[4] },
  value: { flexShrink: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
  notice: { marginBottom: SPACE[4] },
  title: { fontWeight: weights.semibold },
});
