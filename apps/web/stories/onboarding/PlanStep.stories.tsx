import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { screen } from "../app";
import { billingSays, settingUp } from "./setup";

const meta = {
  title: "Web/Onboarding/Plan step",
  parameters: { covers: { route: "/onboarding", files: ["pages/onboarding/HireStep.tsx"] } },
} satisfies Meta;
export default meta;

const page = () => within(document.body);
/** A team on agentes.chat Cloud past its agent's step: the plan comes next. */
const atPlan = (personal = false) => settingUp({ area: "support", step: "agents", cloud: true, personal });

/** The first agent asleep among the places the next ones take, and the plan. */
export const Plan: StoryObj = screen("/onboarding", {
  state: () => atPlan(),
  play: async () => {
    await expect(await page().findByRole("button", { name: /^Subscribe/ }, { timeout: 5000 })).toBeVisible();
  },
});

export const PlanPersonal: StoryObj = screen("/onboarding", {
  state: () => atPlan(true),
  play: async () => {
    await expect(await page().findByRole("button", { name: /^Subscribe/ }, { timeout: 5000 })).toBeVisible();
  },
});

/** A yearly plan picked before signing up: the step opens on it, with what the year is billed under its price. */
export const PlanPicked: StoryObj = {
  ...screen("/onboarding", {
    state: () => atPlan(),
    play: async () => {
      await expect(await page().findByText("Team, yearly", {}, { timeout: 5000 })).toBeVisible();
      await expect(page().getByText("$360 billed yearly")).toBeVisible();
    },
  }),
  beforeEach: billingSays({ choice: { plan: "team", period: "year", price: "$30", billed: "$360 billed yearly" } }),
};

/** A plan already paid for, its own workspace deleted, takes the offer's place. */
export const PlanAlreadyPaid: StoryObj = {
  ...screen("/onboarding", {
    state: () => atPlan(),
    play: async () => {
      await expect(await page().findByRole("button", { name: /^Use it here/ }, { timeout: 5000 })).toBeVisible();
    },
  }),
  beforeEach: billingSays({ waiting: { plan: "team", until: "2027-08-20", renews: true, price: "$360" } }),
};

/** Once it is used here: that it starts, and nothing to buy, until the workspace's hold lifts. */
export const PlanUsedHere: StoryObj = {
  ...screen("/onboarding", {
    state: () => atPlan(),
    play: async () => {
      await expect(await page().findByText(/is in this workspace now/, {}, { timeout: 5000 })).toBeVisible();
    },
  }),
  beforeEach: billingSays({ plan: { name: "Team", next: { on: "2027-08-20", amount: "$360" } } }),
};

/** "Not now" asks first: without a plan the agent doesn't start. */
export const NotNow: StoryObj = screen("/onboarding", {
  state: () => atPlan(),
  play: async () => {
    await userEvent.click(await page().findByRole("button", { name: "Not now" }, { timeout: 5000 }));
    await page().findByRole("dialog", { name: "Continue without a plan?" }, { timeout: 5000 });
  },
});
