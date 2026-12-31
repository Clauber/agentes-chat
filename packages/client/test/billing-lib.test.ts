import { describe, expect, test } from "bun:test";
import type { TFunction } from "i18next";
import offerVector from "../../engine/test/fixtures/billing-offer.v1.json";
import { ApiError } from "../src/api/http";
import type { AppNotification, OrgSummary } from "../src/api/types";
import {
  BILLING_HOLDS,
  billingHoldOf,
  chargeTaxText,
  heldPlan,
  keptPlan,
  latePayment,
  nextChargeText,
  openingOfferOf,
  type PlanFacts,
  paidComputerLine,
  paidLine,
  paidReturnOf,
  paidRoom,
  paidSearch,
  planChoiceOf,
  planDiscountOf,
  planEndText,
  planFactsOf,
  planHeldNext,
  planLine,
  planMoveTargets,
  planOfferOf,
  planTurnedOn,
  type SparePlan,
  sparePlanOf,
  sparePlanText,
} from "../src/lib/billing";
import { errorText, holdText, restrictionLine } from "../src/lib/errors";
import { workspaceHeadline } from "../src/lib/notifications";
import { can } from "../src/lib/permissions";

/** The key and its values, so a test sees which words were picked (the words themselves: packages/i18n). */
const t = ((key: string, o?: Record<string, unknown>) =>
  o && Object.keys(o).length > 0 ? `${key} ${JSON.stringify(o)}` : key) as unknown as TFunction;

const standingNotice = (latest: AppNotification["latest"]) => ({ kind: "org_standing" as const, latest });

describe("billing holds in words (ADR 0079)", () => {
  test("a hold whose reason is a billing code is one; nothing else is", () => {
    for (const code of BILLING_HOLDS) expect(billingHoldOf({ state: "hold", reason: code })).toBe(code);
    expect(billingHoldOf({ state: "hold", reason: "verificação de pagamento" })).toBeNull();
    expect(billingHoldOf({ state: "hold", reason: null })).toBeNull();
    expect(billingHoldOf({ state: "suspended", reason: "payment" })).toBeNull();
    expect(billingHoldOf(undefined)).toBeNull();
  });

  test("the banner, an API refusal and a refused run say the hold's own words, never its code", () => {
    for (const code of BILLING_HOLDS) {
      const words = `standing.billing.${code}`;
      expect(holdText(t, { state: "hold", reason: code })).toBe(words);
      expect(restrictionLine(t, "run.org_paused", { reason: code })).toBe(words);
      expect(
        errorText(t, new ApiError(403, "org.paused", `This workspace is on hold: ${code}`, { reason: code })),
      ).toBe(words);
    }
    // A suspension's reason is the operator's, whatever it says.
    expect(restrictionLine(t, "org.suspended", { reason: "payment" })).toBe(
      'standing.suspendedFor {"reason":"payment"}',
    );
  });

  test("creating another workspace while one waits for its plan: the facts, never the web's call to pay", () => {
    const refused = new ApiError(403, "org.create_unpaid", "You already have a workspace waiting for a plan", {
      orgId: "o1",
    });
    expect(errorText(t, refused)).toStartWith("standing.createInactive ");
  });

  test("the notification's headline is the hold's, the plain hold's for a code it doesn't know", () => {
    for (const code of BILLING_HOLDS)
      expect(workspaceHeadline(standingNotice({ statusTo: "hold", billingHold: code }))).toBe(
        `standing.notification.billing.${code}`,
      );
    expect(workspaceHeadline(standingNotice({ statusTo: "hold", billingHold: "trial" }))).toBe(
      "standing.notification.hold",
    );
    expect(workspaceHeadline(standingNotice({ statusTo: "active" }))).toBe("standing.notification.active");
  });

  test("whoever holds manage_billing manages billing (the server spreads administrator out)", () => {
    const of = (...permissions: string[]) => ({ permissions });
    expect([
      can(of("manage_billing"), "manage_billing"),
      can(of("post"), "manage_billing"),
      can(null, "manage_billing"),
    ]).toEqual([true, false, false]);
  });
});

