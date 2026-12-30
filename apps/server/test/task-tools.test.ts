import { expect, test } from "bun:test";
import { createFakeVoiceService } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { type BridgeIdentity, bridgeToolsFor, insertMessage, invokeToolForRun } from "@agenteschat/engine";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

test("a background task's tools work with no run and no message behind them", async () => {
  const t = await createTestServer({ voice: createFakeVoiceService() });
  const b = browser(t);
  await signUp(b, "ana@example.com");
  const { orgId, channelId, agentId } = await seedOrg(b);
  const [ana] = await t.db.select().from(schema.users);
  if (!ana) throw new Error("no person");
  const [machine] = await t.db
    .insert(schema.machines)
    .values({ orgId, name: "Laptop", pairedByUserId: ana.id })
    .returning();
  if (!machine) throw new Error("no machine");
  const asked = await insertMessage(t.db, {
    orgId,
    channelId,
    author: { type: "person", userId: ana.id },
    body: "sort the notes",
  });
  const [run] = await t.db
    .insert(schema.agentRuns)
    .values({
      orgId,
      agentId,
      channelId,
      threadRootId: asked.id,
      triggerMessageId: asked.id,
      trigger: "mention",
      hop: 1,
      status: "done",
    })
    .returning();
  const [task] = await t.db
    .insert(schema.machineTasks)
    .values({
      orgId,
      agentId,
      channelId,
      machineId: machine.id,
      runId: run?.id,
      title: "Sort",
      executor: "claude",
      status: "running",
    })
    .returning();
  if (!task) throw new Error("no task");
  const deps = { db: t.db, pubsub: t.adapters.pubsub, tools: t.engine.tools };
  const id: BridgeIdentity = {
    orgId,
    agentId,
    runId: "",
    machineId: machine.id,
    taskId: task.id,
    agentTools: true,
  };

  const names = (await bridgeToolsFor(deps, id)).map((tool) => tool.name);
  expect(names).toContain("create_artifact");
  // They post from the run, or point at the message it answers.
  for (const name of ["react", "start_poll", "ask_agent", "tell_agent", "create_widget", "propose_agent"])
    expect(names).not.toContain(name);
  // They change how the team works on what a person typed: from a task they never could.
  for (const name of ["create_skill", "update_skill", "create_channel", "workspace_action", "request_approval"])
    expect(names).not.toContain(name);

  // It would pause a run for an answer that never reaches a task.
  expect((await invokeToolForRun(deps, id, { id: "call-0", name: "browser_solve", input: {} })).code).toBe(
    "tool.unknown",
  );

  const made = await invokeToolForRun(deps, id, {
    id: "call-1",
    name: "create_artifact",
    input: { title: "Notes", kind: "document", markdown: "# Notes" },
  });
  expect(made.result.content).toStartWith('Saved "Notes"');
  expect(await t.db.select({ runId: schema.artifactVersions.runId }).from(schema.artifactVersions)).toEqual([
    { runId: run?.id ?? "" },
  ]);

  // What it spends is recorded for the agent, with no run.
  await t.engine.gateway.recordExternalUsage({
    orgId,
    agentId,
    runId: "",
    kind: "agent",
    provider: "web",
    model: "search",
    inputTokens: 0,
    outputTokens: 0,
    costNanoUsd: 0,
  });
  const usage = await t.db.select().from(schema.usageRecords).where(eq(schema.usageRecords.provider, "web"));
  expect(usage).toMatchObject([{ agentId, runId: null }]);
  await t.close();
});
