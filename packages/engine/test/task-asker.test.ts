import { afterEach, beforeEach, expect, test } from "bun:test";
import type { PubSub } from "@agenteschat/adapters";
import { type Database, eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  createArtifact,
  createDashboard,
  createDashboardToolSource,
  createToolGateway,
  createWebToolSource,
  createWidget,
  type DashboardDeps,
  grantScopes,
  insertMessage,
  invokeToolForRun,
  type ToolGateway,
} from "../src";
import { typedPersonBehindCall } from "../src/requester";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";
import { channelRoutine } from "./routine-fixtures";

// A background task sees and does for the person behind the run that started it, never for the agent's owner.

let f: Fixture;
let bia: { id: string };
let machineId: string;
beforeEach(async () => {
  const dashboards = { db: undefined as unknown as Database, pubsub: undefined as unknown as PubSub } as DashboardDeps;
  f = await setup({
    toolSources: [createDashboardToolSource(dashboards)],
    artifactTools: true,
    scheduleTools: true,
    skillTools: true,
    wikiTools: true,
  });
  Object.assign(dashboards, { db: f.db, pubsub: f.pubsub });
  bia = await addMember(f.db, f.org.id, "member", "bia");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
  ({ machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: "Mac" }));
  await grantScopes(
    f.db,
    f.org.id,
    f.agent.id,
    ["schedule:write", "drive:write", "drive:read", "skills:read", "wiki:read", "wiki:write"].map((scope) => ({
      connectionId: null,
      scope,
    })),
  );
});
afterEach(() => f?.close());

/** A run `userId` asked for in #general, and a task it started. */
async function runAndTask(userId: string) {
  const asked = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId },
    body: "@dev go on",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: asked.id,
      triggerMessageId: asked.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return { run, task: await taskOf(run.id) };
}

async function taskOf(runId: string | null) {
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
    })
    .returning();
  if (!task) throw new Error("no task");
  return task;
}

const call = async (taskId: string, name: string, input = {}, tools = f.tools) =>
  (
    await invokeToolForRun(
      { db: f.db, pubsub: f.pubsub, tools },
      { orgId: f.org.id, agentId: f.agent.id, runId: "", machineId, taskId, agentTools: true },
      { id: crypto.randomUUID(), name, input },
    )
  ).result;

async function inRun(run: typeof schema.agentRuns.$inferSelect, name: string, input = {}) {
  const { id: runId, channelId, threadRootId, triggerMessageId } = run;
  const ctx = { db: f.db, orgId: f.org.id, agentId: f.agent.id, runId, channelId, threadRootId, triggerMessageId };
  const out = await (f.tools as ToolGateway).invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
  if (out.type !== "result") throw new Error(out.type);
  return out.output;
}

