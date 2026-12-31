import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ApiClient, Message, OrgStanding } from "@agenteschat/client";
import { focusManager } from "@tanstack/react-query";
import { fakeBillingService } from "../../../web/test/billing-service";
import { ATLAS_ID, controls, ENG_ID, type FakeState, meWithRole, on, press, seedState, show, words } from "../render";

const { Platform, View } = await import("react-native");
const { OfferCard } = await import("../../src/features/ai/OfferCard");
const { BillingScreen } = await import("../../src/features/settings/BillingScreen");
const { WorkspaceScreen } = await import("../../src/features/settings/WorkspaceScreen");

const ON_WEB = "Change the card, get invoices or cancel on the web, at agentes.chat.";
const TAX = "Plus tax where it applies.";
const CHOOSE = "Choose one on the web, at agentes.chat.";
/** What the page has to press ("(off)": a row that only reads). None may lead to where a plan is paid (Google Play). */
const presses = () => controls().filter((c) => !c.endsWith("(off)"));

const os = Platform.OS;
let restore = () => {};
beforeEach(() => {
  Platform.OS = "android";
});
afterEach(() => {
  Platform.OS = os;
  focusManager.setFocused(undefined);
  restore();
});

/** Acme where a billing service runs and answers with `plan`. */
const billed = (plan?: unknown, state: FakeState = seedState()) => {
  restore();
  restore = fakeBillingService(plan);
  state.authConfig = { ...state.authConfig, billingUrl: "https://billing.example.com" };
  state.limits = {
    members: { used: 6, limit: 10, payer: { you: true, name: null } },
    storage: { usedBytes: 0, limitBytes: null, ownStorage: false },
    uploads: { usedBytes24h: 0, limitBytesPerDay: null },
  };
  return state;
};

/** The same, its agents stopped for its plan. */
const held = (reason: string, payer: { you: boolean; name: string | null } | null) => {
  const state = billed({ name: "Team", late: {} });
  const org = state.me?.organizations[0];
  if (org) org.standing = { state: "hold", reason } as OrgStanding;
  if (state.limits) state.limits.members.payer = payer;
  return state;
};