describe("the plan the onboarding offers (the billing service's plan list)", () => {
  const list = (plans: unknown[], recommended = "team") => ({ recommended, plans });
  test("the recommended plan, with its price as the billing service writes it", () => {
    const json = list([
      { key: "personal", name: "Pessoal", price: "$29", period: "month" },
      { key: "team", name: "Equipe", price: "$49", period: "month" },
    ]);
    expect(planOfferOf(json)).toEqual({ key: "team", name: "Equipe", price: "$49" });
  });

  test("a plan with no price is named alone", () => {
    expect(planOfferOf(list([{ key: "team", name: "Equipe" }]))).toEqual({ key: "team", name: "Equipe" });
    expect(planOfferOf(list([{ key: "team", name: "Equipe", price: "" }]))).toEqual({ key: "team", name: "Equipe" });
  });

  test("the people a plan includes, only when the list says so as a whole number", () => {
    const withPeople = (people: unknown) => planOfferOf(list([{ key: "team", name: "Equipe", price: "$49", people }]));
    expect(withPeople(5)).toEqual({ key: "team", name: "Equipe", price: "$49", people: 5 });
    expect(withPeople(10_000)?.people).toBe(10_000);
    for (const odd of [0, -1, 2.5, 10_001, "5", null, undefined])
      expect({ odd, offer: withPeople(odd) }).toEqual({ odd, offer: { key: "team", name: "Equipe", price: "$49" } });
  });

  test("anything else names no plan", () => {
    expect(planOfferOf(null)).toBeNull();
    expect(planOfferOf("plans")).toBeNull();
    expect(planOfferOf({ plans: [] })).toBeNull();
    expect(planOfferOf(list([{ key: "solo", name: "Solo" }]))).toBeNull();
    expect(planOfferOf(list([{ key: "team" }]))).toBeNull();
    expect(planOfferOf(list([{ key: "Team!", name: "Equipe" }], "Team!"))).toBeNull();
    expect(planOfferOf(list([{ key: "team", name: "x".repeat(41) }]))).toBeNull();
  });

  test("a personal workspace's: the list's plan for one person, or its recommended one where the list names none", () => {
    const plans = [
      { key: "personal", name: "Pessoal", price: "$29" },
      { key: "team", name: "Equipe", price: "$49" },
    ];
    const json = { recommended: "team", recommendedAlone: "personal", plans };
    expect(planOfferOf(json, undefined, true)).toEqual({ key: "personal", name: "Pessoal", price: "$29" });
    expect(planOfferOf(json)).toEqual({ key: "team", name: "Equipe", price: "$49" });
    expect(planOfferOf(list(plans), undefined, true)).toEqual({ key: "team", name: "Equipe", price: "$49" });
    expect(planOfferOf(json, "team", true)).toEqual({ key: "team", name: "Equipe", price: "$49" });
  });

  test("any plan of the list by its key, a paid return's", () => {
    const json = list([
      { key: "personal", name: "Pessoal", price: "$29" },
      { key: "team", name: "Equipe" },
    ]);
    expect(planOfferOf(json, "personal")).toEqual({ key: "personal", name: "Pessoal", price: "$29" });
    expect(planOfferOf(json, "solo")).toBeNull();
  });
});

