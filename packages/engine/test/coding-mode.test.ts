import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { launchCodingMode, setConnectionCodingMode } from "../src/coding/access";
import { ForbiddenError, ValidationError } from "../src/errors";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

/** A team's MCP connection whose server lists `tools`: T3 Code's launch tool makes it a coding app's. */
async function server(tools: string[]) {
  const [c] = await f.db
    .insert(schema.connectorConnections)
    .values({
      orgId: f.org.id,
      connector: `custom:${crypto.randomUUID()}`,
      label: "T3 Code",
      toolPrefix: `t3_${crypto.randomUUID().slice(0, 4)}`,
      serverUrl: "https://t3.example.com/mcp",
      authType: "none",
      createdByUserId: f.owner.id,
    })
    .returning();
  if (!c) throw new Error("no connection");
  if (tools.length)
    await f.db.insert(schema.customTools).values(tools.map((name) => ({ orgId: f.org.id, connectionId: c.id, name })));
  return c;
}

const launch = (targetId: string) =>
  launchCodingMode(f.db, { orgId: f.org.id, agentId: f.agent.id, provider: "t3", targetId });

test("a T3 Code connection's sessions run in Auto until someone who may change it chooses otherwise", async () => {
  f = await setup();
  const t3 = await server(["t3_thread_launch", "t3_thread_read"]);
  expect(await launch(t3.id)).toBe("auto");
  // A connection that is gone never opens in Auto.
  expect(await launch(crypto.randomUUID())).toBe("ask");

  const member = await addMember(f.db, f.org.id, "member", "sam");
  await expect(setConnectionCodingMode(f.db, member.id, f.org.id, t3.id, "full")).rejects.toBeInstanceOf(
    ForbiddenError,
  );
  // A hand-written call can't send a mode of its own.
  await expect(setConnectionCodingMode(f.db, f.owner.id, f.org.id, t3.id, "yolo" as "full")).rejects.toBeInstanceOf(
    ValidationError,
  );
  expect(await launch(t3.id)).toBe("auto");

  expect(await setConnectionCodingMode(f.db, f.owner.id, f.org.id, t3.id, "full")).toMatchObject({
    codingMode: "full",
  });
  await setConnectionCodingMode(f.db, f.owner.id, f.org.id, t3.id, "full");
  expect(await launch(t3.id)).toBe("full");
  const audit = await f.db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.action, "coding.mode_changed")));
  expect(audit.map((row) => [row.targetId, row.details])).toEqual([[t3.id, { from: "auto", to: "full" }]]);
});

test("a connection that starts no coding work takes no mode", async () => {
  f = await setup();
  const other = await server(["list_tickets"]);
  await expect(setConnectionCodingMode(f.db, f.owner.id, f.org.id, other.id, "full")).rejects.toBeInstanceOf(
    ValidationError,
  );
});

test("an agent set to Always ask launches every session asking, whatever its connection says", async () => {
  f = await setup();
  const t3 = await server(["t3_thread_launch"]);
  const level = (approvalsLevel: "always" | "never") =>
    f.db.update(schema.agents).set({ approvalsLevel, approvalsLevelOwn: true }).where(eq(schema.agents.id, f.agent.id));
  await level("always");
  expect(await launch(t3.id)).toBe("ask");
  await setConnectionCodingMode(f.db, f.owner.id, f.org.id, t3.id, "full");
  expect(await launch(t3.id)).toBe("ask");
  await level("never");
  expect(await launch(t3.id)).toBe("full");
  // An app that takes no mode launches as it always did.
  expect(
    await launchCodingMode(f.db, { orgId: f.org.id, agentId: f.agent.id, provider: "orca", targetId: t3.id }),
  ).toBe("ask");
});
