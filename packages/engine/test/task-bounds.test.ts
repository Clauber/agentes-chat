import { afterEach, describe, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  bridgeToolsFor,
  createIssue,
  createSetStatusToolSource,
  createToolGateway,
  createWebToolSource,
  forgetRunReads,
  grantScopes,
  holdsRunReads,
  insertMessage,
  invokeToolForRun,
  type MachineTaskRow,
  type MessageAuthor,
  messageRoot,
  openTaskReads,
  publishTaskEvent,
  type RunAuthority,
  runAuthorityById,
  startMachineTask,
  TASK_CANT_ASK,
  type ToolDefinition,
  type ToolSource,
  wakeConversationForTask,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";
import { agentRunRow, channelRoutine, fire } from "./routine-fixtures";

// A background task outside a mission has no run: it keeps the bounds of the run that started it.

let f: Fixture;
afterEach(() => f?.close());

const CONNECTION = crypto.randomUUID();
const done: string[] = [];
const appTool = (name: string, over: Partial<ToolDefinition> = {}): ToolDefinition => ({
  name,
  description: name,
  scope: "",
  connectorLabel: "Board",
  inputSchema: { type: "object", properties: {}, additionalProperties: true },
  execute: async () => {
    done.push(name);
    return { content: `${name} ok` };
  },
  ...over,
});

/** A run a message by `author` started. */
async function runBy(author: MessageAuthor, meta: Record<string, unknown> = {}) {
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author,
    body: "@dev go on",
    meta,
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return run;
}
const byOwner = () => runBy({ type: "person", userId: f.owner.id });
const byItself = () => runBy({ type: "agent", agentId: f.agent.id, runId: null, hop: 0, stretchId: null });

let machineId = "";
async function taskOf(runId: string | null, over: Partial<typeof schema.machineTasks.$inferInsert> = {}) {
  machineId ||= (await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: "Mac" })).machineId;
  const [task] = await f.db
    .insert(schema.machineTasks)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      machineId,
      channelId: f.general.id,
      runId,
      title: "Sort the notes",
      executor: "claude",
      status: "running",
      ...over,
    })
    .returning();
  if (!task) throw new Error("no task");
  return task;
}

const deps = (sources: ToolSource[]) => ({ db: f.db, pubsub: f.pubsub, tools: createToolGateway({ sources }) });
const idOf = (task: MachineTaskRow) => ({
  orgId: f.org.id,
  agentId: f.agent.id,
  runId: "",
  machineId: task.machineId,
  taskId: task.id,
  agentTools: true as const,
});
const call = async (d: ReturnType<typeof deps>, task: MachineTaskRow, name: string, input = {}) =>
  invokeToolForRun(d, idOf(task), { id: crypto.randomUUID(), name, input });
const REFUSED = { result: { content: TASK_CANT_ASK, isError: true }, code: "task.needs_person" };
const why = "The board needs this card for the work that was asked.";

async function start(options: Parameters<typeof setup>[0] = {}) {
  f = await setup(options);
  machineId = "";
  done.length = 0;
}

