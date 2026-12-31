import { keys, useAuthConfig, useBillingAnswer, useMachines, useWorkspaceLimits } from "@agenteschat/client";
import {
  billingHoldOf,
  chargeTaxText,
  latePayment,
  nextChargeText,
  planEndText,
  planFactsOf,
  planLine,
} from "@agenteschat/client/lib/billing";
import { errorCode, errorText } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import {
  billingMeters,
  membersFull,
  membersFullText,
  membersFullWho,
  membersRoomWay,
  STORAGE_NEAR,
  STORAGE_PARTS,
  storageLevel,
  storageUse,
} from "@agenteschat/client/lib/limits";
import { computerStorage } from "@agenteschat/client/lib/machines";
import { can } from "@agenteschat/client/lib/permissions";
import {
  type ButtonProps,
  Card,
  Meter,
  Notice,
  SettingNote,
  SettingRow,
  SettingRows,
  UsageSwatch,
} from "@agenteschat/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { BillingLinkButton, useOpenBilling } from "@/components/BillingLinkButton";
import { useHoldLifting } from "@/components/HoldPlanButton";
import { LoadingCards } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { UNSEEN } from "@/components/Standing";
import { SupportChatButton, useSupportChat } from "@/components/SupportChat";
import { managedOf } from "@/components/WorkspaceComputer";
import { usePaidPlan } from "@/lib/paid-return";
import { usePlanOffer } from "@/lib/plan-offer";
import { useToast } from "@/lib/toast";

/**
 * A workspace's limits in the web app (ADR 0079): numbers its billing service set, said without a plan, price or
 * currency, with the way to more room for whoever manages the plan.
 */

/** Owners and admins, on a server with a billing service: they get the way to the plan's options. */
export function useBillingAccess() {
  const { org } = useOrg();
  const billingUrl = useAuthConfig().data?.billingUrl;
  return can(org, "manage_billing") && Boolean(billingUrl);
}

/**
 * The way to more room beside a full workspace's words, for whoever manages billing: the support chat when no one pays
 * (a plan the agentes.chat team set up), the plan's upgrade when they pay or the plan is on a billing hold; nothing when
 * someone else pays, or while the plan is here and its hold still lifts.
 */
export function MembersRoomButton({
  onChat,
  ...button
}: { onChat?: () => void } & Pick<ButtonProps, "size" | "variant">) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const way = membersRoomWay(useWorkspaceLimits(org.id).data, org.standing);
  const lifting = useHoldLifting();
  if (way === "team") return <SupportChatButton {...button} onOpen={onChat} />;
  if (way === "ask" || lifting.words) return null;
  return (
    <BillingLinkButton orgId={org.id} from="invite_full" {...button} {...(lifting.loading && UNSEEN)}>
      {t("limits.members.upgrade")}
    </BillingLinkButton>
  );
}

/**
 * No one more fits: who can make room, and how; `onChat` before the support chat opens. Nothing while there is room or
 * no limit.
 */
export function MembersFull({ onChat }: { onChat?: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const limits = useWorkspaceLimits(org.id).data;
  const full = membersFull(limits);
  const billing = useBillingAccess();
  const chat = useSupportChat().chat !== null;
  if (!full) return null;
  return (
    <SettingRow
      title={membersFullText(t, full.members, full.limit)}
      status={membersFullWho(t, limits, billing, org.standing, chat)}
    >
      {billing && <MembersRoomButton size="sm" onChat={onChat} />}
    </SettingRow>
  );
}

/**
 * A failed upload, said in a toast: a storage limit in the person's words, and on a full storage the way to more
 * room for whoever manages the plan.
 */
export function useUploadFailed() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const qc = useQueryClient();
  const billing = useBillingAccess();
  const open = useOpenBilling(org.id, "upload_full");
  const navigate = useNavigate();
  return (error: unknown) => {
    const text = errorText(t, error, i18n.language);
    if (errorCode(error) !== "storage.full") return toast.show(text, "error");
    void qc.invalidateQueries({ queryKey: keys.limits(org.id) });
    if (!billing) return toast.show(text, "error");
    toast.show(
      text,
      "error",
      [
        { label: t("billing.seeOptions"), run: () => open.mutate() },
        ...(can(org, "configure")
          ? [
              {
                label: t("limits.storage.connectBucket"),
                run: () =>
                  void navigate({
                    to: "/org/$orgId/settings/$section",
                    params: { orgId: org.id, section: "storage" },
                    search: {},
                  }),
              },
            ]
          : []),
      ],
      t("limits.storage.fullAdmin"),
    );
  };
}

/**
 * The plan's storage as one number (`storageUse`): Drive's files and the workspace's Cloud computer, with the computer
 * as long as its runner said what its disk holds, and the computer's disk measured for the bar.
 */
function useStorageUse() {
  const { org } = useOrg();
  const { data: limits, isPending: pending } = useWorkspaceLimits(org.id);
  const computer = computerStorage(managedOf(useMachines(org.id).data)?.disk ?? null);
  return { limits, pending, computer, use: storageUse(limits, computer?.usedGb ?? null) };
}

/**
 * Settings › Storage: the plan's storage as one bar, the files and the workspace computer as its two parts with a
 * legend, near the limit from 80% and full at it by the files' own count (uploads are what pause), or that the
 * workspace's own bucket counts against no limit. Nothing without a limit.
 */