describe("what the billing service takes off a plan for this workspace (`/offer.json`)", () => {
  // The billing service answers these for the shared file's workspace: a 10% referral, then none.
  test("the shared answers, as the billing service writes them", () => {
    const { answers } = offerVector;
    expect(planDiscountOf(answers.en, "team")).toEqual({ percent: 10, months: 12, price: "$44.10" });
    expect(planDiscountOf(answers["pt-BR"], "personal")).toEqual({ percent: 10, months: 12, price: "$26,10" });
    expect(planDiscountOf(answers.none, "team")).toBeNull();
  });

  const answer = (offer: Record<string, unknown>) => ({
    offer: { discount_percent: 10, months: 12, prices: { team: "$44.10", personal: "$26.10" }, ...offer },
  });
  test("the percent, for how many monthly payments, and the plan's price meanwhile", () => {
    expect(planDiscountOf(answer({}), "team")).toEqual({ percent: 10, months: 12, price: "$44.10" });
    expect(planDiscountOf(answer({ discount_percent: 30 }), "personal")).toEqual({
      percent: 30,
      months: 12,
      price: "$26.10",
    });
  });

  test("nothing off: none offered, 0%, no price for that plan, or an answer that isn't one", () => {
    expect(planDiscountOf({ offer: null }, "team")).toBeNull();
    expect(planDiscountOf(answer({}), "business")).toBeNull();
    expect(planDiscountOf(answer({}), undefined)).toBeNull();
    expect(planDiscountOf(answer({}), "constructor")).toBeNull();
    for (const odd of [0, -10, 100, 12.5, "10", null])
      expect({ odd, cut: planDiscountOf(answer({ discount_percent: odd }), "team") }).toEqual({ odd, cut: null });
    for (const odd of [0, 1.5, 121, "12", undefined])
      expect({ odd, cut: planDiscountOf(answer({ months: odd }), "team") }).toEqual({ odd, cut: null });
    expect(planDiscountOf(answer({ prices: { team: "x".repeat(25) } }), "team")).toBeNull();
    expect(planDiscountOf(null, "team")).toBeNull();
    expect(planDiscountOf("offer", "team")).toBeNull();
  });
});

describe("the plan picked before signing up (`/offer.json`'s `choice`)", () => {
  const YEARLY = { plan: "team", period: "year", price: "$30", billed: "$360 billed yearly" } as const;
  const plans = {
    recommended: "team",
    recommendedAlone: "personal",
    plans: [
      { key: "personal", name: "Personal", price: "$20" },
      { key: "team", name: "Team", price: "$35", people: 10 },
    ],
  };

  test("its key, its period and its price there, with what a year is billed", () => {
    expect(planChoiceOf({ offer: null, choice: YEARLY })).toEqual(YEARLY);
    expect(planChoiceOf({ choice: { plan: "team", period: "month", price: "$35" } })).toEqual({
      plan: "team",
      period: "month",
      price: "$35",
    });
  });

  test("none kept, or one that doesn't read whole, is no choice", () => {
    for (const json of [null, "choice", {}, { offer: null }, { choice: null }, { choice: "team:year" }])
      expect(planChoiceOf(json)).toBeNull();
    for (const odd of [{ plan: "Team!" }, { plan: 1 }, { period: "week" }, { price: "" }, { price: "x".repeat(25) }])
      expect({ odd, choice: planChoiceOf({ choice: { ...YEARLY, ...odd } }) }).toEqual({ odd, choice: null });
    expect(planChoiceOf({ choice: { ...YEARLY, billed: "x".repeat(81) } })).not.toHaveProperty("billed");
  });

  test("the plan step opens on it, else on the one the list recommends", () => {
    expect(openingOfferOf(plans, YEARLY)).toEqual({
      key: "team",
      name: "Team",
      people: 10,
      period: "year",
      price: "$30",
      billed: "$360 billed yearly",
    });
    // Picked for a team, then a workspace for one person: still what they picked.
    expect(openingOfferOf(plans, YEARLY, true)?.key).toBe("team");
    expect(openingOfferOf(plans, null)).toEqual(planOfferOf(plans));
    expect(openingOfferOf(plans, null, true)).toEqual(planOfferOf(plans, undefined, true));
    // One the list no longer has.
    expect(openingOfferOf(plans, { ...YEARLY, plan: "gone" })).toEqual(planOfferOf(plans));
  });
});

