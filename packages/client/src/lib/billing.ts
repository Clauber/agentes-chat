import type { TFunction } from "i18next";
import type { OrgStanding, OrgSummary, WorkspaceLimits } from "../api/types";
import { formatBytes } from "./files";
import { dateOnly, formatInt, formatShortDate, joinSentences, keepWhole } from "./format";
import { can } from "./permissions";

/** Mirror of the server's billing holds (`packages/engine/src/standing.ts`, ADR 0079). */
export const BILLING_HOLDS = ["payment", "unpaid", "ended"] as const;
export type BillingHold = (typeof BILLING_HOLDS)[number];

/**
 * The billing hold a workspace is on, or null: a hold whose told reason is one of the codes, which the apps say in
 * the person's words, never as it comes.
 */
export const billingHoldOf = (
  standing: Pick<OrgStanding, "state" | "reason"> | null | undefined,
): BillingHold | null =>
  standing?.state === "hold" ? (BILLING_HOLDS.find((code) => code === standing.reason) ?? null) : null;

/**
 * Where its payer may move the workspace's plan (ADR 0079): every other workspace of theirs where they manage billing,
 * on a billing hold (no plan in force) and not being deleted. None when they don't pay for this one's plan.
 */
export const planMoveTargets = (orgs: readonly OrgSummary[], from: Pick<OrgSummary, "id" | "paysPlan">) =>
  from.paysPlan
    ? orgs.filter(
        (o) => o.id !== from.id && !o.deletion && can(o, "manage_billing") && billingHoldOf(o.standing) !== null,
      )
    : [];

/**
 * Nothing held over the workspace and no suspension: with billing on, the server's only word that its plan is in
 * force.
 */
export const standingActive = (standing: Pick<OrgStanding, "state"> | null | undefined) =>
  (standing?.state ?? "active") === "active";

/**
 * Back from a paid Checkout, the billing service adds `?paid=1` to the return path (ADR 0079). It is the address's
 * word, not the server's: until the hold lifts, the hold banner says the payment arrived, and the onboarding says it's
 * being confirmed, for a minute at most. The router reads `1` as a number, and the onboarding forwards it as `true`.
 */
export const isPaidReturn = (search: Record<string, unknown>) =>
  search.paid === 1 || search.paid === true || search.paid === "1";

/** The periods a plan is paid for. */
export const PLAN_PERIODS = ["month", "year"] as const;
export type PlanPeriod = (typeof PLAN_PERIODS)[number];

/**
 * What a paid return says it bought, when the billing service names it: the plan's key (`plan`) and its period
 * (`period`), beside `paid`. Null when the address isn't a paid return. Keys only, never a name or a price: the app
 * reads the plan's name from the billing service's own plan list (`planOfferOf`).
 */
export interface PaidReturn {
  plan?: string;
  period?: PlanPeriod;
}

export function paidReturnOf(search: Record<string, unknown>): PaidReturn | null {
  if (!isPaidReturn(search)) return null;
  const plan = typeof search.plan === "string" && PLAN_KEY.test(search.plan) ? search.plan : undefined;
  const period = PLAN_PERIODS.find((p) => p === search.period);
  return { ...(plan ? { plan } : {}), ...(period ? { period } : {}) };
}

/** The search a redirect forwards a paid return with: `paid`, and what it bought. Nothing when it isn't one. */
export const paidSearch = (search: Record<string, unknown>): { paid?: true } & PaidReturn => {
  const paid = paidReturnOf(search);
  return paid ? { paid: true, ...paid } : {};
};

/**
 * The plan in force, in one line: by its name and period when the paid return carried them (`plan`: the name the
 * billing service's plan list gives the bought key), else only that it is on.
 */
export function paidLine(t: TFunction, plan: string | null | undefined, period: PlanPeriod | undefined) {
  if (!plan) return t("paidMoment.on");
  if (period === "month") return t("paidMoment.onMonth", { plan });
  if (period === "year") return t("paidMoment.onYear", { plan });
  return t("paidMoment.onPlan", { plan });
}

/** The same plan as a row's value ("Team, yearly"): its name alone when the return said no period. */
export function planLine(t: TFunction, plan: string, period: PlanPeriod | undefined) {
  if (period === "month") return t("billing.planMonth", { plan });
  if (period === "year") return t("billing.planYear", { plan });
  return plan;
}

/**
 * What the plan in force gives, in one line, from the limits the billing service set: the seats paid for and the room
 * for files (a workspace's own bucket counts against none). Null while they aren't known.
 */
