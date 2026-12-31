import { expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { and, eq, isAnyOf, planOnce, schema, sql } from "../src/index";
import { keepMarkedPlans } from "../src/plan-once";
import { createTestDatabase } from "./pglite";

const text = (q: ReturnType<typeof planOnce>) => new PgDialect().sqlToQuery(q).sql;

test("a marked read goes named, with its connection to itself; every other goes as Drizzle sent it", () => {
  const sent: { prepare?: boolean; onexecute?: () => unknown }[] = [];
  const client = { unsafe: (_text: string, _args: unknown, options: object) => sent.push(options) };
  keepMarkedPlans(client as unknown as Parameters<typeof keepMarkedPlans>[0]);
  const { unsafe } = client as unknown as { unsafe: (text: string, args: unknown[], options?: object) => void };
  unsafe(text(planOnce(sql`select ${1}`)), [1], { prepare: false, simple: true });
  expect(sent[0]).toEqual({ prepare: true, simple: true, onexecute: expect.any(Function) } as never);
  expect(sent[0]?.onexecute?.()).toBe(false);
  const begins = { onexecute: () => "reserved" };
  unsafe("begin ", [], begins);
  expect(sent[1]).toBe(begins as never);
});

test("the mark leaves the statement as it is, in a query builder's condition too", () => {
  expect(text(planOnce(sql`select ${1}`))).toBe("/* plan once */ select $1");
  const { channels } = schema;
  expect(text(planOnce(and(eq(channels.orgId, "a"), eq(channels.name, "b"))))).toMatch(
    /^\/\* plan once \*\/ \(.+ = \$1 and .+ = \$2\)$/,
  );
});

test("a list of any length is one parameter, and an empty one finds nothing", async () => {
  const { db, close } = await createTestDatabase();
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await db.insert(schema.organizations).values(ids.map((id) => ({ id, name: "Acme" })));
  const found = async (list: string[]) => {
    const rows = await db.select().from(schema.organizations).where(isAnyOf(schema.organizations.id, list));
    return rows.map((r) => r.id).sort();
  };
  try {
    expect(await found(ids.slice(1))).toEqual(ids.slice(1).sort());
    expect(await found([])).toEqual([]);
    // The rows come from the list alone: the workspace's index stays out of it.
    const { agentRuns } = schema;
    const listed = isAnyOf(agentRuns.id, ids, { check: eq(agentRuns.orgId, ids[0] as string) });
    await db.execute(sql`set enable_seqscan = off`);
    const plan = JSON.stringify(await db.execute(sql`explain (costs off) select 1 from ${agentRuns} where ${listed}`));
    expect(plan).toMatch(/Index Cond: \(id = ANY/);
    expect(plan).toMatch(/Filter: CASE WHEN \(org_id = /);
  } finally {
    await close();
  }
  expect(text(isAnyOf(sql`n`, [1, 2], { type: "integer" }))).toBe("n = any($1::integer[])");
  expect(text(isAnyOf(sql`n`, [], { type: "integer" }))).toBe("n = any($1::integer[])");
});