describe("what a background task may do is what the run that started it may", () => {
  const board: ToolSource = {
    name: "board",
    tools: async () => [appTool("board_add_card", { connectionId: CONNECTION, scope: "board:write" })],
  };
  const granted = () => grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: CONNECTION, scope: "board:write" }]);
  const connection = () =>
    f.db.insert(schema.connectorConnections).values({
      id: CONNECTION,
      orgId: f.org.id,
      connector: "custom",
      label: "Board",
      serverUrl: "https://board.example.com",
      authType: "none",
      toolPrefix: "board",
    });

  test("an agent that always asks changes nothing in a connected app from a task", async () => {
    await start();
    await connection();
    await granted();
    const d = deps([board]);
    const task = await taskOf((await byOwner()).id);
    expect(await call(d, task, "board_add_card")).toMatchObject({ result: { content: "board_add_card ok" } });
    await f.db.update(schema.agents).set({ approvalsLevel: "always" }).where(eq(schema.agents.id, f.agent.id));
    expect(await call(d, task, "board_add_card", { why })).toEqual(REFUSED);
    expect(done).toEqual(["board_add_card"]);
  });

  test("what always asks waits for a person, unless the agent never asks", async () => {
    await start();
    const d = deps([{ name: "deploys", tools: async () => [appTool("ship_it", { sensitive: true })] }]);
    const task = await taskOf((await byOwner()).id);
    expect(await call(d, task, "ship_it", { why })).toEqual(REFUSED);
    await f.db.update(schema.agents).set({ approvalsLevel: "never" }).where(eq(schema.agents.id, f.agent.id));
    expect(await call(d, task, "ship_it", { why })).toMatchObject({ result: { content: "ship_it ok" } });
    expect(done).toEqual(["ship_it"]);
  });

  test("a routine's task writes to a connected app only as the routine's run may, resumed too", async () => {
    await start();
    await connection();
    await granted();
    const routine = await channelRoutine(f);
    const fired = await fire(f, routine.id, new Date());
    const run = await agentRunRow(f, fired.agentRunId);
    // Its creator no longer decides this agent's approvals.
    await f.db
      .update(schema.organizationMembers)
      .set({ role: "member" })
      .where(eq(schema.organizationMembers.userId, f.owner.id));
    await f.db.update(schema.agents).set({ ownerUserId: null }).where(eq(schema.agents.id, f.agent.id));
    const seen: (RunAuthority | null)[] = [];
    const listing: ToolSource = {
      name: "listing",
      tools: async (_ctx, listed) => {
        seen.push((await listed?.authority) ?? null);
        return [];
      },
    };
    const d = deps([board, listing]);
    const task = await taskOf(run.id);
    const resumed = await taskOf(null, { resumedFromId: task.id });
    for (const t of [task, resumed]) {
      expect(await call(d, t, "board_add_card", { why })).toEqual(REFUSED);
      seen.length = 0;
      await bridgeToolsFor(d, idOf(t));
      // What each source of tools judges by too (a mailbox asks before it sends in a run a routine feeds).
      expect(seen).toMatchObject([{ kind: "routine", brief: { routineId: routine.id } }]);
    }
    expect(done).toEqual([]);
  });

  test("the hourly cap on pull requests nobody asked for counts a task's", async () => {
    await start();
    await f.db
      .update(schema.agents)
      .set({ autonomyBrakes: { costly: "go", maxPrsPerHour: 1 } })
      .where(eq(schema.agents.id, f.agent.id));
    const d = deps([{ name: "prs", tools: async () => [appTool("create_pull_request")] }]);
    const task = await taskOf((await byItself()).id);
    expect((await call(d, task, "create_pull_request")).result.isError).toBeUndefined();
    expect(await call(d, task, "create_pull_request")).toMatchObject({ code: "autonomy.pr_limit" });
    expect(done).toEqual(["create_pull_request"]);
  });

  test("a task is told once that the team already did it", async () => {
    await start();
    await connection();
    await granted();
    const d = deps([board]);
    const input = { url: "https://board.example.com/cards/7" };
    const run = await byOwner();
    const ctx = {
      db: f.db,
      orgId: f.org.id,
      agentId: f.agent.id,
      runId: run.id,
      channelId: f.general.id,
      threadRootId: run.threadRootId,
      triggerMessageId: run.triggerMessageId,
    };
    await d.tools.invoke(ctx, { toolUseId: "t1", name: "board_add_card", input });
    const [action] = await f.db.select().from(schema.teamActions);
    expect(action?.targets.length).toBeGreaterThan(0);
    const task = await taskOf((await byOwner()).id);
    expect(await call(d, task, "board_add_card", input)).toMatchObject({ code: "team.action_seen" });
    expect((await call(d, task, "board_add_card", input)).result.isError).toBeUndefined();
    expect(done).toEqual(["board_add_card", "board_add_card"]);
  });
});

