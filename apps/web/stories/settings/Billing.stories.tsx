import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeBillingService } from "../../test/billing-service";
import type { FakeState } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Billing",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

const GB = 1024 ** 3;
const team = { name: "Team", period: "month" };

/** Settings › Plan and billing, on a server that runs a billing service, which answers with `plan` (null: nothing). */
function billing(
  plan: unknown,
  payer = { you: true, name: null as string | null },
  org?: object,
  more?: object,
): StoryObj {
  return {
    ...screen(`/org/${ORG_ID}/settings/billing`, {
      state: (s: FakeState) => {
        s.authConfig = { ...s.authConfig, billingUrl: "https://billing.example.com", cloud: true };
        s.limits = {
          members: { used: 6, limit: 10, max: 10, payer },
          storage: { usedBytes: 12 * GB, limitBytes: 100 * GB, ownStorage: false },
          uploads: { usedBytes24h: 0, limitBytesPerDay: null },
        };
        Object.assign(s.me?.organizations[0] ?? {}, org);
        return s;
      },
    }),
    beforeEach: () => fakeBillingService(plan, more),
  };
}

/** The plan, the next charge and its day with the tax beside it, people and storage. */
export const Billing: StoryObj = {
  ...billing({ ...team, next: { on: "2027-01-12", amount: "$49" } }),
  tags: ["narrow", "long-text"],
};

/** The plan stops renewing: the day it ends in the next charge's place. */
export const Ending: StoryObj = billing({ ...team, period: "year", ends: "2027-01-12" });

/** The last payment failed: said first, with its one button. */
export const LatePayment: StoryObj = billing({ ...team, late: { until: "2027-01-19" } });

/** The same to someone who manages billing and doesn't pay: who can update it. */
export const LatePaymentOfAnother: StoryObj = billing(
  { ...team, late: { until: "2027-01-19" } },
  { you: false, name: "Maximiliana Vandersloot-Hargreaves" },
);

/** Held for it: the banner says it, and the page doesn't say it again. */
export const Held: StoryObj = billing(team, undefined, { standing: { state: "hold", reason: "unpaid" } });

/** Held with no plan, by someone with one already paid for: the banner offers it first. */
export const HeldWithAPlanToUse: StoryObj = billing(
  undefined,
  undefined,
  { standing: { state: "hold", reason: "ended" } },
  {
    waiting: { plan: "team", until: "2027-08-20", renews: true, price: "$360" },
    plans: [{ key: "team", name: "Team" }],
  },
);

/** Being deleted: its payer reads that the plan is still theirs and goes on renewing. */
export const BeingDeleted: StoryObj = billing({ ...team, next: { on: "2027-08-20", amount: "$360" } }, undefined, {
  paysPlan: true,
  deletion: {
    dueAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    requestedAt: new Date().toISOString(),
    requestedBy: null,
  },
});

/** The billing service doesn't answer: people, storage and the way to it. */
export const NoAnswer: StoryObj = billing(null);