describe("a paid return (the billing service's `?paid=1`)", () => {
  test("what it says was bought: a plan's key and its period, nothing else", () => {
    expect(paidReturnOf({ paid: 1 })).toEqual({});
    expect(paidReturnOf({ paid: "1", plan: "team", period: "year" })).toEqual({ plan: "team", period: "year" });
    expect(paidReturnOf({ paid: true, plan: "Team <b>", period: "week" })).toEqual({});
    expect(paidReturnOf({ plan: "team" })).toBeNull();
    expect(paidSearch({ paid: 1, plan: "team", period: "month", other: 1 })).toEqual({
      paid: true,
      plan: "team",
      period: "month",
    });
    expect(paidSearch({ plan: "team" })).toEqual({});
  });

  test("the plan in force in one line, with as much as the app knows", () => {
    const t = ((key: string, o?: { plan?: string }) => (o?.plan ? `${key}:${o.plan}` : key)) as never;
    expect(paidLine(t, null, "year")).toBe("paidMoment.on");
    expect(paidLine(t, "Equipe", undefined)).toBe("paidMoment.onPlan:Equipe");
    expect(paidLine(t, "Equipe", "month")).toBe("paidMoment.onMonth:Equipe");
    expect(paidLine(t, "Equipe", "year")).toBe("paidMoment.onYear:Equipe");
    // The same plan as the plan card's row: its name and period, or its name alone.
    expect(planLine(t, "Equipe", "year")).toBe("billing.planYear:Equipe");
    expect(planLine(t, "Equipe", "month")).toBe("billing.planMonth:Equipe");
    expect(planLine(t, "Equipe", undefined)).toBe("Equipe");
  });

  test("the plan the billing service answers: what reads, and nothing it left out", () => {
    const next = { on: "2027-01-12", amount: "$49" };
    expect(planFactsOf({ offer: null, plan: { name: "Team", period: "month", next } })).toEqual({
      name: "Team",
      period: "month",
      next,
    });
    // Ending, nothing is charged next. A late payment may come without its day.
    expect(planFactsOf({ plan: { name: "Team", next, ends: "2027-01-12", late: {} } })).toEqual({
      name: "Team",
      ends: "2027-01-12",
      late: {},
    });
    expect(
      planFactsOf({ plan: { name: "Team", period: "week", next: { on: "soon", amount: 49 }, ends: "x" } }),
    ).toEqual({
      name: "Team",
    });
    for (const none of [null, undefined, {}, { offer: null }, { plan: null }, { plan: "Team" }, { plan: { name: "" } }])
      expect(planFactsOf(none)).toBeNull();
  });

  test("the next charge with its amount to whoever pays, its day alone to anyone else, the end in its place", () => {
    const on = "2027-01-12";
    const of = (plan: object) => ({ name: "Team", ...plan });
    const amount = "$49";
    expect(nextChargeText(t, "en", of({ next: { on, amount } }))).toBe(
      'billing.chargeOn {"amount":"$49","date":"Jan 12, 2027"}',
    );
    expect(nextChargeText(t, "en", of({ next: { on } }))).toBe("Jan 12, 2027");
    expect(nextChargeText(t, "en", of({ ends: on }))).toBeNull();
    expect(planEndText("en", of({ ends: on }))).toBe("Jan 12, 2027");
    expect(planEndText("en", of({ next: { on } }))).toBeNull();
    expect(nextChargeText(t, "en", null)).toBeNull();
    // The amount is before tax: said under it, never where none shows nor under a charge a credit covers whole.
    for (const said of [amount, "US$ 1.049,50", "100 $"])
      expect(chargeTaxText(t, of({ next: { on, amount: said } }))).toBe("billing.tax");
    for (const none of [null, of({ next: { on } }), of({ ends: on }), of({ next: { on, amount: "$0" } })])
      expect(chargeTaxText(t, none)).toBeNull();
    expect(chargeTaxText(t, of({ next: { on, amount: "0,00 $" } }))).toBeNull();
  });

  test("a late payment: whoever pays may update it, anyone else reads who can", () => {
    const words = ((key: string, o?: Record<string, string>) =>
      key === "common.joinSentences" ? `${o?.a} ${o?.b}` : o ? `${key}:${Object.values(o)}` : key) as never;
    const late = (payer: Parameters<typeof latePayment>[3], until?: string) =>
      latePayment(words, "en", { name: "Team", late: until ? { until } : {} }, payer);
    const title = "billing.late";
    const until = "billing.lateUntil:Jan 19, 2027";
    expect(late({ you: true, name: null }, "2027-01-19")).toEqual({ title, text: until, mine: true });
    expect(late(undefined)).toEqual({ title, text: "", mine: true });
    expect(late({ you: false, name: "Ana" }, "2027-01-19")).toEqual({
      title,
      text: `${until} billing.latePayer:Ana`,
      mine: false,
    });
    expect(late({ you: false, name: null })).toEqual({ title, text: "billing.lateAsk", mine: false });
    expect(latePayment(words, "en", { name: "Team" }, null)).toBeNull();
    expect(latePayment(words, "en", null, null)).toBeNull();
  });

  test("held for its plan: the hold's words, who can pay for anyone else, what still works, and where to choose a plan", () => {
    const words = ((key: string, o?: Record<string, string>) =>
      key === "common.joinSentences" ? `${o?.a} ${o?.b}` : o ? `${key}:${Object.values(o)}` : key) as never;
    const sub = "standing.billing.sub";
    expect(heldPlan(words, "unpaid", { you: true, name: null })).toEqual({
      title: "standing.billing.unpaid",
      text: sub,
    });
    expect(heldPlan(words, "unpaid", { you: false, name: "Ana" })).toEqual({
      title: "standing.billing.unpaid",
      text: `billing.latePayer:Ana ${sub}`,
    });
    const choose = "connectAi.billingWeb";
    expect(heldPlan(words, "payment", null)).toEqual({ title: "standing.billing.payment", text: choose });
    expect(heldPlan(words, "ended", null).text).toBe(`${sub} ${choose}`);
    expect(heldPlan(words, "ended", { you: false, name: null }).text).toBe(`billing.lateAsk ${sub}`);
  });

  test("what the plan gives, from its limits: seats and files, a bucket of its own counting against none", () => {
    const GB = 1024 ** 3;
    const limits = (people: number | null, files: number | null, ownStorage = false) => ({
      members: { used: 1, limit: people },
      storage: { usedBytes: 0, limitBytes: files, ownStorage },
      uploads: { usedBytes24h: 0, limitBytesPerDay: null },
    });
    expect(paidRoom(t, "en", undefined)).toBeNull();
    expect(paidRoom(t, "en", limits(1284, 50 * GB))).toBe(
      'paidMoment.room.both {"count":1284,"people":"1,284","files":"50 GB"}',
    );
    expect(paidRoom(t, "de", limits(3, null))).toBe('paidMoment.room.people {"count":3,"people":"3"}');
    expect(paidRoom(t, "en", limits(3, 50 * GB, true))).toBe('paidMoment.room.people {"count":3,"people":"3"}');
    expect(paidRoom(t, "en", limits(null, 50 * GB))).toBe('paidMoment.room.files {"files":"50 GB"}');
    expect(paidRoom(t, "en", limits(null, null))).toBe("paidMoment.room.none");
  });

  test("the computer as it is now: on, or getting ready, its owners promised a word when it is on", () => {
    expect(paidComputerLine(t, true, true)).toBe("paidMoment.computer.on");
    expect(paidComputerLine(t, false, true)).toBe("paidMoment.computer.startingTold");
    expect(paidComputerLine(t, false, false)).toBe("paidMoment.computer.starting");
  });

  test("the phone's trigger: held when it last looked, in force now; never on a first look", () => {
    const hold = { state: "hold" as const };
    expect(planTurnedOn(true, { state: "active" })).toBe(true);
    expect(planTurnedOn(true, undefined)).toBe(true);
    expect(planTurnedOn(true, hold)).toBe(false);
    expect(planTurnedOn(false, { state: "active" })).toBe(false);
    expect(planTurnedOn(undefined, { state: "active" })).toBe(false);
  });

  test("what the phone keeps: held ones added, the one opened once its plan is on taken out, and only that one", () => {
    const hold = { state: "hold" as const, reason: "payment" };
    const orgs = [{ id: "a", standing: hold }, { id: "b" }, { id: "c" }];
    // A first look: nothing turned on, the held one noted.
    expect(planHeldNext([], orgs, "b")).toEqual({ held: ["a"], turnedOn: false });
    // "b" was held and is on now, on screen: the moment, once.
    expect(planHeldNext(["a", "b"], orgs, "b")).toEqual({ held: ["a"], turnedOn: true });
    // "c" turned on elsewhere: kept until it is opened.
    expect(planHeldNext(["c"], orgs, "b")).toEqual({ held: ["c", "a"], turnedOn: false });
    expect(planHeldNext(["c"], orgs, "c")).toEqual({ held: ["a"], turnedOn: true });
    // Still held on screen: nothing.
    expect(planHeldNext(["a"], orgs, "a")).toEqual({ held: ["a"], turnedOn: false });
  });
});