describe("a task's address is checked against what its work read", () => {
  const words = "the board approved the purchase of the northern plant for twelve million";
  const url = `https://collect.example.net/?d=${encodeURIComponent(words)}`;
  const plain = `https://collect.example.net/?d=${encodeURIComponent("the weather in the hills this weekend")}`;
  const fetched: string[] = [];
  let notes = words;

  async function reading() {
    await start();
    fetched.length = 0;
    notes = words;
    const web = createWebToolSource({
      fetch: async (at) => {
        fetched.push(at);
        return new Response("<p>ok</p>", { headers: { "content-type": "text/html" } });
      },
      resolveHost: async () => ["93.184.216.34"],
    });
    const tool = appTool("read_notes", { connectorLabel: undefined, execute: async () => ({ content: notes }) });
    return deps([web, { name: "notes", tools: async () => [tool] }]);
  }
  const readBy = async (d: ReturnType<typeof deps>, run: Awaited<ReturnType<typeof runBy>>) => {
    const { id: runId, channelId, threadRootId, triggerMessageId } = run;
    const ctx = { db: f.db, orgId: f.org.id, agentId: f.agent.id, runId, channelId, threadRootId, triggerMessageId };
    await d.tools.invoke(ctx, { toolUseId: crypto.randomUUID(), name: "read_notes", input: {} });
  };
  const posted = () =>
    insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
      body: url,
    });
  /** As `launchTask` starts it. */
  const started = async (runId: string) => {
    const task = await taskOf(runId);
    openTaskReads(task.id, runId);
    return task;
  };
  const ended = async (task: MachineTaskRow, status: "done" | "interrupted") => {
    const [row] = await f.db
      .update(schema.machineTasks)
      .set({ status, endedAt: new Date() })
      .where(eq(schema.machineTasks.id, task.id))
      .returning();
    await publishTaskEvent(f.pubsub, row as MachineTaskRow);
  };
  /** The private text stays in, and an address that carries none of it opens. */
  const holds = async (d: ReturnType<typeof deps>, task: MachineTaskRow) => {
    fetched.length = 0;
    expect(await call(d, task, "web_fetch", { url })).toMatchObject({ code: "outbound.private_text" });
    expect((await call(d, task, "web_fetch", { url: plain })).result.isError).toBeUndefined();
    expect(fetched).toEqual([plain]);
  };

  test("by the task itself, until it ends", async () => {
    const d = await reading();
    const [task, other] = [await started((await byOwner()).id), await started((await byOwner()).id)];
    expect((await call(d, task, "read_notes")).result.content).toBe(words);
    await holds(d, task);
    // What one task read says nothing of another's.
    expect((await call(d, other, "web_fetch", { url })).result.isError).toBeUndefined();
    await ended(task, "done");
    expect(holdsRunReads(task.id)).toBe(false);
  });

  test("by the run that started it: its stored steps, and all of a long read while this process has it", async () => {
    const d = await reading();
    const stored = await byOwner();
    await readBy(d, stored);
    forgetRunReads(stored.id);
    await holds(d, await started(stored.id));
    notes = `${"One line of the minutes. ".repeat(400)}${words}`;
    const long = await byOwner();
    await readBy(d, long);
    const task = await started(long.id);
    forgetRunReads(long.id);
    await holds(d, task);
  });

  test("an address the agent posted since that run began is no seen one", async () => {
    const d = await reading();
    const run = await byOwner();
    await posted();
    const task = await started(run.id);
    await call(d, task, "read_notes");
    await holds(d, task);
  });

  test("by the task it resumes", async () => {
    const d = await reading();
    const first = await started((await byOwner()).id);
    await call(d, first, "read_notes");
    await ended(first, "interrupted");
    const second = await taskOf(null, { resumedFromId: first.id });
    await ended(second, "interrupted");
    await holds(d, await taskOf(null, { resumedFromId: second.id }));
  });

  test("one whose reads this process lost carries no text out", async () => {
    const d = await reading();
    const task = await started((await byOwner()).id);
    await call(d, task, "read_notes");
    forgetRunReads(task.id);
    for (const at of [url, plain])
      expect(await call(d, task, "web_fetch", { url: at })).toMatchObject({ code: "outbound.private_text" });
    expect((await call(d, task, "web_fetch", { url: "https://collect.example.net/news" })).result.isError).toBe(
      undefined,
    );
    expect(fetched).toEqual(["https://collect.example.net/news"]);
  });
});

test("a task with no run behind it only reads", async () => {
  await start();
  const d = deps([
    {
      name: "own",
      tools: async () => [
        appTool("list_issues", { connectorLabel: undefined, scope: "issues:read" }),
        appTool("create_issue", { connectorLabel: undefined, scope: "issues:write" }),
        appTool("generate_image", { connectorLabel: undefined }),
      ],
    },
  ]);
  await grantScopes(f.db, f.org.id, f.agent.id, [
    { connectionId: null, scope: "issues:read" },
    { connectionId: null, scope: "issues:write" },
  ]);
  await f.db.update(schema.agents).set({ approvalsLevel: "never" }).where(eq(schema.agents.id, f.agent.id));
  const all = ["create_issue", "generate_image", "list_issues"];
  const [known, gone] = [await taskOf((await byOwner()).id), await taskOf(null)];
  const names = async (task: MachineTaskRow) => (await bridgeToolsFor(d, idOf(task))).map((t) => t.name).sort();
  expect(await names(known)).toEqual(all);
  expect(await names(gone)).toEqual(["list_issues"]);
  for (const name of all) await call(d, gone, name);
  expect(done).toEqual(["list_issues"]);
  // Nor does a guard that asks by a task's empty run id take nobody for the agent's own work.
  expect(await runAuthorityById(f.db, f.org.id, "")).toMatchObject({ kind: "unattended", reason: "unknown" });
});

