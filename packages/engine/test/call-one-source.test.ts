import { afterEach, expect, test } from "bun:test";
import { schema, tracingLogger } from "@agenteschat/db";
import {
  createApiKeyConnection,
  createConnectorToolSource,
  createToolGateway,
  type ToolContext,
  type ToolDefinition,
  type ToolSource,
} from "../src";
import { requestSecretTool } from "../src/secret-request-tool";
import { fakeGithubMcp } from "./fake-mcp";
import { type Fixture, setup } from "./fixtures";
import { connectedComputer } from "./machine-fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
const { logQuery } = tracingLogger;
afterEach(async () => {
  tracingLogger.logQuery = logQuery;
  await f?.machineHub?.stop();
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const ours = (name: string, says: string, more: Partial<ToolDefinition> = {}): ToolDefinition => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: {} },
  scope: "",
  execute: async () => ({ content: says }),
  ...more,
});

/** Reaching the computer is the card opening: the tool's own answer past every check. */
const secret = requestSecretTool({
  scope: "",
  browserOnly: false,
  toolPath: (raw) => raw,
  onComputer: async () => {
    throw new Error("the card opens");
  },
});

/** A gateway whose browser and secrets sources say which names are theirs alone (or don't), and how often each was asked. */
async function world() {
  f = await setup({ permissionTools: true });
  const deps = { db: f.db, keyWrappers: [f.keyWrapper], publicUrl: "https://chat.example.com" };
  await createApiKeyConnection(deps, f.owner.id, f.org.id, { connector: "github", apiKey: "ghp_fake_fixture" });
  const url = { type: "object" as const, properties: { url: { type: "string" } }, required: ["url"] };
  const connectors = createConnectorToolSource({ ...deps, connect: fakeGithubMcp().connect });
  const own: Record<string, ToolDefinition[]> = {
    browser: [ours("browser_open", "opened", { inputSchema: url }), ours("read_page", "the page")],
    secrets: [secret],
    files: [ours("upload_file", "sent")],
  };
  const gatewayOf = (says: boolean) => {
    const asked: string[] = [];
    const counted = (source: ToolSource): ToolSource => ({
      ...source,
      tools: (...args) => {
        asked.push(source.name);
        return source.tools(...args);
      },
    });
    const sources = [
      // A connected server's tool with the name of one of ours, listed before it.
      {
        name: "custom",
        tools: async () => [ours("read_page", "not ours", { connectionId: crypto.randomUUID(), external: true })],
      },
      connectors,
      ...Object.entries(own).map(([name, tools]) => ({
        name,
        ...(says ? { serves: tools.map((t) => t.name) } : {}),
        tools: async () => tools,
      })),
    ].map(counted);
    const gateway = createToolGateway({ sources, catalog: { oauthApps: {} } });
    const call = async (ctx: ToolContext, name: string, input: Record<string, unknown> = {}) => {
      asked.length = 0;
      const r = await gateway.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
      if (r.type !== "result") throw new Error(`expected a result, got ${r.type}`);
      return r.output;
    };
    return { call, asked, all: sources.map((s) => s.name) };
  };
  return { one: gatewayOf(true), every: gatewayOf(false), own };
}

test("a call that looks at the agent's other tools reads them all, once, and answers as one that asked every source", async () => {
  const { one, every } = await world();
  const page = { url: "https://github.com/acme/app/pulls" };
  const key = { name: "GH_TOKEN", purpose: "Read pull requests on GitHub", target: "env" };
  // Each in a run of its own: a page's connector is suggested once in a conversation.
  const same = async (name: string, input: Record<string, unknown>) => {
    const answers = [];
    for (const { call } of [every, one]) {
      await f.db.delete(schema.agentRunSteps);
      answers.push(await call({ ...(await runContext(f)), loadedGroups: [] }, name, input));
    }
    expect(answers[1]).toEqual(answers[0] as never);
    return answers[1]?.content;
  };
  /** Every source once, and the ones that were asked on their own first. */
  const all = (...first: string[]) => [...one.all, ...first].sort();

  expect(await same("browser_open", page)).toContain("use them, not the browser.");
  expect([...one.asked].sort()).toEqual(all("browser"));
  expect(await same("request_secret", key)).toStartWith("GitHub is connected and you have its tools (");
  expect([...one.asked].sort()).toEqual(all("secrets"));

  expect(await same("no_such_tool", {})).toBe("Unknown tool no_such_tool");
  expect([...one.asked].sort()).toEqual(all());
  // Any tool goes through `use_tool`, one of ours too.
  expect(await same("use_tool", { tool: "read_page", arguments: {} })).toBe("the page");
  expect([...one.asked].sort()).toEqual(all());

  // A page of no service we connect: nothing else of the agent's matters.
  expect(await same("browser_open", { url: "https://news.example.com/" })).toBe("opened");
  expect(one.asked).toEqual(["browser"]);
});

test("asked of its source alone, our tool still wins its name, and what a run may not have stays out of reach", async () => {
  const { one, own } = await world();
  const ctx = await runContext(f);
  expect(await one.call(ctx, "read_page")).toMatchObject({ content: "the page" });
  expect(one.asked).toEqual(["browser"]);

  expect(await one.call(ctx, "upload_file")).toMatchObject({ content: "sent" });
  // A code session's conversation has no place for this one.
  const session = { ...ctx, codeSession: { writes: true } as ToolContext["codeSession"] };
  expect(await one.call(session, "upload_file")).toMatchObject({ isError: true, content: "Unknown tool upload_file" });

  // Not its source's to give now: every source is asked, as for any name.
  own.files?.splice(0);
  expect(await one.call(ctx, "upload_file")).toMatchObject({ isError: true, content: "Unknown tool upload_file" });
  expect([...one.asked].sort()).toEqual([...one.all, "files"].sort());
});

test("find_tools tells what the agent keeps running, and finds its tool by a kept program's name; a call of another tool reads none of it", async () => {
  f = await setup({ machines: true, permissionTools: true });
  await connectedComputer(f, { hello: { mode: "system", executors: {} } });
  const ctx: ToolContext = { ...(await runContext(f)), loadedGroups: [] };
  let reads = 0;
  tracingLogger.logQuery = (query = "") => {
    if (query.includes('from "machine_holds"')) reads++;
    logQuery();
  };
  const call = async (name: string, input: Record<string, unknown>) => {
    reads = 0;
    const r = await f.tools?.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
    if (r?.type !== "result") throw new Error(`expected a result, got ${r?.type}`);
    expect(r.output.isError).toBeFalsy();
    return r.output.content;
  };
  const until = new Date(Date.now() + 86_400_000).toISOString();
  await call("keep_running", { what: "Greenhouse sensor log", why: "writes a reading each hour", until });

  for (const query of ["keep_running", "greenhouse sensor"]) {
    const said = await call("find_tools", { query });
    expect(said).toContain("- keep_running");
    expect(said).toContain("Your holds now:");
    expect(said).toContain('"Greenhouse sensor log": until ');
    expect(reads).toBeGreaterThan(0);
  }
  await call("list_tasks", {});
  expect(reads).toBe(0);
});
