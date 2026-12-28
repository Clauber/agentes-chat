import { expect, test } from "bun:test";
import { rowsOf, sql } from "@agenteschat/db";
import { followsThreadSql } from "../src/follows";
import { setup } from "./fixtures";

test("whether a person wrote in a thread is one look in an index of both", async () => {
  const f = await setup();
  await f.db.execute(sql`set enable_seqscan = off`);
  const root = sql`${crypto.randomUUID()}::uuid`;
  const plan = rowsOf<{ "QUERY PLAN": string }>(
    await f.db.execute(sql`explain select ${followsThreadSql(f.org.id, f.owner.id, root)} as following`),
  ).map((r) => r["QUERY PLAN"]);
  await f.close();
  // By the thread alone Postgres reads all of it, by the person alone everything they ever wrote.
  const wrote = plan.filter((line) => /Index Cond: .*\bthread_id = /.test(line));
  expect(wrote.length).toBeGreaterThan(0);
  expect(wrote.filter((line) => !line.includes("author_user_id = "))).toEqual([]);
});