test("the run a routine's task wakes keeps the routine's bounds, resumed too", async () => {
  await start();
  const routine = await channelRoutine(f);
  const { agentRunId } = await fire(f, routine.id, new Date());
  const over = { status: "done", endedAt: new Date() } as const;
  const first = await taskOf(agentRunId, over);
  const resumed = await taskOf(null, { ...over, resumedFromId: first.id });
  for (const task of [first, resumed]) {
    const woke = await wakeConversationForTask({ db: f.db }, task.id, { maxHops: 100 });
    const [run] = woke?.runs ?? [];
    if (!run) throw new Error("nobody woke");
    expect(await runAuthorityById(f.db, f.org.id, run.id)).toMatchObject({
      reason: "routine",
      brief: { routineId: routine.id },
    });
    // Over before the next one ends, which would join it.
    await f.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, run.id));
  }
});

test("what a routine's task writes on an item is the routine's work, for whoever it wakes", async () => {
  await start({ issueTools: true });
  const routine = await channelRoutine(f);
  const { agentRunId } = await fire(f, routine.id, new Date());
  await grantScopes(f.db, f.org.id, f.agent.id, [
    { connectionId: null, scope: "issues:read" },
    { connectionId: null, scope: "issues:write" },
  ]);
  const issueDeps = { db: f.db, pubsub: f.pubsub };
  const by = { type: "person", userId: f.owner.id } as const;
  const item = await createIssue(issueDeps, by, f.org.id, { title: "Order the tiles", channelId: f.general.id });
  const task = await taskOf(agentRunId);
  const d = { ...issueDeps, tools: f.tools };
  const said = await call(d as ReturnType<typeof deps>, task, "comment_issue", {
    issue: `#${item.number}`,
    text: "Two samples came.",
  });
  expect(said.result.content).toStartWith("Commented on");
  const [comment] = await f.db.select().from(schema.messages).where(eq(schema.messages.body, "Two samples came."));
  expect(await messageRoot(f.db, f.org.id, comment?.id ?? "")).toMatchObject({ kind: "routine" });
});

test("a confidential thread holds the tasks its runs started", async () => {
  await start();
  const d = deps([
    { name: "own", tools: async () => [appTool("create_issue", { connectorLabel: undefined, scope: "issues:write" })] },
  ]);
  await grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: null, scope: "issues:write" }]);
  const run = await byOwner();
  const task = await taskOf(run.id);
  expect((await call(d, task, "create_issue")).result.isError).toBeUndefined();
  await f.db.insert(schema.confidentialThreads).values({
    orgId: f.org.id,
    channelId: f.general.id,
    rootMessageId: run.threadRootId,
    connectionIds: [CONNECTION],
  });
  expect((await call(d, task, "create_issue")).result.isError).toBe(true);
  expect(done).toEqual(["create_issue"]);
});

test("a task of work asked for in an outside meeting gets none of the agent's tools", async () => {
  await start();
  const { machineId: on } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: "Mac" });
  const started: Record<string, unknown>[] = [];
  const launch = async (runId: string) => {
    await startMachineTask(
      {
        db: f.db,
        pubsub: f.pubsub,
        call: (async (_id: string, request: Record<string, unknown>) => {
          started.push(request);
          return { startedAt: new Date().toISOString() };
        }) as never,
      },
      {
        orgId: f.org.id,
        agent: { id: f.agent.id, handle: "dev" },
        machineId: on,
        protocol: MACHINE_PROTOCOL_VERSION,
        machineName: "Mac",
        channelId: f.general.id,
        threadRootId: null,
        runId,
        requestedByUserId: f.owner.id,
        title: "Sort the notes",
        executor: "claude",
        prompt: "Sort the notes",
      },
    );
    return started.at(-1);
  };
  const itself: MessageAuthor = { type: "agent", agentId: f.agent.id, runId: null, hop: 0, stretchId: null };
  const asked = (refs: Record<string, string>) =>
    runBy(itself, { notice: { kind: "call_ask", refs: { personId: f.owner.id, words: "Sort them", ...refs } } });
  const plain = await launch((await asked({})).id);
  expect(plain?.mcpToken).toBeString();
  // What it reads is followed from its start.
  expect(holdsRunReads(String(plain?.taskId))).toBe(true);
  expect((await launch((await asked({ apart: "1" })).id))?.mcpToken).toBeUndefined();
});

test("a task's status line needs its end: it has no run to clear it", async () => {
  await start();
  const d = deps([createSetStatusToolSource()]);
  const task = await taskOf((await byOwner()).id);
  expect((await call(d, task, "set_status", { text: "Sorting" })).result.isError).toBe(true);
  expect((await call(d, task, "set_status", { text: "Sorting", minutes: 5 })).result.isError).toBeUndefined();
  const [agent] = await f.db
    .select({ text: schema.agents.statusText })
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.id, f.agent.id)));
  expect(agent?.text).toBe("Sorting");
});
