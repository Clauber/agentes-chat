import { DATA_SERIES } from "@agenteschat/tokens/data";
import type { TFunction } from "i18next";
import type { OrgStanding, WorkspaceLimits } from "../api/types";
import { billingHoldOf } from "./billing";
import { formatBytes } from "./files";
import { numberFormat } from "./format";
import { tooLongText } from "./message-length";

/**
 * A workspace's limits in the apps (ADR 0079): numbers a billing service set, said without a plan, price or
 * currency. Platform-neutral (web and phone).
 */

/** A routing decision's reason past the workspace's platform AI for the month: only @mentions start agents. */
export const PLATFORM_CAP = "platform_cap";

/** From this share of the storage limit, the meter says that uploads pause at the limit. */
export const STORAGE_NEAR = 0.8;

/** The people and the limit when no one more fits (inviting, approving and accepting are refused); else null. */
export function membersFull(limits: WorkspaceLimits | undefined) {
  const { used, limit } = limits?.members ?? { used: 0, limit: null };
  return limit !== null && used >= limit ? { members: used, limit } : null;
}

/** "This workspace has 10 of 10 people.", or with room for one, that it fits 1 person. */
export const membersFullText = (t: TFunction, members: number, limit: number) =>
  limit === 1 ? t("limits.members.fullOne") : t("limits.members.full", { members, limit });

type Standing = Pick<OrgStanding, "state" | "reason"> | null | undefined;

/**
 * How whoever manages billing gets more room in a full workspace, on a server with a billing service: `upgrade`, they
 * pay, or the workspace is on a billing hold (a plan canceled or unpaid has no payer either, and its way back is
 * billing); `team`, no one pays (a plan the agentes.chat team set up), so they ask the team; `ask`, someone else pays
 * and only the payer can.
 */
export function membersRoomWay(limits: WorkspaceLimits | undefined, standing?: Standing): "team" | "upgrade" | "ask" {
  const payer = limits?.members.payer;
  if (!payer) return billingHoldOf(standing) ? "upgrade" : "team";
  return payer.you ? "upgrade" : "ask";
}

/**
 * Who makes room in a full workspace, and how. Whoever manages billing (`billing`: the permission, on a server with a
 * billing service) and pays adds a seat below the plan's top, or changes plans at it (or, with no top said, upgrades);
 * when someone else pays, they ask the payer, by name when they see it; when no one pays, the agentes.chat team, in
 * the support chat when one opens here (`chat`). Anyone else asks whoever runs the workspace.
 */
export function membersFullWho(
  t: TFunction,
  limits: WorkspaceLimits | undefined,
  billing: boolean,
  standing?: Standing,
  chat = true,
) {
  const canAddSeats = limits?.members.canAddSeats === true;
  if (!billing) return t(canAddSeats ? "limits.members.fullMemberSeat" : "limits.members.fullMember");
  const way = membersRoomWay(limits, standing);
  if (way === "team") return t(chat ? "limits.members.fullTeam" : "limits.members.fullPhoneTeam");
  if (way === "upgrade") {
    if (canAddSeats) return t("limits.members.fullAddSeat");
    return t(limits?.members.max == null ? "limits.members.fullAdmin" : "limits.members.fullTop");
  }
  const payer = limits?.members.payer?.name;
  if (payer) return t(canAddSeats ? "limits.members.fullAskPayerSeat" : "limits.members.fullAskPayerTop", { payer });
  return t(canAddSeats ? "limits.members.fullAskSeat" : "limits.members.fullAskTop");
}

/**
 * Why a request to join can't be approved in a full workspace, said on its row and on its Aprovar: for whoever manages
 * billing (`billing`, as in `membersFullWho`), the way `membersRoomWay` says; whom to ask for anyone else.
 */
export function approveWaitsText(
  t: TFunction,
  limits: WorkspaceLimits | undefined,
  billing: boolean,
  standing?: Standing,
  chat = true,
) {
  if (!billing) return t("limits.members.approveMember");
  const way = membersRoomWay(limits, standing);
  if (way === "upgrade") return t("limits.members.approveUpgrade");
  if (way === "team") return t(chat ? "limits.members.approveTeam" : "limits.members.approvePhoneTeam");
  const payer = limits?.members.payer?.name;
  return payer ? t("limits.members.approveAskPayer", { payer }) : t("limits.members.approveAsk");
}

/**
 * The phone's words for who makes room (App Store 3.1.1: nothing to buy, no way to a purchase): on a server with a
 * billing service, that the paid seats are taken and, to anyone but the payer, to talk to whoever pays; when no one
 * pays, to ask the agentes.chat team. Without one, as everywhere.
 */
export function membersFullWhoPhone(
  t: TFunction,
  limits: WorkspaceLimits | undefined,
  billingService: boolean,
  standing?: Standing,
) {
  if (!billingService) return membersFullWho(t, limits, false);
  const way = membersRoomWay(limits, standing);
  if (way === "team") return t("limits.members.fullPhoneTeam");
  return t(way === "upgrade" ? "limits.members.fullPhonePayer" : "limits.members.fullPhone");
}

