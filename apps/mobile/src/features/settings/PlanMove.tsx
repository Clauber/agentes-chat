import { keys, type PlanMove, useAuthConfig, useBillingAnswer, useMe } from "@agenteschat/client";
import { ANY_RENEWAL, billingHoldOf, planDay, planFactsOf } from "@agenteschat/client/lib/billing";
import { errorText } from "@agenteschat/client/lib/errors";
import { joinSentences, keepWhole } from "@agenteschat/client/lib/format";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { planPriceShowsHere } from "@/lib/store";
import { Button, GroupedList, GroupedRow, useToast, WordsBones } from "@/ui";
import { ROW_SMALL } from "@/ui/Grouped";
import { useRefetchOnReturn } from "../shared/hooks";
import { Gap } from "./parts";

/**
 * What becomes of a workspace's plan when it is deleted (ADR 0079), as the web says it: null with no plan. `mine`: this
 * person pays for it, else it stays with whoever does. `loading`: the billing service hasn't answered, and these are
 * the facts whose words take the most room. Read again back in the app. `stays`: the words say that the plan goes on,
 * which the deletion's request then says too (`planStays`). `price` and `onWeb` are all that names a price and the
 * website, in words only since the stores allow no way to a page that takes a payment: without them the rest stands.
 */
export function usePlanKept(orgId: string) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const billed = Boolean(useAuthConfig().data?.billingUrl);
  const org = useMe().data?.organizations.find((o) => o.id === orgId);
  const { answer, loading } = useBillingAnswer(orgId, i18n.language, org?.paysPlan === true);
  useRefetchOnReturn(useCallback(() => qc.invalidateQueries({ queryKey: keys.limits(orgId) }), [qc, orgId]));
  if (!billed || !org || billingHoldOf(org.standing) !== null) return null;
  const facts = loading ? ANY_RENEWAL : planFactsOf(answer);
  const day = facts?.ends ?? facts?.next?.on;
  const late = facts?.late !== undefined;
  return {
    mine: org.paysPlan === true,
    loading,
    stays: !org.paysPlan || (!loading && !late),
    late,
    renews: !facts?.ends,
    date: day && keepWhole(planDay(i18n.language, day)),
    price: planPriceShowsHere() ? facts?.next?.amount : undefined,
    onWeb: t("mobile.settings.plan.onWeb"),
  };
}
export type PlanKept = NonNullable<ReturnType<typeof usePlanKept>>;

/** Its payer's words where the workspace is deleted. `moves`: a button under them moves the plan. */
function keptWords(t: TFunction, { late, renews, date, price, onWeb }: PlanKept, moves: boolean) {
  if (late) return t(moves ? "mobile.settings.plan.lateMove" : "mobile.settings.plan.late");
  if (!date) return joinSentences(t, t("mobile.settings.plan.unknown"), onWeb);
  if (!renews) return t("mobile.settings.plan.ends", { date });
  const line = price
    ? t("mobile.settings.plan.renews", { date, price })
    : t("mobile.settings.plan.renewsThen", { date });
  return joinSentences(t, line, onWeb);
}

/**
 * The same in one thought, on top of the conversations. `justDeleted`: a payment that failed had failed before the
 * deletion, which then ends the plan.
 */
export function keptInShort(t: TFunction, { late, renews, date, onWeb }: PlanKept, justDeleted: boolean) {
  if (late) return t(justDeleted ? "planMove.late" : "mobile.settings.plan.short.late");
  if (!date) return joinSentences(t, t("mobile.settings.plan.short.unknown"), onWeb);
  if (!renews) return t("mobile.settings.plan.short.ends", { date });
  return joinSentences(t, t("mobile.settings.plan.short.renews", { date }), onWeb);
}

/**
 * The plan on the page that deletes a workspace: for its payer its name at once, its words once they are known, what
 * moving it takes along behind the ⓘ, and a button per workspace it can go to; once asked, where it is going.
 */
export function PlanMoveSection({ plan, kept }: { plan: PlanMove; kept: PlanKept | null }) {
  const { t } = useTranslation();
  if (!kept) return null;
  const moves = plan.targets.length > 0 && !plan.movedTo;
  const name = t("mobile.settings.plan.name");
  const words = keptWords(t, kept, moves);
  return (
    <>
      <Gap />
      <GroupedList>
        {plan.movedTo || !kept.mine ? (
          <GroupedRow
            key="plan"
            icon="wallet"
            label={plan.movedTo ? t("planMove.moving", { name: plan.movedTo }) : t("deleteOrg.plan")}
            labelLines={0}
          />
        ) : kept.loading ? (
          <GroupedRow
            key="plan"
            icon="wallet"
            label={name}
            below={<WordsBones variant={ROW_SMALL.variant}>{words}</WordsBones>}
          />
        ) : (
          <GroupedRow
            key="plan"
            icon="wallet"
            label={name}
            belowText={words}
            subLines={0}
            hint={kept.late ? undefined : { name: t("common.about", { label: name }), text: t("planMove.how") }}
          />
        )}
      </GroupedList>
      {moves ? (
        <View style={styles.moves}>
          <PlanMoveButtons plan={plan} />
        </View>
      ) : null}
    </>
  );
}

/**
 * A button per workspace the plan can go to: the one asked busy, every one disabled meanwhile, a refusal as a toast.
 * `disabled`: whether it can still go isn't known yet.
 */
export function PlanMoveButtons({ plan, size, disabled }: { plan: PlanMove; size?: "sm"; disabled?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { move } = plan;
  return plan.targets.map((to) => (
    <Button
      key={to.id}
      variant="secondary"
      size={size}
      wide
      wrap
      label={t("mobile.settings.plan.move", { name: to.name })}
      loading={move.isPending && move.variables === to.id}
      disabled={disabled || move.isPending}
      onPress={() => plan.start(to, (error) => toast({ title: errorText(t, error), icon: "x" }))}
    />
  ));
}

const styles = StyleSheet.create({
  moves: { gap: 8, paddingTop: 12 },
});