describe("Plan and billing on the phone (ADR 0079)", () => {
  test("its line in the settings: for who manages billing where a billing service runs, never on the iPhone", async () => {
    await show(<WorkspaceScreen />, { state: billed() });
    expect(words()).toContain("Plan and billing");
    await show(<WorkspaceScreen />, { state: seedState() });
    expect(words()).not.toContain("Plan and billing");
    const member = billed();
    meWithRole(member, []);
    await show(<WorkspaceScreen />, { state: member });
    expect(words()).not.toContain("Plan and billing");
    Platform.OS = "ios";
    await show(<WorkspaceScreen />, { state: billed() });
    expect(words()).not.toContain("Plan and billing");
  });

  test("the plan, the next charge and people against it, and where the card is, in words", async () => {
    const state = billed({ name: "Team", period: "month", next: { on: "2027-01-12", amount: "$49" } });
    await show(<BillingScreen />, { state });
    for (const said of ["Team, monthly", "Next charge", "$49 on Jan 12, 2027", TAX, "6 of 10", ON_WEB])
      expect(words()).toContain(said);
    expect(presses()).toEqual([]);
  });

  test("a late payment leads it, with nothing to press to pay; no answer leaves the rest", async () => {
    await show(<BillingScreen />, { state: billed({ name: "Team", late: { until: "2027-01-19" } }) });
    for (const said of ["The last payment didn't go through.", "The agents keep working until Jan 19, 2027.", ON_WEB])
      expect(words()).toContain(said);
    expect(presses()).toEqual([]);
    await show(<BillingScreen />, { state: billed(null) });
    expect(words()).not.toContain("Next charge");
    expect(words()).toContain("6 of 10");
  });

  test("someone else pays, or nobody does: no words about a card to change or a plan to cancel", async () => {
    const seenBy = (payer: { you: boolean; name: string | null } | null, plan: object = {}) => {
      const state = billed({ name: "Team", ...plan });
      if (state.limits) state.limits.members.payer = payer;
      return state;
    };
    for (const state of [seenBy(null), seenBy({ you: false, name: "Ana" })]) {
      await show(<BillingScreen />, { state });
      expect(words()).toContain("Team");
      expect(words()).not.toContain(ON_WEB);
    }
    await show(<BillingScreen />, { state: seenBy({ you: false, name: "Ana" }, { late: {} }) });
    expect(words()).toContain("Ana pays for this workspace and can update it.");
    expect(words()).not.toContain(ON_WEB);
  });

  test("held for its plan, the page says the hold; whoever pays reads where to choose a plan, anyone else who can", async () => {
    await show(<BillingScreen />, { state: held("unpaid", { you: true, name: null }) });
    expect(words()).toContain("payment didn't go through, and its agents stopped.");
    expect(words()).not.toContain("The last payment");
    expect(words()).not.toContain(CHOOSE);
    expect(words()).toContain(ON_WEB);
    expect(presses()).toEqual([]);
    // An unpaid plan's payer is no longer named.
    await show(<BillingScreen />, { state: held("unpaid", null) });
    expect(words()).toContain(ON_WEB);
    await show(<BillingScreen />, { state: held("unpaid", { you: false, name: "Ana" }) });
    expect(words()).toContain("Ana pays for this workspace and can update it.");
    await show(<BillingScreen />, { state: held("ended", { you: false, name: "Ana" }) });
    expect(words()).not.toContain(CHOOSE);
    // No plan any more, or none yet: whoever manages billing may choose one, and has no card to change nor plan to cancel.
    for (const reason of ["ended", "payment"]) {
      await show(<BillingScreen />, { state: held(reason, null) });
      expect(words()).toContain(CHOOSE);
      expect(words()).not.toContain(ON_WEB);
      expect(presses()).toEqual([]);
    }
  });

  test("paid on the web, the late payment is gone once the app is in front again", async () => {
    await show(<BillingScreen />, { state: billed({ name: "Team", late: {} }) });
    restore();
    restore = fakeBillingService({ name: "Team", next: { on: "2027-02-12" } });
    // The app behind the browser, then back (`bindFocusToAppState`).
    focusManager.setFocused(false);
    expect(words()).toContain("The last payment");
    focusManager.setFocused(true);
    await on().findByText("Next charge");
    expect(words()).not.toContain(TAX);
    expect(words()).not.toContain("The last payment");
  });

  test("opened by its address on the iPhone, it says nothing of a plan", async () => {
    Platform.OS = "ios";
    await show(<BillingScreen />, { state: billed({ name: "Team" }) });
    expect(words()).not.toContain("Team");
    expect(words()).not.toContain(ON_WEB);
  });

  test("a read that fails says so and is tried again, whatever the billing service answered", async () => {
    let up = false;
    const server = (api: ApiClient) => {
      const { limits } = api.orgs;
      api.orgs.limits = (orgId) => (up ? limits(orgId) : Promise.reject(new Error("no answer")));
    };
    await show(<BillingScreen />, { state: billed({ name: "Team", period: "month" }), server });
    expect(words()).not.toContain("Team, monthly");
    expect(presses()).toEqual(["Try again"]);
    up = true;
    await press("Try again");
    await on().findByText("6 of 10");
    expect(words()).toContain("Team, monthly");
    // A late payment and a hold are known without that read, and still lead.
    up = false;
    await show(<BillingScreen />, { state: billed({ name: "Team", late: { until: "2027-01-19" } }), server });
    expect(words()).toContain("The agents keep working until Jan 19, 2027.");
    expect(presses()).toEqual(["Try again"]);
    await show(<BillingScreen />, { state: held("unpaid", null), server });
    expect(words()).toContain("payment didn't go through, and its agents stopped.");
    expect(presses()).toEqual(["Try again"]);
  });

  test("an agent's card for it: a button on Android; on the iPhone the agent's words alone, and nobody to ask", async () => {
    const offer = (why: string, meta: object = {}) =>
      ({
        id: "m-open",
        channelId: ENG_ID,
        threadId: null,
        author: { type: "agent", id: ATLAS_ID },
        body: "Open a screen",
        mentionedAgentIds: [],
        agentRunId: null,
        createdAt: new Date().toISOString(),
        meta: {
          bodyCode: "action_open_page",
          actionCard: { kind: "open_page", forUserId: null, params: { page: "billing", why } },
          ...meta,
        },
      }) as Message;
    const card = offer("Your plan ends on Friday.");
    // Under a reply that says the step itself, the card is the button alone.
    const underReply = offer("", { mediaAfter: "m-reply" });
    for (const message of [card, underReply]) {
      await show(<OfferCard message={message} />, { state: billed({ name: "Team" }) });
      expect(presses()).toEqual(["Open “Plan and billing”"]);
    }
    Platform.OS = "ios";
    await show(<OfferCard message={card} />, { state: billed({ name: "Team" }) });
    expect(words()).toBe("Your plan ends on Friday.");
    expect(presses()).toEqual([]);
    // With no words of its own either, no empty card is left under the reply.
    const row = (
      <View testID="row">
        <OfferCard message={underReply} />
      </View>
    );
    await show(row, { state: billed({ name: "Team" }) });
    expect(on().getByTestId("row").childElementCount).toBe(0);
    // Who may not manage billing still reads whom to ask.
    const member = billed({ name: "Team" });
    meWithRole(member, []);
    await show(<OfferCard message={card} />, { state: member });
    expect(words()).toContain("Ask an admin to open “Plan and billing”.");
    expect(presses()).toEqual([]);
  });
});