/** Why a request waits, on the phone's card: no way to a purchase (App Store 3.1.1), as `membersFullWhoPhone`. */
export function approveWaitsPhoneText(
  t: TFunction,
  limits: WorkspaceLimits | undefined,
  billing: boolean,
  standing?: Standing,
) {
  if (!billing) return t("limits.members.approveMember");
  return t(
    membersRoomWay(limits, standing) === "team" ? "limits.members.approvePhoneTeam" : "limits.members.approvePhone",
  );
}

/**
 * The workspace's files against its storage limit: null without one, or on its own bucket (no limit counts
 * there). `level`: `near` from 80%, `full` at the limit.
 */
export function storageLevel(limits: WorkspaceLimits | undefined) {
  if (!limits || limits.storage.ownStorage || limits.storage.limitBytes === null) return null;
  const { usedBytes, limitBytes } = limits.storage;
  const level = usedBytes >= limitBytes ? "full" : usedBytes >= limitBytes * STORAGE_NEAR ? "near" : "ok";
  return { usedBytes, limitBytes, level } as const;
}

/**
 * Storage as people see it, one number (the plan's): Drive's files, none counted on the workspace's own bucket, and
 * what its Cloud computer's disk holds (`computerStorage`'s `usedGb`). Each store is capped at the number apart, so
 * `usedBytes` may pass it. Null without a storage limit.
 */
/** The storage bar's two parts' colors, each theme's, in the bar's order. */
export const STORAGE_PARTS = [
  { key: "files", ...DATA_SERIES[0] },
  { key: "computer", ...DATA_SERIES[1] },
] as const;

export function storageUse(limits: WorkspaceLimits | undefined, computerGb: number | null) {
  if (!limits || limits.storage.limitBytes === null) return null;
  const { limitBytes } = limits.storage;
  const filesBytes = limits.storage.ownStorage ? 0 : limits.storage.usedBytes;
  const computerBytes = (computerGb ?? 0) * 2 ** 30;
  const usedBytes = filesBytes + computerBytes;
  return { filesBytes, computerBytes, usedBytes, limitBytes, freeBytes: Math.max(0, limitBytes - usedBytes) };
}

/** One of Plan and billing's numbers: its name, value and bar (`limit` null: none), and a line under it. */
export interface BillingMeter {
  key: "people" | "storage" | "connectors";
  name: string;
  used: number;
  limit: number | null;
  value: string;
  note: string | null;
}

/**
 * Plan and billing's numbers against the plan's limits: people, storage (`storageUse`, the workspace computer in it when
 * its `computerGb` is known) and, once the workspace used it, X's month as a share alone, since this server shows no
 * price. People count against the plan's top when the billing service says one, with the seats paid for under it.
 */
export function billingMeters(
  t: TFunction,
  locale: string,
  limits: WorkspaceLimits,
  computerGb: number | null,
): BillingMeter[] {
  const { members, storage, connectors } = limits;
  const use = storageUse(limits, computerGb);
  const people = members.max ?? members.limit;
  const own = storage.ownStorage && computerGb === null;
  const bytes = (n: number) => formatBytes(locale, n);
  const meters: BillingMeter[] = [
    {
      key: "people",
      name: t("billing.people"),
      used: members.used,
      limit: people,
      value: people === null ? t("billing.noLimit") : t("billing.usedOf", { used: members.used, limit: people }),
      note:
        members.limit !== null && people !== members.limit ? t("billing.seatsPaid", { count: members.limit }) : null,
    },
    {
      key: "storage",
      name: t("billing.storage"),
      used: use?.usedBytes ?? storage.usedBytes,
      limit: own ? null : storage.limitBytes,
      value: own
        ? t("billing.ownBucket")
        : use === null
          ? t("billing.noLimit")
          : t("billing.usedOf", { used: bytes(use.usedBytes), limit: bytes(use.limitBytes) }),
      note: null,
    },
  ];
  if (connectors?.limitUsd && connectors.usedUsd > 0) {
    const share = Math.min(1, connectors.usedUsd / connectors.limitUsd);
    meters.push({
      key: "connectors",
      name: t("billing.connectors"),
      used: share,
      limit: 1,
      value: t("billing.shareUsed", { share: numberFormat(locale, { style: "percent" }).format(share) }),
      note: null,
    });
  }
  return meters;
}

/**
 * A refusal by a limit in the person's words: a full workspace (`org.members_full`), the storage limit
 * (`storage.full`), the day's uploads (`storage.daily_full`) or a message past its length (`message.too_long`).
 * Null for any other code.
 */
export function limitRefusalText(
  t: TFunction,
  locale: string,
  code: string | null | undefined,
  params?: Record<string, unknown> | null,
): string | null {
  const num = (key: string) => (typeof params?.[key] === "number" ? (params[key] as number) : null);
  if (code === "org.members_full") {
    const [members, limit] = [num("members"), num("limit")];
    return members !== null && limit !== null ? membersFullText(t, members, limit) : null;
  }
  if (code === "message.too_long") {
    const [length, max] = [num("length"), num("max")];
    return length !== null && max !== null
      ? `${tooLongText(t, locale, length, max)} ${t("channel.tooLong.fix")}`
      : null;
  }
  const limitBytes = num("limitBytes");
  if (limitBytes === null) return null;
  if (code === "storage.full") return t("limits.storage.full", { limit: formatBytes(locale, limitBytes) });
  if (code === "storage.daily_full") return t("limits.storage.dailyFull", { limit: formatBytes(locale, limitBytes) });
  return null;
}
