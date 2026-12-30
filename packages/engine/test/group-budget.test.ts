import { afterEach, expect, test } from "bun:test";
import { createFakeErrorReporter, noPlatformCredentials } from "@agenteschat/adapters";
import { and, countQueries, eq, isNull, schema, sql } from "@agenteschat/db";
import {
  archiveAgent,
  budgetPercent,
  checkGroupBudget,
  createAgent,
  createAgentGroup,
  createModelGateway,
  createRole,
  deleteAgent,
  deleteAgentGroup,
  drainOutbox,
  ForbiddenError,
  GROUP_BUDGET_JOB,
  groupSpendThisMonth,
  type JobHandler,
  listAgentGroups,
  type ModelGatewayDeps,
  mergeAgentGroups,
  moveAgentToGroup,
  noticeCategoryOf,
  orgUsageOverview,
  tellGroupBudget,
  updateAgentGroup,
  ValidationError,
} from "../src";
import { renderPush } from "../src/push-messages";
import { budgetPeriodOf } from "../src/usage";
import { addMember, type Fixture, setup } from "./fixtures";

/** A department's monthly budget: what it counts, who hears it is near or gone, and that it stops nobody. */

let f: Fixture;
afterEach(() => f?.close());

const USD = 1_000_000_000;
const newAgent = (name: string, groupId?: string, userId = f.owner.id) =>
  createAgent(
    f.db,
    userId,
    f.org.id,
    { name, handle: name.toLowerCase(), audienceMode: "everyone" },
    { model: "claude-sonnet-5-5" },
  ).then(async (a) => {
    if (groupId) await moveAgentToGroup({ db: f.db }, f.owner.id, f.org.id, a.id, { groupId });
    return a;
  });
const department = async (name: string, usd?: number) => {
  const made = (await createAgentGroup({ db: f.db }, f.owner.id, f.org.id, { name })).find((g) => g.name === name);
  if (!made) throw new Error("no department");
  if (usd !== undefined) await setBudget(made.id, usd);
  return made.id;
};
const setBudget = (groupId: string, usd: number | null, userId = f.owner.id) =>
  updateAgentGroup({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, groupId, {
    monthlyBudgetNanoUsd: usd === null ? null : usd * USD,
  });
const spend = (agentId: string, usd: number) =>
  f.db
    .insert(schema.agentBudgetPeriods)
    .values({ orgId: f.org.id, agentId, periodStart: budgetPeriodOf(new Date()), spentNanoUsd: usd * USD })
    .onConflictDoUpdate({
      target: [schema.agentBudgetPeriods.agentId, schema.agentBudgetPeriods.periodStart],
      set: { spentNanoUsd: usd * USD },
    });
/** What a call of the department's agents sets off, its job included. */
const tell = async (groupId: string, usd: number, now?: Date) => {
  await checkGroupBudget(f.db, { orgId: f.org.id, groupId, budgetNanoUsd: usd * USD }, now);
  await drainOutbox(f.db, { [GROUP_BUDGET_JOB]: f.handlers[GROUP_BUDGET_JOB] as JobHandler });
};
/** Ten minutes from now or ago, whichever is in this month: the same telling is queued once in ten. */
const apart = () => new Date(Date.now() + (new Date().getUTCDate() === 1 ? 1 : -1) * 600_000);
const open = () =>
  f.db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.kind, "department_budget"), isNull(schema.notifications.doneAt)));
const heard = async () => (await open()).map((r) => [r.userId, r.latest.percent]).sort();
const seenBy = async (userId: string, groupId: string) =>
  (await listAgentGroups(f.db, userId, f.org.id)).find((g) => g.id === groupId);

const gatewayWith = (more: Partial<ModelGatewayDeps>) =>
  createModelGateway({
    db: f.db,
    keyWrappers: [f.keyWrapper],
    platformCredentials: noPlatformCredentials,
    providers: { anthropic: f.provider },
    ...more,
  });
const callAs = (gateway: ReturnType<typeof gatewayWith>, agentId: string, personId?: string) =>
  gateway.stream({
    orgId: f.org.id,
    agentId,
    personId,
    system: "sys",
    messages: [{ role: "user", content: "hello" }],
    maxTokens: 100,
    onDelta: () => {},
  });

