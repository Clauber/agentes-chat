# 0026. Every agent has a budget; only admins see money

- Status: Accepted. Superseded in part by ADR 0077 (2026-10-28): the sandbox's budget check before a command (no computer time is metered)
- Date: 2026-10-16
- Refines 0012 (budget reservation).

## Context

Every member saw dollars: the sidebar showed what their agents spent ("US$ 1.56 this month"), each agent reply carried `usage.costUsd`, and the agent page, routines, forum topics, the agent's computer and the 80%/100% alerts all showed amounts. Budgets were optional (`agents.monthly_budget_nano_usd` null = no cap). Members need to know how much of a budget is left, not what it cost: money is for whoever manages usage, so the product speaks in shares of a budget.

## Decision

**Every agent has a budget.** `organization_settings.default_agent_budget_nano_usd` (not null, default US$ 50) is the budget of every agent whose own budget is null. Admins set the default and can override any agent. `effectiveAgentBudget` / `withEffectiveBudget` (`packages/engine/src/usage.ts`) resolve it; the Model Gateway reserves against the effective budget on every agent call (0012's "no budget, no reservation" path is only defensive now), and so does the sandbox check. Changing the default needs no counter resync: counters hold spend, not the cap. The default is cached per org (`caches.orgs` key `{orgId}:agent-budget`), invalidated by `updateOrgSettings`.

**Percentages for everyone, money for `view_usage`.** `canViewCost` = the person has `view_usage` (owners and admins). The rule is enforced in the API, not only in the app:

- `GET …/overview` → `budgetUsedPercent`: this month's spend of the active agents over the sum of their effective budgets (the workspace's 100%). No `myAgentsSpendUsd`.
- Agent list and detail → `budgetUsedPercent`; `monthlyBudgetUsd` (and, in the detail, `defaultBudgetUsd` when the agent follows the default) only for admins.
- Message `usage` → model and tokens only. Runs → tokens only; run steps drop `costNanoUsd`.
- Routines → no budget fields (routine caps were removed on 2026-10-17, migration 0065: a routine runs on its agent's budget). Agent computer → no cost.
- `budget.warning` / `budget.exhausted` events carry `percent`; the email says "usou 80% do orçamento".
- Admins see amounts in one place: `GET …/usage/report` (Settings → Usage) adds `defaultAgentBudgetUsd` and, per agent, the effective `monthlyBudgetUsd`, `budgetIsDefault` and `budgetUsedPercent`. `GET/PATCH …/settings` carries `defaultAgentBudgetUsd` for admins.

Tokens stay visible: hiding them buys nothing.

## Consequences

- Agents that had no cap now stop at the workspace default; the default is generous on purpose and admins can raise it.
- `apps/server/test/cost-visibility.test.ts` fails if a member's response for the overview, agents, agent detail, settings, messages or routines mentions `usd` or `cost`.
- An org-level cap can sit on top later: the gateway would reserve against an org counter before the agent's, and members would still see percentages.

## Addendum (2026-12-29): a monthly budget by department

Code: `agent_groups.monthly_budget_nano_usd` (migration 0564); `groupSpendThisMonth` in `packages/engine/src/usage.ts`; `onGroupSpend` and `checkGroupBudget` in `gateway.ts`; `group-budget.ts` (who hears it) and `budget-paused-rows.ts` (what ends that); `agent-groups.ts` (set, merged, read); `groupBudget` in `packages/client/src/lib/usage-parts.ts`; web `TeamSectors.tsx` and `usage/CutList.tsx`. Tests: `packages/engine/test/group-budget.test.ts`, `apps/server/test/cost-visibility.test.ts`.

1. **An optional budget on a department** (ADR 0083, 0148), in dollars, for the calendar month in UTC as an agent's. None by default.
2. **It warns and stops nobody.** Each agent stops at its own budget. A second stop, by department, would halt a whole team because of one agent.
3. **What it counts:** this month's counters (`agent_budget_periods`) of the agents in the department now, the same ones their own budgets use, never a second sum of the usage records. An agent is in one department at most and counts whole there, whoever asked it. One that moves takes its month along. One archived or deleted since keeps its department and its counter, so neither gives room back; its tokens stay in the department's row too (`departmentId` in the usage overview). The agents in none are a part of their own, with no budget. The parts add up to every counter of the workspace, each once, and to what Usage says the API spent this month (`apiOutlook`): there an agent archived or deleted since counts what it spent, in the spend and in the budgets. Without an agent left on the API, Usage has no such total.
4. **Who:** setting it takes what changing a department takes (`manage_agents`) and seeing money (`view_usage`). `listAgentGroups` gives amounts only to who has `view_usage`. Everybody else who sees the department gets the percentage, which counts agents out of their sight too. A department someone doesn't see says nothing to them.
5. **Where:** its card in Team › Departments, offered in the "…" where the workspace uses the API, and shown once set. Usage by department says what was used and what is left, for this month over every account alone. A department near or over its budget is never folded there. The right hand sets and reads it with the `department` action, and an AI app with `agent_lifecycle`'s `department_budget`, both as the person. A conversation others read gets no amount from the right hand's reading, nor a card with one: who may not set a budget is told so and no card is made to send on, and a card for who may goes to their own conversation with the right hand (`forThemAlone`).
6. **The warning** (`department_budget`): once at 80% and once at 100% for each department, month and budget (again once a budget changed since is put back), to who leads it and who covers for them, else to who manages agents, only among those who see the department. A percentage, never an amount. It waits on nobody, opens Usage by department, and is done once the budget changes, the department goes or the other mark's takes its place. Only a budget used up says 100% (`budgetPercent`). Its push follows the "Computers" switch, which says so. `latest.text` carries the whole sentence for an app that doesn't know the kind. No email.
7. **The model call.** The department's budget comes back with the statement that settles the call, so no call pays a query for it. With one set, the check runs after the call is recorded, only for that department's agents and only when the call cost something. It looks at the month's level, not at the call that crossed the mark, so a check that failed is made up for by the next call. Past a mark it asks only whether that was told and queues a job (`usage.department_budget`, once in ten minutes for a mark), which finds the people and reads the budget again: one raised meanwhile tells of nothing. Its failure is reported and never reaches the caller.
8. **Merging** keeps the budget of the department that stays, else takes the other's, as its lead. Deleting one deletes its budget.
9. **On the phone** the department's page has the budget's row (a sheet sets it, empty takes it off), `/usage?view=departments` is where the notice and the web's own link open, and the notice is one sentence. `listAgentGroups` answers `monthlyBudgetNanoUsd: null` for a department with none to who sees money, so the phone offers one only on a server that takes it: an older server would drop the amount in silence.