test("a board only the agent's owner sees is none of another person's task", async () => {
  const board = await createDashboard({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, {
    title: "Payroll",
    audience: "private",
    editPolicy: "owner",
  });
  await f.db.update(schema.dashboards).set({ ownerAgentId: f.agent.id }).where(eq(schema.dashboards.id, board.id));
  const widget = await createWidget({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, board.id, {
    agentId: f.agent.id,
    title: "Total",
    prompt: "Add up the salaries",
    format: "auto",
    schedule: "manual",
  });
  const calls = [
    ["list_dashboards", {}],
    ["read_widget", { widget_id: widget.id }],
    ["share_dashboard", { dashboard_id: board.id, edit: "viewers" }],
  ] as const;
  const { run, task } = await runAndTask(bia.id);
  const gone = await taskOf(null);
  for (const [name, input] of calls) {
    const said = await call(task.id, name, input);
    expect(said.content).toBe((await inRun(run, name, input)).content);
    expect(said.content).not.toMatch(/Payroll|salaries/);
    // With that run gone nobody stands in for it, the owner least of all.
    expect((await call(gone.id, name, input)).isError).toBe(true);
  }
  const [row] = await f.db.select().from(schema.dashboards).where(eq(schema.dashboards.id, board.id));
  expect(row?.editPolicy).toBe("owner");
  // The owner's own task reads it.
  const own = await runAndTask(f.owner.id);
  expect((await call(own.task.id, "list_dashboards")).content).toContain("Payroll");
});

test("a routine that reports in someone's direct conversation is none of another person's task", async () => {
  await channelRoutine(f, { prompt: "Read my notes on the merger.", target: { type: "dm" } });
  const { run, task } = await runAndTask(bia.id);
  for (const input of [{}, { agent: "all" }]) {
    const said = await call(task.id, "list_routines", input);
    expect(said.content).toBe((await inRun(run, "list_routines", input)).content);
    expect(said.content).not.toContain("merger");
  }
  expect((await call((await taskOf(null)).id, "list_routines")).content).not.toContain("merger");
  expect((await call((await runAndTask(f.owner.id)).task.id, "list_routines")).content).toContain("merger");
});

test("a task changes files as its run may, and what it saves names that run", async () => {
  const theirs = await runAndTask(f.owner.id);
  const file = await createArtifact(
    f.artifactDeps,
    { type: "agent", agentId: f.agent.id, channelId: f.general.id, runId: theirs.run.id },
    f.org.id,
    { title: "Plan", content: { kind: "document", markdown: "# Plan" } },
  );
  const { run, task } = await runAndTask(bia.id);
  const input = { artifact_ids: [file.id] };
  const said = await call(task.id, "delete_files", input);
  expect(said.content).toBe((await inRun(run, "delete_files", input)).content);
  const live = await f.db.select().from(schema.artifacts).where(eq(schema.artifacts.id, file.id));
  expect(live[0]?.deletedAt).toBeNull();

  await call(task.id, "create_artifact", { title: "Notes", kind: "document", markdown: "# Notes" });
  const versions = await f.db.select().from(schema.artifactVersions);
  expect(versions.map((v) => v.runId).sort()).toEqual([theirs.run.id, run.id].sort());
});

test("a file of another run's reaches the shared Drive from a run, not from a task: nobody kept what that one read", async () => {
  await f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, f.general.id));
  const { run } = await runAndTask(f.owner.id);
  const make = () =>
    createArtifact(
      f.artifactDeps,
      { type: "agent", agentId: f.agent.id, channelId: f.general.id, runId: run.id },
      f.org.id,
      { title: "Plan", content: { kind: "document", markdown: "# Plan" } },
    );
  const [one, other] = [await make(), await make()];
  const next = await runAndTask(f.owner.id);
  const change = (id: string) => ({ artifact_id: id, shared_drive: true, note: "For all" });
  await call(next.task.id, "update_artifact", change(one.id));
  await inRun(next.run, "update_artifact", change(other.id));
  const rows = await f.db.select().from(schema.artifacts);
  expect(rows.find((r) => r.id === one.id)?.channelId).toBe(f.general.id);
  expect(rows.find((r) => r.id === other.id)?.channelId).toBeNull();
});

test("what a person's task writes in the wiki is at their request, and is not their typed word", async () => {
  const { task } = await runAndTask(f.owner.id);
  expect((await call(task.id, "create_wiki_page", { title: "Suppliers", body: "Two." })).isError).toBeUndefined();
  expect((await call((await taskOf(null)).id, "create_wiki_page", { title: "Other", body: "x" })).isError).toBe(true);
  const [page, ...more] = await f.db.select().from(schema.wikiPages);
  expect([page?.title, more.length]).toEqual(["Suppliers", 0]);
  const bridge = { machineId, taskId: task.id, startedByRunId: task.runId ?? "" };
  expect(
    await typedPersonBehindCall({ db: f.db, orgId: f.org.id, runId: "", triggerMessageId: "", bridge }),
  ).toBeNull();
});

test("a task is not given its person's own skill", async () => {
  await f.db.insert(schema.skills).values({
    orgId: f.org.id,
    slug: "my-way",
    name: "my-way",
    description: "How I do it",
    body: "Only for me.",
    source: "manual",
    ownerUserId: f.owner.id,
  });
  const { run, task } = await runAndTask(f.owner.id);
  expect((await inRun(run, "load_skill", { name: "my-way" })).content).toContain("Only for me.");
  expect((await call(task.id, "load_skill", { name: "my-way" })).content).not.toContain("Only for me.");
});

test("a page one task fetched is not another's", async () => {
  let version = 0;
  const web = createWebToolSource({
    fetch: async () =>
      new Response(`<p>version ${++version} of the list</p>`, { headers: { "content-type": "text/html" } }),
    resolveHost: async () => ["93.184.216.34"],
  });
  const tools = createToolGateway({ sources: [web] });
  const [one, two] = [(await runAndTask(f.owner.id)).task.id, (await runAndTask(f.owner.id)).task.id];
  const url = "https://news.example.com/list";
  const part = { url, find: "version" };
  expect((await call(one, "web_fetch", { url }, tools)).content).toContain("version 1");
  expect((await call(two, "web_fetch", part, tools)).content).toContain("version 2");
  expect((await call(one, "web_fetch", part, tools)).content).toContain("version 1");
});