test("departments and the agents in none add up to the workspace's month, an agent two of them ask counted once", async () => {
  f = await setup({});
  const [sales, support] = [await department("Sales"), await department("Support")];
  const seller = await newAgent("Sol", sales);
  const helper = await newAgent("Hugo", support);
  // In Sales, and asked by a person of each.
  const shared = await newAgent("Shay", sales);
  const loose = await newAgent("Lou");
  const [a, b] = [await addMember(f.db, f.org.id, "member", "Ana"), await addMember(f.db, f.org.id, "member", "Bo")];
  for (const [agent, person] of [
    [seller, a],
    [helper, b],
    [shared, a],
    [shared, b],
    [loose, a],
  ] as const)
    await callAs(f.gateway, agent.id, person.id);
  const spent = async (agentId?: string) => {
    const [row] = await f.db
      .select({ sum: sql<string>`coalesce(sum(${schema.usageRecords.costNanoUsd}), 0)` })
      .from(schema.usageRecords)
      .where(
        and(eq(schema.usageRecords.orgId, f.org.id), agentId ? eq(schema.usageRecords.agentId, agentId) : undefined),
      );
    return Number(row?.sum);
  };
  // What Uso says the API spent this month: the total people see.
  const page = async () => (await orgUsageOverview(f.db, f.owner.id, f.org.id)).outlook?.spentUsd ?? -1;
  const together = (of: Map<string | null, number>) => [...of.values()].reduce((sum, n) => sum + n, 0);
  const parts = await groupSpendThisMonth(f.db, f.org.id);
  expect(await spent(shared.id)).toBeGreaterThan(0);
  expect(parts.get(sales)).toBe((await spent(seller.id)) + (await spent(shared.id)));
  expect(parts.get(support)).toBe(await spent(helper.id));
  expect(parts.get(null)).toBe(await spent(loose.id));
  expect(together(parts)).toBe(await spent());
  expect(await page()).toBeCloseTo(together(parts) / USD, 9);

  // Archiving one gives its department no room back. Moving one takes its month along.
  await archiveAgent(f.db, f.owner.id, f.org.id, seller.id);
  await moveAgentToGroup({ db: f.db }, f.owner.id, f.org.id, shared.id, { groupId: support });
  const after = await groupSpendThisMonth(f.db, f.org.id);
  expect(after.get(sales)).toBe(await spent(seller.id));
  expect(after.get(support)).toBe((await spent(helper.id)) + (await spent(shared.id)));
  expect(await page()).toBeCloseTo(together(parts) / USD, 9);
  const view = await orgUsageOverview(f.db, f.owner.id, f.org.id);
  // Its tokens stay in its department too, and it no longer works on the API.
  expect(view.agents.find((x) => x.agentId === seller.id)?.departmentId).toBe(sales);
  expect(view.agents.find((x) => x.agentId === helper.id)).not.toHaveProperty("departmentId");
  expect(view.outlook?.agents.map((x) => x.agentId)).not.toContain(seller.id);

  // Nor does deleting it.
  await deleteAgent({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, seller.id);
  expect(await groupSpendThisMonth(f.db, f.org.id)).toEqual(after);
  expect(await page()).toBeCloseTo(together(parts) / USD, 9);
});

test("who leads it and who covers hear 80% and 100% once each, in percent; a new budget ends that and starts again", async () => {
  f = await setup({});
  const id = await department("Sales", 100);
  const agent = await newAgent("Sol", id);
  const lead = await addMember(f.db, f.org.id, "member", "Lia");
  const backup = await addMember(f.db, f.org.id, "member", "Bia");
  await updateAgentGroup({ db: f.db }, f.owner.id, f.org.id, id, { leadUserId: lead.id, backupUserId: backup.id });
  const both = (percent: number) => [lead.id, backup.id].sort().map((user) => [user, percent]);

  await spend(agent.id, 79.9);
  await tell(id, 100);
  expect(await heard()).toEqual([]);
  await spend(agent.id, 80);
  await tell(id, 100);
  await spend(agent.id, 85);
  await tell(id, 100);
  expect(await heard()).toEqual(both(80));
  const [row] = await open();
  expect(row).toMatchObject({ waiting: false, source: { label: "Sales" } });
  // The whole sentence too, for an app that doesn't know the kind. Never an amount.
  expect(row?.latest.text).toBe("Sales usou 80% do orçamento deste mês.");
  expect(JSON.stringify(row)).not.toMatch(/usd|\$/i);
  expect(noticeCategoryOf("department_budget", false)).not.toBeNull();
  expect(renderPush("en", { kind: "department_budget", waiting: false, label: "Sales", text: "80%" })).toEqual({
    title: "Sales",
    body: "80%",
  });

  // Past it, the word that it was near goes.
  await spend(agent.id, 104);
  await tell(id, 100);
  await tell(id, 100);
  expect(await heard()).toEqual(both(104));

  await setBudget(id, 120);
  expect(await heard()).toEqual([]);
  await tell(id, 120);
  expect(await heard()).toEqual(both(86));
  // The same budget again changes nothing. None ends it.
  await setBudget(id, 120);
  expect(await heard()).toEqual(both(86));
  await setBudget(id, null);
  expect(await heard()).toEqual([]);
});

test("a budget raised while a call settles tells of nothing; put back in the same month, it is told again", async () => {
  f = await setup({});
  const id = await department("Sales", 100);
  const agent = await newAgent("Sol", id);
  await spend(agent.id, 90);
  // The call read $100, and the budget is $1,000 by the time it is looked at.
  await checkGroupBudget(f.db, { orgId: f.org.id, groupId: id, budgetNanoUsd: 100 * USD });
  await setBudget(id, 1_000);
  await tellGroupBudget({ db: f.db }, { orgId: f.org.id, groupId: id });
  expect(await heard()).toEqual([]);

  await setBudget(id, 120);
  await spend(agent.id, 130);
  await tell(id, 120);
  expect(await heard()).toEqual([[f.owner.id, 108]]);
  await setBudget(id, 1_000);
  expect(await heard()).toEqual([]);
  await setBudget(id, 120);
  await tell(id, 120, apart());
  expect(await heard()).toEqual([[f.owner.id, 108]]);
});

test("only a budget that is used up says 100%", async () => {
  f = await setup({});
  expect(budgetPercent(99.96, 100)).toBe(99.9);
  expect(budgetPercent(100.2, 100)).toBe(100.2);
  const id = await department("Sales", 100);
  const agent = await newAgent("Sol", id);
  await spend(agent.id, 99.96);
  await tell(id, 100);
  expect(await heard()).toEqual([[f.owner.id, 99]]);
  await spend(agent.id, 100.2);
  await tell(id, 100);
  expect(await heard()).toEqual([[f.owner.id, 100]]);
  // An agent that left took its month along: near the limit again, and no longer at it.
  await spend(agent.id, 85);
  await tell(id, 100, apart());
  expect(await open()).toMatchObject([{ groupKey: expect.stringContaining(":warning"), userId: f.owner.id }]);
});

test("with nobody leading it, or only who left or doesn't see it, who manages agents hears", async () => {
  f = await setup({});
  const admin = await addMember(f.db, f.org.id, "admin");
  const managers = [f.owner.id, admin.id].sort();
  const people = async () => (await heard()).map(([user]) => user);
  const id = await department("Sales", 10);
  const agent = await newAgent("Sol", id);
  await spend(agent.id, 9);
  await tell(id, 10);
  expect(await people()).toEqual(managers);

  const gone = await addMember(f.db, f.org.id, "member", "Gil");
  await updateAgentGroup({ db: f.db }, f.owner.id, f.org.id, id, { leadUserId: gone.id });
  await f.db.delete(schema.organizationMembers).where(eq(schema.organizationMembers.userId, gone.id));
  await setBudget(id, 11);
  await tell(id, 11);
  expect(await people()).toEqual(managers);

  // Only the owner talks to its one agent: the department isn't in this lead's list, so nothing names it to them.
  const blind = await addMember(f.db, f.org.id, "member", "Bel");
  await updateAgentGroup({ db: f.db }, f.owner.id, f.org.id, id, { leadUserId: blind.id });
  await f.db.update(schema.agents).set({ audienceMode: "owner" }).where(eq(schema.agents.id, agent.id));
  await setBudget(id, 12 - 1.5);
  await tell(id, 12 - 1.5);
  expect(await people()).not.toContain(blind.id);
});

test("amounts only for who sees money; setting one takes that right and managing agents", async () => {
  f = await setup({});
  const id = await department("Sales", 150);
  const agent = await newAgent("Sol", id);
  await spend(agent.id, 60);
  const member = await addMember(f.db, f.org.id, "member");
  expect(await seenBy(f.owner.id, id)).toMatchObject({
    budgetUsedPercent: 40,
    monthlyBudgetNanoUsd: 150 * USD,
    spentNanoUsd: 60 * USD,
  });
  const seen = await seenBy(member.id, id);
  expect(seen?.budgetUsedPercent).toBe(40);
  expect(seen).not.toHaveProperty("monthlyBudgetNanoUsd");
  expect(seen).not.toHaveProperty("spentNanoUsd");
  await expect(setBudget(id, 1, member.id)).rejects.toBeInstanceOf(ForbiddenError);

  // Someone who manages agents and sees no money changes the rest of a department, never its budget.
  const role = await createRole(f.db, f.owner.id, f.org.id, {
    name: "Keeper",
    permissions: ["manage_agents"],
  });
  await f.db.insert(schema.organizationMemberRoles).values({ orgId: f.org.id, userId: member.id, roleId: role.id });
  await expect(setBudget(id, 1, member.id)).rejects.toBeInstanceOf(ForbiddenError);
  await updateAgentGroup({ db: f.db }, member.id, f.org.id, id, { color: "teal" });
  expect(await seenBy(f.owner.id, id)).toMatchObject({ color: "teal", monthlyBudgetNanoUsd: 150 * USD });
  await expect(setBudget(id, 0)).rejects.toBeInstanceOf(ValidationError);
  await expect(setBudget(id, 10_000_000_000)).rejects.toBeInstanceOf(ValidationError);
});

test("merging keeps the budget of the one that stays, else takes the other's; a deleted one's notices end", async () => {
  f = await setup({});
  const [a, b, c] = [await department("A", 100), await department("B", 30), await department("C")];
  const budget = async (id: string) => (await seenBy(f.owner.id, id))?.monthlyBudgetNanoUsd;
  await spend((await newAgent("Bo", b)).id, 30);
  await tell(b, 30);
  expect(await heard()).toHaveLength(1);
  await mergeAgentGroups({ db: f.db }, f.owner.id, f.org.id, b, a);
  expect(await budget(a)).toBe(100 * USD);
  expect(await heard()).toEqual([]);
  await mergeAgentGroups({ db: f.db }, f.owner.id, f.org.id, a, c);
  expect(await budget(c)).toBe(100 * USD);
  await spend((await newAgent("Cy", c)).id, 60);
  await tell(c, 100);
  expect(await heard()).toHaveLength(1);
  await deleteAgentGroup({ db: f.db }, f.owner.id, f.org.id, c);
  expect(await heard()).toEqual([]);
});

test("a call pays for the check only in a department with a budget, and never fails or loses its record over it", async () => {
  f = await setup({});
  const asked: { groupId: string; budgetNanoUsd: number }[] = [];
  const errors = createFakeErrorReporter();
  let broken = false;
  const gateway = gatewayWith({
    errors,
    onGroupSpend: async ({ groupId, budgetNanoUsd }) => {
      asked.push({ groupId, budgetNanoUsd });
      if (broken) throw new Error("no answer");
    },
  });
  const id = await department("Sales");
  const [seller, loose] = [await newAgent("Sol", id), await newAgent("Lou")];
  const queries = async (agentId: string) => {
    await callAs(gateway, agentId);
    return (await countQueries(() => callAs(gateway, agentId))).queries;
  };
  const alone = await queries(loose.id);
  expect(await queries(seller.id)).toBe(alone);
  expect(asked).toEqual([]);

  await setBudget(id, 50);
  expect(await queries(loose.id)).toBe(alone);
  expect(asked).toEqual([]);
  // Its budget comes with the call's own statement: what the check asks is all it adds.
  expect(await queries(seller.id)).toBe(alone);
  expect(asked).toEqual([
    { groupId: id, budgetNanoUsd: 50 * USD },
    { groupId: id, budgetNanoUsd: 50 * USD },
  ]);

  broken = true;
  const records = () => f.db.select().from(schema.usageRecords).where(eq(schema.usageRecords.agentId, seller.id));
  const before = (await records()).length;
  expect((await callAs(gateway, seller.id)).costNanoUsd).toBeGreaterThan(0);
  expect(await records()).toHaveLength(before + 1);
  expect(errors.reports).toHaveLength(1);
});

test("the call that crosses a mark asks for nobody: the telling is a job, queued once", async () => {
  f = await setup({});
  const id = await department("Sales", 50);
  const agent = await newAgent("Sol", id);
  for (let i = 0; i < 8; i++) await addMember(f.db, f.org.id, "admin", `Admin ${i}`);
  const gateway = gatewayWith({ onGroupSpend: (e) => checkGroupBudget(f.db, e) });
  const queries = async () => (await countQueries(() => callAs(gateway, agent.id))).queries;
  await callAs(gateway, agent.id);
  const before = await queries();
  await spend(agent.id, 45);
  // Whether it was told, and the job.
  expect(await queries()).toBe(before + 2);
  const jobs = () => f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, GROUP_BUDGET_JOB));
  expect(await queries()).toBe(before + 2);
  expect((await jobs()).length).toBe(1);
  await tell(id, 50);
  expect(await heard()).toHaveLength(9);
  expect(await queries()).toBe(before + 1);
});

test("a department at its limit stops no agent", async () => {
  f = await setup({});
  const id = await department("Sales", 1);
  const agent = await newAgent("Sol", id);
  await spend(agent.id, 5);
  const gateway = gatewayWith({ onGroupSpend: (e) => checkGroupBudget(f.db, e) });
  await callAs(gateway, agent.id);
  expect((await callAs(gateway, agent.id)).text).toBeTruthy();
  await tell(id, 1);
  expect(await heard()).toEqual([[f.owner.id, 500]]);
});