export function paidRoom(t: TFunction, locale: string, limits: WorkspaceLimits | null | undefined): string | null {
  if (!limits) return null;
  const people = limits.members.limit;
  const bytes = limits.storage.ownStorage ? null : limits.storage.limitBytes;
  const files = bytes === null ? null : formatBytes(locale, bytes);
  if (people !== null && files !== null)
    return t("paidMoment.room.both", { count: people, people: formatInt(locale, people), files });
  if (people !== null) return t("paidMoment.room.people", { count: people, people: formatInt(locale, people) });
  if (files !== null) return t("paidMoment.room.files", { files });
  return t("paidMoment.room.none");
}

/**
 * The workspace's own computer as it is now: on, or getting ready. Its owners are told when it is on (the
 * `computer_ready` notification), so only they are promised it.
 */
export const paidComputerLine = (t: TFunction, on: boolean, owner: boolean) =>
  t(on ? "paidMoment.computer.on" : owner ? "paidMoment.computer.startingTold" : "paidMoment.computer.starting");

/**
 * The phone's trigger for the moment a plan turns on (it never sees the paid return, ADR 0079): the workspace was on a
 * billing hold the last time this device looked (`wasHeld`) and its plan is in force now. Never on the first look.
 */
export const planTurnedOn = (wasHeld: boolean | undefined, standing: Pick<OrgStanding, "state"> | null | undefined) =>
  wasHeld === true && standingActive(standing);

/**
 * The workspaces this device last saw on a billing hold (`held`, kept by each app), after a look at `orgs`: the ones
 * held now are added; the one on screen (`current`) whose plan turned on is taken out, and `turnedOn` says to show
 * the moment for it. One that turned on elsewhere stays listed until it is opened.
 */
export function planHeldNext(
  held: readonly string[],
  orgs: readonly Pick<OrgSummary, "id" | "standing">[],
  current: string | null,
): { held: string[]; turnedOn: boolean } {
  const org = orgs.find((o) => o.id === current);
  const turnedOn = org !== undefined && planTurnedOn(held.includes(org.id), org.standing);
  const now = orgs.filter((o) => billingHoldOf(o.standing) !== null).map((o) => o.id);
  const next = [...new Set([...held.filter((id) => !(turnedOn && id === current)), ...now])];
  return { held: next, turnedOn };
}

/**
 * The plan the onboarding offers: its key for the billing link, its name, its price as the billing service writes it,
 * and the people it includes (`people`) when the list says so.
 */
export interface PlanOffer {
  key: string;
  name: string;
  price?: string;
  people?: number;
  /** The period the person picked it on before signing up (`planChoiceOf`): the price is then a month's on it. */
  period?: PlanPeriod;
  /** What a yearly one is billed, in the billing service's words. */
  billed?: string;
}

/**
 * The plan in force, as the billing service answers it for this workspace and person (`plan` in its `offer.json`, ADR
 * 0079), in its own words and days (`YYYY-MM-DD`): its name and period, then the next charge (`amount` only to whoever
 * pays) or, once it stops renewing, the day it `ends`. `late`: the last payment failed, and the last day the agents work
 * without it.
 */
