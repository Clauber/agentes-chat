import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, or, schema } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { listAgentGroups } from "./agent-groups";
import { type GroupBudgetLevel, groupBudgetGroup } from "./budget-paused-rows";
import { adminIds, BUDGET_WARNING_RATIO } from "./gateway";
import { notify, resolveNotifications } from "./notifications";
import { getMembership } from "./organizations";
import { enqueue } from "./outbox";
import { personLocale } from "./requester";
import { budgetPercent, budgetPeriodOf, groupSpendThisMonth } from "./usage";

const { agentGroups, notifications } = schema;

export const GROUP_BUDGET_JOB = "usage.department_budget";

const levelOf = (spent: number, budget: number): GroupBudgetLevel | null =>
  spent >= budget ? "exhausted" : spent >= budget * BUDGET_WARNING_RATIO ? "warning" : null;

const spentBy = async (db: Database, orgId: string, groupId: string, now: Date) =>
  (await groupSpendThisMonth(db, orgId, { groupId, now })).get(groupId) ?? 0;

/**
 * A department's agents spent (`ModelGatewayDeps.onGroupSpend`): past 80% and 100% of its monthly budget, queues the
 * telling (`tellGroupBudget`), unless it was told. The call waits for this, so it asks for no person here.
 */
export async function checkGroupBudget(
  db: Database,
  e: { orgId: string; groupId: string; budgetNanoUsd: number },
  now = new Date(),
) {
  const { orgId, groupId, budgetNanoUsd: budget } = e;
  const level = levelOf(await spentBy(db, orgId, groupId, now), budget);
  if (!level) return;
  const groupKey = groupBudgetGroup(groupId, budgetPeriodOf(now), budget, level);
  const [told] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        eq(notifications.groupKey, groupKey),
        // One the server ended (the budget changed since) is no answer for the same amount set again.
        or(isNull(notifications.doneAt), eq(notifications.doneByUser, true)),
      ),
    )
    .limit(1);
  if (told) return;
  await enqueue(db, {
    orgId,
    kind: GROUP_BUDGET_JOB,
    payload: { groupId },
    // Once in ten minutes ("2026-11-05T14:3"): with nobody to tell, no row ever stops the calls that follow.
    dedupeKey: `${groupKey}:${now.toISOString().slice(0, 15)}`,
  });
}

/**
 * `GROUP_BUDGET_JOB`: who leads the department and who covers for them hear once each that it is past 80% or 100% of its
 * budget as it is now, else who manages agents, as for an agent with no owner. Only who sees the department, and a
 * percentage, never an amount. It stops nothing, so the row doesn't wait on anybody.
 */
export async function tellGroupBudget(
  deps: { db: Database; pubsub?: PubSub },
  e: { orgId: string; groupId: string },
  now = new Date(),
) {
  const { db } = deps;
  const { orgId, groupId } = e;
  const [department] = await db
    .select({
      budget: agentGroups.monthlyBudgetNanoUsd,
      lead: agentGroups.leadUserId,
      backup: agentGroups.backupUserId,
    })
    .from(agentGroups)
    .where(and(eq(agentGroups.orgId, orgId), eq(agentGroups.id, groupId)));
  if (!department?.budget) return;
  const { budget } = department;
  const spent = await spentBy(db, orgId, groupId, now);
  const level = levelOf(spent, budget);
  if (!level) return;
  const keyOf = (l: GroupBudgetLevel) => groupBudgetGroup(groupId, budgetPeriodOf(now), budget, l);
  const percent = Math.floor(budgetPercent(spent, budget));
  const seen = async (userId: string | null | undefined) =>
    userId && (await getMembership(db, userId, orgId))
      ? (await listAgentGroups(db, userId, orgId)).find((g) => g.id === groupId)
      : undefined;
  const tell = async (userIds: Iterable<string | null>) => {
    let any = false;
    for (const userId of new Set(userIds)) {
      const group = await seen(userId);
      if (!group || !userId) continue;
      any = true;
      await notify(deps, {
        orgId,
        userIds: [userId],
        kind: "department_budget",
        groupKey: keyOf(level),
        source: { label: group.name },
        latest: {
          percent,
          text: serverText(await personLocale(db, userId), "notifications.departmentBudget", {
            name: group.name,
            percent: String(percent),
          }),
        },
      });
    }
    return any;
  };
  if (!(await tell([department.lead, department.backup]))) await tell(await adminIds(db, orgId));
  // The word of the other mark is old: near the limit once at it, at it once an agent that left took its month along.
  await resolveNotifications(deps, orgId, { groupKey: keyOf(level === "exhausted" ? "warning" : "exhausted") });
}