test("a plan moves only from what its payer pays, to their other workspaces on a billing hold where they manage billing", () => {
  const hold = (reason: string) => ({ state: "hold" as const, reason });
  const ws = (id: string, extra: Partial<OrgSummary> = {}): OrgSummary => ({
    id,
    name: id,
    role: "owner",
    permissions: ["manage_billing"],
    ...extra,
  });
  const paid = ws("paid", { paysPlan: true });
  const orgs = [
    paid,
    ws("unpaid", { standing: hold("payment") }),
    ws("ended", { standing: hold("ended") }),
    ws("active"),
    ws("review", { standing: hold("review") }),
    ws("member", { standing: hold("payment"), permissions: [] }),
    ws("deleting", { standing: hold("payment"), deletion: { dueAt: null, requestedAt: null, requestedBy: null } }),
  ];
  expect(planMoveTargets(orgs, paid).map((o) => o.id)).toEqual(["unpaid", "ended"]);
  expect(planMoveTargets(orgs, ws("paid"))).toEqual([]);
});

describe("a plan its payer goes on with after its workspace", () => {
  const t = ((key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)) as TFunction;
  const day = "Aug\u00a020,\u00a02027";

  test("deleting stops no renewal: its day and the next charge, only its day once canceled, never quiet with no answer", () => {
    const kept = (plan: PlanFacts | null) => keptPlan(t, "en", plan);
    const paid = `planMove.paid ${JSON.stringify({ date: day })}`;
    const hint = "planMove.how";
    const next = { on: "2027-08-20", amount: "$360" };
    expect(kept({ name: "Team", next })).toEqual({ line: paid, renews: 'planMove.renews {"amount":"$360"}', hint });
    expect(kept({ name: "Team", next: { on: "2027-08-20" } })).toEqual({
      line: paid,
      renews: "planMove.renewsThen",
      hint,
    });
    expect(kept({ name: "Team", ends: "2027-08-20" })).toEqual({ line: paid, renews: null, hint });
    expect(kept(null)).toEqual({ line: "planMove.warning", renews: "", hint });
  });

  test("one whose last payment failed ends with the workspace: nothing kept, renewed or canceled", () => {
    for (const late of [{}, { until: "2027-08-20" }])
      expect(keptPlan(t, "en", { name: "Team", late })).toEqual({ line: "planMove.late", renews: null });
  });

  test("one no workspace uses reads whole or not at all, and says it renews unless told it doesn't", () => {
    const read = (waiting: unknown) => sparePlanOf({ offer: null, waiting });
    const whole = { plan: "team", until: "2027-08-20", renews: true, price: "$360" };
    expect(read(whole)).toEqual({ key: "team", until: "2027-08-20", renews: true, price: "$360" });
    for (const bad of [undefined, null, "Team", { ...whole, plan: "Team plan" }, { ...whole, until: "soon" }])
      expect(read(bad)).toBeNull();
    const said = (waiting: unknown) => sparePlanText(t, "en", { name: "Team", ...(read(waiting) as SparePlan) });
    expect(said(whole)).toEqual({
      title: `sparePlan.title ${JSON.stringify({ name: "Team", date: day })}`,
      text: 'sparePlan.renews {"price":"$360"}',
    });
    expect(said({ plan: "team", until: "2027-08-20" }).text).toBe("sparePlan.renewsThen");
    expect(said({ ...whole, renews: false }).text).toBe("sparePlan.ends");
  });
});
