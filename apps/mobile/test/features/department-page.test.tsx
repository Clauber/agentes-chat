import { expect, test } from "bun:test";
import { type AgentGroup, type ApiClient, ApiError } from "@agenteschat/client";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  field,
  meWithRole,
  ORG_ID,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { SectorScreen } = await import("../../src/features/team/SectorScreen");

test("a department is renamed where its name is pressed: refused, the words wait to be sent again", async () => {
  const state = seedState();
  state.agentGroups = [
    { id: "g1", name: "Support", agentIds: [ADA_ID], position: 0, leadUserId: null, backupUserId: null },
  ] as unknown as AgentGroup[];
  let refuse = true;
  await show(<SectorScreen id="g1" />, {
    state,
    server: (api) => {
      const { update } = api.agentGroups;
      api.agentGroups.update = async (...args) => {
        if (refuse) throw new ApiError(500, "internal", "");
        return update(...args);
      };
    },
  });
  await press("Name, Support");
  await type("Name", "Customer care");
  await press("Save");
  expect(controls()).toContain("Save");
  refuse = false;
  await press("Save");
  expect(asked(state, "agentGroups.update").at(-1)).toEqual([ORG_ID, "g1", { name: "Customer care" }]);
  expect(controls()).toContain("Name, Customer care");
  expect(words()).toContain("Customer care");
});

/** The workspace with one department, and what the server answers of its budget. */
const sales = (budget: Partial<AgentGroup> = {}) => {
  const state = seedState();
  state.agentGroups = [{ id: "g1", name: "Sales", agentIds: [ADA_ID], ...budget }];
  return state;
};
/** Its departments go out as `state` has them: an older server's, or what one person may see. */
const asKept = (state: FakeState) => (api: ApiClient) => {
  api.agentGroups.list = async () => structuredClone(state.agentGroups ?? []);
};
const SPENT = { monthlyBudgetUsd: 150, spentUsd: 60, budgetUsedPercent: 40 };

test("a department's monthly budget is set, changed and taken off where it is pressed, by who may", async () => {
  const state = sales();
  await show(<SectorScreen id="g1" />, { state });
  await press("Set a monthly budget");
  expect(words()).toContain("without stopping anyone");
  await type("Monthly budget of Sales", "0");
  expect(words()).toContain("Use a value greater than zero.");
  expect(pressable("Save")).toBeNull();
  await type("Monthly budget of Sales", "150");
  await press("Save");
  expect(controls()).toContain("Monthly budget, $0 of $150 · $150 left");
  await press(/^Monthly budget, /);
  await type("Monthly budget of Sales", "");
  await press("Save");
  expect(asked(state, "agentGroups.update").map((a) => a?.[2])).toEqual([
    { monthlyBudgetUsd: 150 },
    { monthlyBudgetUsd: null },
  ]);
  expect(controls()).toContain("Set a monthly budget");
});

test("a budget is read as the person's language writes it, and one that can be two amounts is asked", async () => {
  const state = sales();
  await show(<SectorScreen id="g1" />, { state });
  await press("Set a monthly budget");
  await type("Monthly budget of Sales", "1.500");
  expect(words()).toContain("1,500 or 1.50? Type one of the two.");
  expect(pressable("Save")).toBeNull();
  await type("Monthly budget of Sales", "1,500");
  await press("Save");
  expect(asked(state, "agentGroups.update").map((a) => a?.[2])).toEqual([{ monthlyBudgetUsd: 1500 }]);
});

test("a digit added to a saved budget changes the amount it shows, never its thousands", async () => {
  const state = sales({ monthlyBudgetUsd: 1500, spentUsd: 0, budgetUsedPercent: 0 });
  await show(<SectorScreen id="g1" />, { state });
  await press(/^Monthly budget, /);
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Monthly budget of Sales"]');
  expect(field?.value).toBe("1500");
  await type("Monthly budget of Sales", `${field?.value}0`);
  await press("Save");
  expect(asked(state, "agentGroups.update").map((a) => a?.[2])).toEqual([{ monthlyBudgetUsd: 15_000 }]);
});

test("while a department's budget saves, its field and Save are off, and a refusal gives both back", async () => {
  const state = sales();
  let refuse = () => {};
  await show(<SectorScreen id="g1" />, {
    state,
    server: (api) => {
      api.agentGroups.update = () =>
        new Promise((_, no) => {
          refuse = () => no(new ApiError(500, "internal", ""));
        });
    },
  });
  await press("Set a monthly budget");
  await type("Monthly budget of Sales", "150");
  const held = () => field("Monthly budget of Sales").closest("[data-untouchable]") !== null;
  expect(held()).toBe(false);
  await press("Save");
  expect(held()).toBe(true);
  expect(pressable("Save")).toBeNull();
  refuse();
  await settle();
  expect(held()).toBe(false);
  expect(pressable("Save")).not.toBeNull();
});

test("who may not set a department's budget reads it: the amounts with the right to see money, else the share", async () => {
  const budget = () => controls().find((c) => c.startsWith("Monthly budget"));
  const money = sales(SPENT);
  meWithRole(money, ["view_usage"]);
  await show(<SectorScreen id="g1" />, { state: money, server: asKept(money) });
  expect(budget()).toContain("$60 of $150 · $90 left");
  expect(pressable(/^Monthly budget/)).toBeNull();

  const share = sales({ budgetUsedPercent: 40 });
  meWithRole(share, ["manage_agents"]);
  await show(<SectorScreen id="g1" />, { state: share, server: asKept(share) });
  expect(budget()).toContain("40% of the budget");
  expect(words()).not.toContain("$");
  expect(pressable(/^Monthly budget/)).toBeNull();
});

test("no budget is offered on plans alone, nor on an older server, which would drop it", async () => {
  const plans = sales();
  plans.aiStatus = { any: true, agents: [] };
  // Their month rounds to 0% of a budget this big: nothing went through a key.
  for (const agent of plans.agents) agent.monthlyBudgetUsd = 1e9;
  await show(<SectorScreen id="g1" />, { state: plans });
  expect(controls()).not.toContain("Set a monthly budget");

  const old = sales();
  await show(<SectorScreen id="g1" />, { state: old, server: asKept(old) });
  expect(controls()).not.toContain("Set a monthly budget");
});
