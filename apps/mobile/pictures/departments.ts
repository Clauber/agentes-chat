import type { AgentGroup } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, type FakeState, meWithRole, NOW } from "../../web/test/fake-api";
import { notification } from "../../web/test/fakes/notifications";

const at = () => new Date(Math.max(NOW.getTime(), Date.now()) - 5 * 60_000).toISOString();

const notice = (id: string, label: string, percent: number) =>
  notification({
    id: `n-budget-${id}`,
    kind: "department_budget",
    actors: [],
    source: { label },
    latest: { text: `${label} used ${percent}% of this month's budget.`, percent },
    createdAt: at(),
    updatedAt: at(),
  });

/** Two departments with a monthly budget, one near it and one over it, and the notice of each. */
export function departmentBudgets(state: FakeState) {
  state.agentGroups = [
    {
      ...{ id: "g-eng", name: "Engineering", agentIds: [ADA_ID], color: "sky", icon: "code" },
      ...{ leadUserId: "u-walter", monthlyBudgetUsd: 150, spentUsd: 126.4, budgetUsedPercent: 84.3 },
    },
    {
      ...{
        id: "g-support",
        name: "Operations and customer care",
        agentIds: [ATLAS_ID],
        color: "teal",
        icon: "message",
      },
      ...{ monthlyBudgetUsd: 1200, spentUsd: 1310, budgetUsedPercent: 109.2 },
    },
  ];
  state.notifications = [
    notice("over", "Operations and customer care", 100),
    notice("near", "Engineering", 84),
    ...(state.notifications ?? []),
  ];
}

/** The same, to someone who sees no money: the server sends them no amount. */
export function departmentShares(state: FakeState) {
  departmentBudgets(state);
  state.agentGroups = state.agentGroups?.map(({ monthlyBudgetUsd: _, spentUsd: __, ...g }: AgentGroup) => g);
  meWithRole(state, ["read", "post"]);
}

/** A department with no budget yet, in a workspace that uses the API. */
export function departmentNoBudget(state: FakeState) {
  departmentBudgets(state);
  state.agentGroups = state.agentGroups?.map(
    ({ budgetUsedPercent: _, spentUsd: __, monthlyBudgetUsd: ___, ...g }) => g,
  );
}
