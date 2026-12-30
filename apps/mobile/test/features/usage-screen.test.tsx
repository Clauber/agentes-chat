import { expect, test } from "bun:test";
import { asked, field, meWithRole, press, seedState, settle, show, type, words } from "../render";

const { UsageScreen } = await import("../../src/features/usage/UsageScreen");

const ADMINS_ONLY = ["API spend by kind", "Default agent budget"];
const CARDS = ["Workspace API", ...ADMINS_ONLY];

/** Consumo for a role with these permissions, its agents thinking through the API or all on plans. */
async function usage(permissions: string[], usesApi: boolean) {
  const state = seedState();
  meWithRole(state, permissions);
  if (!usesApi) {
    for (const agent of state.agents)
      Object.assign(agent, { brain: { kind: "claude_code", model: null }, budgetUsedPercent: 0, spentThisMonthUsd: 0 });
  }
  let reports = 0;
  await show(<UsageScreen opens="usage" />, {
    state,
    server: (api) => {
      const { overview, usageReport } = api.orgs;
      api.orgs.overview = async (orgId) => ({ ...(await overview(orgId)), budgetUsedPercent: usesApi ? 40 : 0 });
      api.orgs.usageReport = async (...args) => {
        reports += 1;
        return await usageReport(...args);
      };
    },
  });
  return { cards: CARDS.filter((title) => words().includes(title)), reports };
}

test("who sees what the workspace spends reads the API's cards, while something runs through the API", async () => {
  expect(await usage(["view_usage"], true)).toEqual({ cards: CARDS, reports: 1 });
  expect(await usage(["view_usage"], false)).toEqual({ cards: [], reports: 0 });
});

test("anyone else sees each agent's share of its budget, and the report is never asked for", async () => {
  expect(await usage([], true)).toEqual({ cards: ["Workspace API"], reports: 0 });
});

test("while the default budget saves its field is off, so nothing typed meanwhile is lost", async () => {
  const state = seedState();
  let answer = () => {};
  await show(<UsageScreen opens="usage" />, {
    state,
    server: (api) => {
      const { overview, updateSettings } = api.orgs;
      api.orgs.overview = async (orgId) => ({ ...(await overview(orgId)), budgetUsedPercent: 40 });
      api.orgs.updateSettings = async (...args) => {
        await new Promise<void>((done) => {
          answer = done;
        });
        return updateSettings(...args);
      };
    },
  });
  await type("Monthly budget per agent (US$)", "1,500");
  await press("Save");
  const budget = field("Monthly budget per agent (US$)");
  expect(budget.readOnly || budget.disabled).toBe(true);
  answer();
  await settle();
  expect(asked(state, "orgs.updateSettings").map((a) => a?.[1])).toEqual([{ defaultAgentBudgetUsd: 1500 }]);
  expect([budget.value, budget.readOnly || budget.disabled]).toEqual(["1,500", false]);
});
