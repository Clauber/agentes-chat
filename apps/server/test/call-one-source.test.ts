import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters";
import { eq, queryTrace, schema, tracingLogger } from "@agenteschat/db";
import {
  enableCaches,
  handleMissionMcpCall,
  handleMissionMcpList,
  issueRunToolToken,
  type ToolContext,
} from "@agenteschat/engine";
import { browser, createTestServer, pairComputer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
const counts = tracingLogger.logQuery;
afterEach(async () => {
  tracingLogger.logQuery = counts;
  enableCaches(false);
  await t.close();
});

/** A run of an agent on its paired computer, with every tool source of the server. */
async function world() {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, embeddings: true });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  await t.db.insert(schema.agentScopes).values({ orgId, agentId, scope: "*" }).onConflictDoNothing();
  const { machineId } = await pairComputer(t, (path, init) => owner(`/api/app/organizations/${orgId}${path}`, init), {
    os: "linux",
    arch: "x64",
    runnerVersion: "1.0.0",
    protocol: MACHINE_PROTOCOL_VERSION,
  });
  await t.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, agentId));
  const [person] = await t.db.select({ id: schema.users.id }).from(schema.users);
  // Written straight to its table: posted, it would start a run of its own.
  const [message] = await t.db
    .insert(schema.messages)
    .values({ orgId, channelId, authorType: "person", authorUserId: person?.id, body: "hi" })
    .returning();
  if (!message || !person) throw new Error("no message");
  const at = { orgId, agentId, channelId, threadRootId: message.id, triggerMessageId: message.id };
  const [run] = await t.db
    .insert(schema.agentRuns)
    .values({ ...at, trigger: "mention", hop: 1, status: "running", brain: "claude_code", startedAt: new Date() })
    .returning();
  if (!run) throw new Error("no run");
  const ctx: ToolContext = { ...at, db: t.db, runId: run.id };
  return { ctx, machineId, personId: person.id };
}

type World = Awaited<ReturnType<typeof world>>;

/** A coding app the team connected, and the agent may use. */
async function connectCodingApp({ ctx: { orgId, agentId } }: World) {
  const [connection] = await t.db
    .insert(schema.connectorConnections)
    .values({
      orgId,
      connector: "custom:coding.example.com",
      label: "Coding",
      toolPrefix: "coding",
      serverUrl: "https://coding.example.com/mcp",
      authType: "none",
    })
    .returning();
  if (!connection) throw new Error("no connection");
  await t.db.insert(schema.customTools).values(
    ["t3_project_list", "t3_thread_launch", "t3_thread_read", "t3_thread_send", "t3_thread_interrupt"].map((name) => ({
      orgId,
      connectionId: connection.id,
      name,
      access: /_(list|read)$/.test(name) ? "read" : "write",
    })),
  );
  await t.db.insert(schema.agentScopes).values(
    ["read", "write"].map((access) => ({
      orgId,
      agentId,
      connectionId: connection.id,
      scope: `custom:${connection.id}:${access}`,
    })),
  );
}

