import { expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { and, eq, planOnce, schema, sql } from "../src/index";
import { keepMarkedPlans } from "../src/plan-once";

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