export function StorageMeter() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { limits, computer, use } = useStorageUse();
  const billing = useBillingAccess();
  if (!limits || !use) return null;
  const own = limits.storage.ownStorage;
  if (own && !computer) return <SettingNote icon="check">{t("billing.ownBucket")}</SettingNote>;
  const files = storageLevel(limits);
  const size = (n: number) => formatBytes(i18n.language, n);
  const used = size(use.usedBytes);
  const limit = size(use.limitBytes);
  const tight = files !== null && files.level !== "ok";
  const bytes = { files: use.filesBytes, computer: use.computerBytes };
  const parts = STORAGE_PARTS.filter((p) => (p.key === "files" ? !own : computer !== null)).map((p) => ({
    ...p,
    bytes: bytes[p.key],
  }));
  return (
    <div className="stack-4" style={{ gap: 8 }}>
      <Meter
        value={use.usedBytes}
        max={Math.max(use.limitBytes, use.usedBytes)}
        label={t("billing.storage")}
        marks={computer ? undefined : [STORAGE_NEAR * 100]}
        segments={
          computer ? parts.map((p) => ({ key: p.key, value: p.bytes, deep: p.light, light: p.dark })) : undefined
        }
      />
      {computer && (
        <div className="plan-legend storage-legend">
          {parts.map((p) => (
            <span
              key={p.key}
              className="plan-legend__item"
              style={{ "--seg-deep": p.light, "--seg-light": p.dark } as CSSProperties}
            >
              <UsageSwatch />
              {t(`storage.split.${p.key}`)} <b>{size(p.bytes)}</b>
            </span>
          ))}
          <span className="plan-legend__item storage-legend__free">
            <UsageSwatch />
            {t("storage.computer.part.free")} <b>{size(use.freeBytes)}</b>
          </span>
        </div>
      )}
      <SettingRow
        title={
          files?.level === "full"
            ? t("limits.storage.full", { limit })
            : t(tight ? "limits.storage.near" : "limits.storage.meter", { used, limit })
        }
        status={tight && billing ? t("limits.storage.fullAdmin") : undefined}
      >
        {tight && billing && (
          <BillingLinkButton orgId={org.id} from="storage" size="sm">
            {t("billing.seeOptions")}
          </BillingLinkButton>
        )}
      </SettingRow>
      {own && <SettingNote icon="check">{t("billing.ownBucket")}</SettingNote>}
    </div>
  );
}

/**
 * Settings › Plan and billing (ADR 0079): the plan and its next charge (or the day it ends) as the billing service
 * answers them, people and storage against the plan's limits (`billingMeters`), and the way to that service, where the
 * card, the invoices and cancelling are. Nothing answered: only what this server knows, and the plan this tab came back
 * from buying. A late payment leads the page with its one button, for whoever pays; once the workspace is held for it,
 * the shell's banner says so instead.
 */
export function PlanAndBilling() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { limits, pending, computer } = useStorageUse();
  const { answer, loading } = useBillingAnswer(org.id, i18n.language, true);
  const bought = usePaidPlan(org.id, org.standing);
  const named = usePlanOffer(i18n.language, { key: bought?.plan, enabled: Boolean(bought?.plan) });
  if (pending || loading) return <LoadingCards count={1} className="settings__section" />;
  const plan = planFactsOf(answer) ?? (named.offer ? { name: named.offer.name, period: bought?.period } : null);
  const facts = [
    { label: t("billing.plan"), value: plan && planLine(t, plan.name, plan.period) },
    { label: t("billing.nextCharge"), value: nextChargeText(t, i18n.language, plan), note: chargeTaxText(t, plan) },
    { label: t("billing.ends"), value: planEndText(i18n.language, plan) },
  ];
  const late = billingHoldOf(org.standing) ? null : latePayment(t, i18n.language, plan, limits?.members.payer);
  return (
    <>
      {late && (
        <Notice
          tone="warn"
          icon="alert"
          role="note"
          title={late.title}
          action={
            late.mine && (
              <BillingLinkButton orgId={org.id} from="settings" size="sm" variant="primary">
                {t("standing.billing.cta.unpaid")}
              </BillingLinkButton>
            )
          }
        >
          {late.text}
        </Notice>
      )}
      {/* The page's title names the card: a title of its own would say it twice. */}
      <Card aria-label={t("settings.section.billing")}>
        <SettingRows>
          {facts.map(
            (f) =>
              f.value && (
                // The note goes under the value too, never between the label and a value sent to a line of its own.
                <SettingRow
                  key={f.label}
                  title={f.label}
                  value={f.value}
                  under={f.note && <span className="small muted">{f.note}</span>}
                />
              ),
          )}
          {limits &&
            billingMeters(t, i18n.language, limits, computer?.usedGb ?? null).map((m) => (
              <SettingRow
                key={m.key}
                title={m.name}
                value={m.value}
                status={m.note}
                under={m.limit !== null && <Meter value={m.used} max={m.limit} label={m.name} />}
              />
            ))}
          <SettingRow title={t("settings.sectionText.billing")}>
            <BillingLinkButton orgId={org.id} from="settings" icon="external">
              {t("billing.open")}
            </BillingLinkButton>
          </SettingRow>
        </SettingRows>
      </Card>
    </>
  );
}