export interface PlanFacts {
  name: string;
  period?: PlanPeriod;
  next?: { on: string; amount?: string };
  ends?: string;
  late?: { until?: string };
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const dayOf = (v: unknown) => (typeof v === "string" && DAY.test(v) ? v : undefined);
const fieldsOf = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

/** The plan in the billing service's answer, or null when it names none; a part of it that doesn't read is left out. */
export function planFactsOf(json: unknown): PlanFacts | null {
  const plan = fieldsOf(fieldsOf(json)?.plan);
  const name = shortText(plan?.name, 40);
  if (!plan || !name) return null;
  const period = PLAN_PERIODS.find((p) => p === plan.period);
  const next = fieldsOf(plan.next);
  const on = dayOf(next?.on);
  const amount = shortText(next?.amount, 24);
  const ends = dayOf(plan.ends);
  const late = fieldsOf(plan.late);
  const until = dayOf(late?.until);
  return {
    name,
    ...(period ? { period } : {}),
    ...(ends ? { ends } : on ? { next: { on, ...(amount ? { amount } : {}) } } : {}),
    ...(late ? { late: until ? { until } : {} } : {}),
  };
}

/** A plan's day in words, with its year. */
export const planDay = (locale: string, day: string) => formatShortDate(locale, dateOnly(day).toISOString(), true);

/** Drawn unseen by `keptPlan` while the billing service answers: a renewal, whose lines take the most room. */
export const ANY_RENEWAL: PlanFacts = { name: "", next: { on: "2027-12-31", amount: "$000" } };

/**
 * What becomes of the plan of a workspace being deleted, to whoever pays for it (ADR 0079): it stays theirs, paid until
 * its day, and deleting stops no renewal, so `renews` says the next one, or null once it was canceled. With no such day
 * known (no answer), one line says it goes on, unless canceled or unpaid. One whose last payment failed isn't paid for:
 * it ends with the workspace. `hint`: what moving it takes along.
 */
export function keptPlan(
  t: TFunction,
  locale: string,
  plan: PlanFacts | null,
): { line: string; renews: string | null; hint?: string } {
  if (plan?.late) return { line: t("planMove.late"), renews: null };
  const hint = t("planMove.how");
  const day = plan?.ends ?? plan?.next?.on;
  if (!day) return { line: t("planMove.warning"), renews: "", hint };
  const line = t("planMove.paid", { date: keepWhole(planDay(locale, day)) });
  if (!plan?.next) return { line, renews: null, hint };
  const { amount } = plan.next;
  return { line, renews: amount ? t("planMove.renews", { amount }) : t("planMove.renewsThen"), hint };
}

/**
 * A plan this person paid for whose workspace was deleted, theirs to use in this one until its day (`waiting` in the
 * billing service's `offer.json`, ADR 0079): its key in the plan list, which names it, its day `YYYY-MM-DD`, and the
 * renewal's price as the service writes it.
 */
export interface SparePlan {
  key: string;
  until: string;
  /** False only when the service says so: a renewal is never kept quiet. */
  renews: boolean;
  price?: string;
}

/** The spare plan in the billing service's answer, or null when there is none or it doesn't read whole. */
export function sparePlanOf(json: unknown): SparePlan | null {
  const waiting = fieldsOf(fieldsOf(json)?.waiting);
  const key = waiting?.plan;
  const until = dayOf(waiting?.until);
  if (typeof key !== "string" || !PLAN_KEY.test(key) || !until) return null;
  const price = shortText(waiting?.price, 24);
  return { key, until, renews: waiting?.renews !== false, ...(price ? { price } : {}) };
}

/** A spare plan in words, under its `name`: its day, then that nothing is charged now and what happens on that day. */
export function sparePlanText(t: TFunction, locale: string, { name, ...plan }: SparePlan & { name: string }) {
  const { renews, price } = plan;
  return {
    title: t("sparePlan.title", { name, date: keepWhole(planDay(locale, plan.until)) }),
    text: !renews ? t("sparePlan.ends") : price ? t("sparePlan.renews", { price }) : t("sparePlan.renewsThen"),
  };
}

/** The plan's next charge ("$49 on Jan 12, 2027", the day alone to whoever doesn't pay), or null when it has none. */
export function nextChargeText(t: TFunction, locale: string, plan: PlanFacts | null): string | null {
  if (!plan?.next) return null;
  const date = planDay(locale, plan.next.on);
  const { amount } = plan.next;
  return amount ? t("billing.chargeOn", { amount, date }) : date;
}

/**
 * Said under the next charge's amount, which is before tax. Null where no amount shows and under a zero one (a credit
 * covers the charge), which has nothing to tax.
 */
export const chargeTaxText = (t: TFunction, plan: PlanFacts | null) =>
  /[1-9]/.test(plan?.next?.amount ?? "") ? t("billing.tax") : null;

/** The day a plan that stops renewing ends, or null while it renews. */
export const planEndText = (locale: string, plan: PlanFacts | null) => (plan?.ends ? planDay(locale, plan.ends) : null);

/** Who pays for the plan (`limits.members.payer`), where the server names one. */
type PlanPayer = { you: boolean; name: string | null } | null | undefined;

/**
 * A late payment, before the workspace is held for it (the hold says its own words): what happened, until when the
 * agents work, and for anyone but whoever pays (`limits.members.payer`), who can update it; `mine`: this person can.
 * Null when nothing is late.
 */
export function latePayment(
  t: TFunction,
  locale: string,
  plan: PlanFacts | null,
  payer: PlanPayer,
): { title: string; text: string; mine: boolean } | null {
  if (!plan?.late) return null;
  const { mine, who } = whoPays(t, payer);
  const { until } = plan.late;
  const text = joinSentences(t, until && t("billing.lateUntil", { date: planDay(locale, until) }), who);
  return { title: t("billing.late"), text, mine };
}

/** Whether this person can update the payment, and for anyone else who can. */
const whoPays = (t: TFunction, payer: PlanPayer) => ({
  mine: payer?.you !== false,
  who: payer?.you === false && (payer.name ? t("billing.latePayer", { payer: payer.name }) : t("billing.lateAsk")),
});

/**
 * The workspace held for its plan (`billingHoldOf`), first on Plan and billing where no banner says it (the phone): the
 * hold's words, who can update the payment for anyone else (as `latePayment`), what still works meanwhile, and for
 * whoever pays, with no plan left to update, where one is chosen (in words: the stores allow no link there).
 */
export function heldPlan(t: TFunction, hold: BillingHold, payer: PlanPayer) {
  const { mine, who } = whoPays(t, payer);
  return {
    title: t(`standing.billing.${hold}`),
    // Waiting for its first plan, nothing had started: its line says it all.
    text: joinSentences(
      t,
      who,
      hold !== "payment" && t("standing.billing.sub"),
      mine && hold !== "unpaid" && t("connectAi.billingWeb"),
    ),
  };
}

const PLAN_KEY = /^[a-z][a-z0-9_]{0,31}$/;
const shortText = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;

/**
 * The recommended plan (or the one whose `key` is given) from the billing service's public plan list
 * (`GET {billingUrl}/plans.json`), or null when the list isn't one: the app then names no plan. The core server never names a plan nor a price (ADR 0079 §6).
 * `alone` (a personal workspace) takes the list's `recommendedAlone`, the plan for one person, where the list has one.
 */
export function planOfferOf(json: unknown, key?: string, alone = false): PlanOffer | null {
  if (!json || typeof json !== "object") return null;
  const { recommended, recommendedAlone, plans } = json as {
    recommended?: unknown;
    recommendedAlone?: unknown;
    plans?: unknown;
  };
  const wanted = key ?? (alone && typeof recommendedAlone === "string" ? recommendedAlone : recommended);
  if (typeof wanted !== "string" || !Array.isArray(plans)) return null;
  const plan = plans.find((p) => (p as { key?: unknown } | null)?.key === wanted) as
    | Record<string, unknown>
    | undefined;
  const name = shortText(plan?.name, 40);
  if (!plan || !PLAN_KEY.test(wanted) || !name) return null;
  const price = shortText(plan.price, 24);
  const people =
    typeof plan.people === "number" && Number.isInteger(plan.people) && plan.people > 0 && plan.people <= 10_000
      ? plan.people
      : undefined;
  return { key: wanted, name, ...(price ? { price } : {}), ...(people ? { people } : {}) };
}

/**
 * The plan and period the person picked before signing up, as the billing service kept them in this browser (its
 * `offer.json`'s `choice`, ADR 0079): the plan's key, its price a month on that period and, on a yearly one, what the
 * year is billed. Null when it kept none, or one that doesn't read whole.
 */
export interface PlanChoice {
  plan: string;
  period: PlanPeriod;
  price: string;
  billed?: string;
}

export function planChoiceOf(json: unknown): PlanChoice | null {
  const choice = (json as { choice?: unknown } | null | undefined)?.choice;
  if (!choice || typeof choice !== "object") return null;
  const { plan, period: asked, price: written, billed: total } = choice as Record<string, unknown>;
  const period = PLAN_PERIODS.find((p) => p === asked);
  const price = shortText(written, 24);
  const billed = shortText(total, 80);
  if (typeof plan !== "string" || !PLAN_KEY.test(plan) || !period || !price) return null;
  return { plan, period, price, ...(billed ? { billed } : {}) };
}

/**
 * The plan the onboarding's plan step opens on: the one picked before signing up (`choice`), at its price on its
 * period, while the billing service's list still has it, else the one the list recommends (`planOfferOf`).
 */
export function openingOfferOf(json: unknown, choice: PlanChoice | null, alone = false): PlanOffer | null {
  const picked = choice && planOfferOf(json, choice.plan);
  if (!picked) return planOfferOf(json, undefined, alone);
  const { period, price, billed } = choice;
  return { ...picked, period, price, ...(billed ? { billed } : {}) };
}

/**
 * What the billing service takes off a plan for this workspace: the percent, for how many monthly payments, and the
 * plan's price meanwhile, written by the billing service as its list writes prices.
 */
export interface PlanDiscount {
  percent: number;
  months: number;
  price: string;
}

/**
 * The discount on the plan `key` in the billing service's answer for this workspace (its `offer.json`, at the address
 * this server seals, ADR 0079: `{ offer: { discount_percent, months, prices: { <key>: price } } | null }`), or null
 * when it takes nothing off that plan. A percent of 0 is no discount.
 */
export function planDiscountOf(json: unknown, key: string | undefined): PlanDiscount | null {
  const offer = (json as { offer?: unknown } | null)?.offer;
  if (!key || !offer || typeof offer !== "object") return null;
  const { discount_percent: percent, months, prices } = offer as Record<string, unknown>;
  const price =
    prices && typeof prices === "object" ? shortText((prices as Record<string, unknown>)[key], 24) : undefined;
  if (!price || typeof percent !== "number" || typeof months !== "number") return null;
  const whole = Number.isInteger(percent) && Number.isInteger(months);
  return whole && percent > 0 && percent < 100 && months > 0 && months <= 120 ? { percent, months, price } : null;
}
