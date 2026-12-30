import { afterAll, beforeAll, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { type Database, eq, rowsOf, schema, sql } from "../src/index";
import { storableJson, storeAnyText } from "../src/storable";
import { createTestDatabase } from "./pglite";

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
});
afterAll(() => close());

/** A NUL, both halves of a pair alone, a whole pair, a color code, and text that only spells an escape. */
const ODD = "a\0b \ud83dc \udc1d \u{1f41d} \u001b[1m \\u0000 \\ud83d é";
const KEPT = "a\ufffdb \ufffdc \ufffd \u{1f41d} \u001b[1m \\u0000 \\ud83d é";

test("text Postgres refuses is stored with the replacement character, whichever way it goes in", async () => {
  await db.transaction(async (tx) => {
    const [org] = await tx.insert(schema.organizations).values({ name: ODD }).returning();
    const orgId = org?.id as string;
    expect(org?.name).toBe(KEPT);
    const [machine] = await tx
      .insert(schema.machines)
      .values({ orgId, name: "Mac", audienceUserIds: [ODD, "plain"] })
      .returning();
    expect(machine?.audienceUserIds).toEqual([KEPT, "plain"]);
    const [call] = await tx
      .insert(schema.machineMcpCalls)
      .values({ orgId, machineId: machine?.id as string, callId: "c1", result: { [ODD]: [ODD] } })
      .returning();
    expect(call?.result).toEqual({ [KEPT]: [KEPT] });
  });
  const [row] = rowsOf<Record<string, unknown>>(
    await db.execute(sql`select ${JSON.stringify([ODD])}::jsonb as jsonb, ${JSON.stringify([ODD])}::json ->> 0 as json,
      ${ODD}::varchar as varchar, jsonb_build_array(${ODD}::text) as built`),
  );
  expect(row).toEqual({ jsonb: [KEPT], json: KEPT, varchar: KEPT, built: [KEPT] });
});

test("a computer's reply is read as it was given, and one Postgres takes is stored as itself", async () => {
  const [org] = await db.insert(schema.organizations).values({ name: "Acme" }).returning();
  const values = { orgId: org?.id as string, machineId: crypto.randomUUID(), request: { op: "exec" } };
  for (const stdout of [ODD, "plain"]) {
    const reply = { ok: true, data: { stdout } };
    const [made] = await db
      .insert(schema.machineRpc)
      .values({ ...values, reply })
      .returning();
    const [read] = await db
      .select({ reply: schema.machineRpc.reply, stdout: sql`${schema.machineRpc.reply} #>> '{data,stdout}'` })
      .from(schema.machineRpc)
      .where(eq(schema.machineRpc.id, made?.id as string));
    expect(read).toEqual({ reply, stdout: stdout === ODD ? null : stdout });
    const [marked] = await db
      .update(schema.machineRpc)
      .set({ reply: sql`jsonb_set(${schema.machineRpc.reply}, '{gone}', 'true')` })
      .where(eq(schema.machineRpc.id, made?.id as string))
      .returning();
    expect(marked?.reply).toEqual({ ...reply, gone: true });
  }
});

test("postgres.js keeps the serializers it and Drizzle set, each followed by the cleaning", () => {
  const client = postgres("postgres://nobody@localhost:1/none");
  const { serializers } = client.options;
  storeAnyText(serializers);
  drizzle(client);
  // As postgres.js sets it once it has read the server's array types.
  serializers[1009] = (list: unknown) => (Array.isArray(list) ? `{${list.join(",")}}` : list);
  expect(serializers[1009]?.(["a\0", "b"])).toBe("{a\ufffd,b}");
  expect(serializers[1009]?.('{"a\0"}')).toBe('{"a\ufffd"}');
  expect(serializers[3802]?.('{"a":"\\u0000"}')).toBe('{"a":"\\ufffd"}');
  expect(serializers[25]?.("a\0")).toBe("a\ufffd");
  expect(serializers[25]?.(7)).toBe("7");
});

test("a pair written as escapes stays a pair", () => {
  expect(JSON.parse(storableJson('"\\ud83d\\ud83d\\udc1d\\uDC1D"'))).toBe("\ufffd\u{1f41d}\ufffd");
});