test("a name a source says it alone gives comes from no other, and a call of it asks that source and no other", async () => {
  const w = await world();
  await connectCodingApp(w);
  const { sources } = t.engine.tools;
  const served = sources.flatMap((source) => (source.serves ?? []).map((name) => ({ name, source: source.name })));
  expect(served.map((s) => s.name)).toEqual(expect.arrayContaining(["permission_prompt", "run_code", "browser_do"]));
  // Named by two sources, or standing for a tool of another: never one source's alone.
  const shared = ["start_task", "get_context", "upload_artifact", "request_approval", "request_secret"];
  const standsFor = ["find_tools", "use_tool", "run_approved_action"];
  expect(served.filter((s) => [...shared, ...standsFor].includes(s.name))).toEqual([]);

  const asked: string[] = [];
  for (const source of sources) {
    const tools = source.tools.bind(source);
    source.tools = (...args) => {
      asked.push(source.name);
      return tools(...args);
    };
  }
  const seen = new Set<string>();
  const look = async (ctx: ToolContext) => {
    const gives = await Promise.all(sources.map(async (s) => ({ by: s.name, tools: await s.tools(ctx) })));
    for (const { name, source } of served) {
      const givers = gives.filter((g) => g.tools.some((tool) => tool.name === name)).map((g) => g.by);
      if (givers.length === 0) continue;
      seen.add(name);
      expect([name, ...givers]).toEqual([name, source]);
      asked.length = 0;
      // A widget's repeat with no widget is refused as soon as its tool is looked up: nothing of it runs.
      await t.engine.tools.invoke(ctx, { toolUseId: name, name, input: {} }, "none");
      expect([name, ...asked]).toEqual([name, source]);
    }
  };
  const bridged = { ...w.ctx, bridge: { machineId: w.machineId } };
  const everywhere = async () => {
    await look(w.ctx);
    await look(bridged);
    await look({ ...w.ctx, background: true });
  };
  // A shared browser it was given: the browser's tools are there while the computer is away.
  const set = (row: Partial<typeof schema.machines.$inferInsert>) =>
    t.db.update(schema.machines).set(row).where(eq(schema.machines.id, w.machineId));
  await set({ executors: {} });
  const { orgId, agentId } = w.ctx;
  const [profile] = await t.db
    .insert(schema.browserProfiles)
    .values({ orgId, name: "Shop", machineId: w.machineId })
    .returning();
  await t.db.insert(schema.browserProfileGrants).values({ orgId, profileId: profile?.id as string, agentId });
  await everywhere();
  await t.db.insert(schema.missions).values({
    orgId,
    agentId,
    machineId: w.machineId,
    channelId: w.ctx.channelId,
    threadRootId: w.ctx.threadRootId,
    title: "Tidy the docs",
    goal: "Every page reads well",
    status: "active",
    ownerId: w.personId,
    mainSessionId: crypto.randomUUID(),
  });
  // Each agent its own user there: programs may be kept running.
  await set({ executors: { mode: "system" } });
  const given = await Promise.all(sources.map((s) => s.tools(bridged)));
  expect(given.flat().filter((tool) => tool.name === "start_task")).toHaveLength(2);
  expect(given.flat().some((tool) => tool.name.startsWith("start_coding_task__"))).toBe(true);
  await everywhere();
  // Given only while a person's own browser is there.
  expect(served.map((s) => s.name).filter((name) => !seen.has(name))).toEqual(["personal_browser"]);
});

test("a call of one of our own tools through the bridge, on warm caches: few statements", async () => {
  const { ctx, machineId } = await world();
  const token = await issueRunToolToken(t.db, {
    orgId: ctx.orgId,
    agentId: ctx.agentId,
    machineId,
    runId: ctx.runId,
  });
  const deps = { db: t.db, pubsub: t.adapters.pubsub, tools: t.engine.tools } as Parameters<
    typeof handleMissionMcpList
  >[0];
  let calls = 0;
  const call = (tool: string, args: Record<string, unknown>) =>
    handleMissionMcpCall(deps, machineId, {
      type: "mcp.call",
      callId: `call-${++calls}`,
      taskId: "run",
      tool,
      args,
      token,
    });
  /** How many statements the call ran once everything it keeps in memory is there. */
  const statementsOf = async (tool: string, args: Record<string, unknown>) => {
    await call(tool, args);
    const store = { count: 0 };
    let statements = 0;
    tracingLogger.logQuery = () => {
      if (queryTrace.getStore() === store) statements++;
      counts();
    };
    const out = await queryTrace.run(store, () => call(tool, args));
    tracingLogger.logQuery = counts;
    expect(out.ok).toBe(true);
    return statements;
  };
  enableCaches();
  await handleMissionMcpList(deps, machineId, { type: "mcp.list", callId: "list", taskId: "run", token });
  const command = { tool_name: "Bash", input: { command: "ls -la" }, tool_use_id: "own-1" };
  const used = {
    permission_prompt: await statementsOf("permission_prompt", command),
    list_issues: await statementsOf("list_issues", {}),
  };
  expect(used.permission_prompt).toBeLessThanOrEqual(13);
  expect(used.list_issues).toBeLessThanOrEqual(14);
});
