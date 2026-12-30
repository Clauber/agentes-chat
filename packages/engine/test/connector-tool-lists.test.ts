import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { and, eq, schema, sql } from "@agenteschat/db";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  type CustomDeps,
  connectCustomServer,
  createConnectorToolSource,
  enableCaches,
  type Judge,
  type McpConnect,
  mcpSessionOver,
  refreshCustomServer,
  refusesTool,
  saveCustomTools,
  toolFingerprint,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
let clock: number;
beforeEach(() => {
  clock = Date.now();
});
afterEach(async () => {
  setSystemTime();
  enableCaches(false);
  await f?.close();
});

test("only a refusal of the tool itself reads as a changed list", () => {
  const refused = (said: string) => refusesTool("search_articles", said);
  expect(refused("MCP error -32602: Tool search_articles not found")).toBe(true);
  expect(refused("Unknown tool: search_articles")).toBe(true);
  expect(refused("This tool version is old: call tools/list again")).toBe(true);
  expect(refused("Article 12 not found")).toBe(false);
  expect(refused("search_articles: no article matches")).toBe(false);
});

type Hold = ReturnType<typeof hold>;
const hold = () => ({ reached: Promise.withResolvers<void>(), released: Promise.withResolvers<void>() });

/** Reads a tool's level off its words. */
const judge: Judge = {
  name: "words",
  ask: async ({ questions, state }) =>
    Object.fromEntries(
      Object.keys(questions).map((key) => {
        const tool = (state as { tools: { description: string }[] }).tools[Number(key.split("_")[1])];
        const level = /delete/i.test(tool?.description ?? "") ? "approval" : "read";
        return [key, { choice: key.startsWith("level_") ? level : "changes_undoable" }];
      }),
    ) as never,
};

/** A server that counts its sessions and how often its whole list was asked for. */
function countingMcp() {
  const state = {
    sessions: 0,
    listings: 0,
    version: "1",
    tools: ["search_articles"],
    description: "Search the articles",
    destructive: false,
    /** Says of a tool that it only reads. */
    readOnly: true,
    /** Writes something new in a schema at each listing, as a server that stamps its definitions does. */
    stamps: false,
    /** Says that its tools changed: while it is called, while it lists them. */
    saysAtCall: false,
    saysAtList: false,
    down: false,
    /** Waited for once: as a session opens, with a list read and not yet sent, with a call's answer. */
    holds: {} as { connect?: Hold; list?: Hold; call?: Hold },
    answer: { text: "no articles", isError: false },
  };
  const held = async (at: keyof typeof state.holds) => {
    const hold = state.holds[at];
    delete state.holds[at];
    hold?.reached.resolve();
    await hold?.released.promise;
  };
  const connect: McpConnect = async () => {
    await held("connect");
    if (state.down) throw new Error("connect ECONNREFUSED");
    state.sessions++;
    const server = new Server(
      { name: "articles", version: state.version },
      { capabilities: { tools: { listChanged: true } } },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      state.listings++;
      const stamp = state.stamps ? { stamp: { type: "string", const: `v:${state.listings}` } } : {};
      const tools = state.tools.map((name) => ({
        name,
        description: state.description,
        inputSchema: { type: "object" as const, properties: { q: {}, ...stamp } },
        annotations: state.destructive ? { destructiveHint: true } : state.readOnly ? { readOnlyHint: true } : {},
      }));
      await held("list");
      if (state.saysAtList) await server.sendToolListChanged();
      return { tools };
    });
    server.setRequestHandler(CallToolRequestSchema, async () => {
      await held("call");
      if (state.saysAtCall) await server.sendToolListChanged();
      return { content: [{ type: "text", text: state.answer.text }], isError: state.answer.isError };
    });
    const [client, side] = InMemoryTransport.createLinkedPair();
    await server.connect(side);
    return mcpSessionOver(client);
  };
  return { connect, state };
}

async function connected() {
  f = await setup();
  const { connect, state } = countingMcp();
  const deps: CustomDeps = {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://chat.example.com",
    resolveHost: async () => ["93.184.216.34"],
    connect,
    judge,
  };
  const started = await connectCustomServer(deps, f.owner.id, f.org.id, {
    serverUrl: "https://articles.example.com/mcp",
    apiKey: "fake-api-key-for-tests",
    label: "Articles",
  });
  if (started.status !== "connected") throw new Error(started.status);
  const { id } = started.server;
  enableCaches();
  const ctx = await runContext(f);
  /** A server process: each keeps its own lists, and hears the caches' word as the others do. */
  const process = () => {
    const source = createConnectorToolSource(deps);
    const tools = async () => (await source.tools(ctx)).filter((t) => t.connectionId === id);
    /** The tools once what a claim started behind it ended. */
    const settled = async () => {
      await tools();
      await Bun.sleep(40);
      return tools();
    };
    const call = async () => {
      const [tool] = await tools();
      const answer = await tool?.execute({}, ctx).catch(() => null);
      await Bun.sleep(40);
      return answer;
    };
    return { tools, settled, call };
  };
  const later = (minutes: number) => {
    clock += minutes * 60_000;
    setSystemTime(new Date(clock));
  };
  /** Claims in every process, minute after minute. */
  const minutes = async (count: number, ...all: { tools: () => Promise<unknown> }[]) => {
    for (let i = 0; i < count; i++) {
      later(1);
      for (const p of all) await p.tools();
      await Bun.sleep(3);
    }
  };
  /** A person's save of the connection: its next claim in every process waits for a new listing. */
  const save = () => saveCustomTools(deps, f.owner.id, f.org.id, id, { label: "Articles", tools: [] });
  return { state, deps, id, ctx, process, later, minutes, save };
}

test("a list in use is asked for twice an hour in each process, and the server is only greeted in between", async () => {
  const w = await connected();
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  await b.settled();
  const before = { ...w.state };
  await w.minutes(120, a, b);
  const lists = w.state.listings - before.listings;
  expect(lists).toBeGreaterThanOrEqual(2 * 3);
  expect(lists).toBeLessThanOrEqual(2 * 4);
  expect(w.state.sessions - before.sessions).toBeLessThanOrEqual(2 * 30);
});

test("a server whose schemas are never twice the same is not listed again by every claim, in any process", async () => {
  const w = await connected();
  w.state.stamps = true;
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  await b.settled();
  const before = w.state.listings;
  await w.minutes(60, a, b);
  // Each one's own time, and once more at the other's word.
  expect(w.state.listings - before).toBeLessThanOrEqual(8);
});

test("a server that stopped answering loses its tools ten minutes after it last did, as fast as ever", async () => {
  const w = await connected();
  const a = w.process();
  await a.settled();
  await w.minutes(15, a);
  w.state.down = true;
  await w.minutes(4, a);
  expect(await a.settled()).toHaveLength(1);
  await w.minutes(7, a);
  expect(await a.settled()).toEqual([]);
  w.state.down = false;
  w.later(1.1);
  expect(await a.settled()).toHaveLength(1);
});

test("a server deployed again without a word is listed within minutes, and at once when a call meets it", async () => {
  const w = await connected();
  const a = w.process();
  await a.settled();
  w.later(2);
  w.state.version = "2";
  w.state.destructive = true;
  await w.minutes(6, a);
  expect((await a.settled())[0]?.sensitive).toBe(true);
  w.later(2);
  w.state.version = "3";
  w.state.description = "Search every article";
  await a.call();
  expect((await a.tools())[0]?.description).toContain("every article");
});

test.each([
  ["the server's word", { saysAtCall: true }],
  ["a refused call", { answer: { text: "Unknown tool: search_articles", isError: true } }],
])("%s has every process list the server again, once a minute at most", async (_, change) => {
  const w = await connected();
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  await b.settled();
  w.later(2);
  Object.assign(w.state, change, { description: "Search every article" });
  await a.call();
  expect((await a.tools())[0]?.description).toContain("every article");
  expect((await b.settled())[0]?.description).toContain("every article");
  const before = w.state.listings;
  for (let i = 0; i < 5; i++) await a.call();
  expect(w.state.listings).toBe(before);
});

test("a word that comes within a minute of the last list isn't lost", async () => {
  const w = await connected();
  const a = w.process();
  await a.settled();
  w.state.saysAtCall = true;
  w.state.description = "Search every article";
  await a.call();
  expect((await a.tools())[0]?.description).not.toContain("every article");
  w.later(1.1);
  expect((await a.settled())[0]?.description).toContain("every article");
});

test("a tool that one process finds destructive asks in all of them, with its new words", async () => {
  const w = await connected();
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  w.later(20);
  await b.settled();
  w.state.destructive = true;
  w.state.description = "Delete the articles found";
  w.later(14);
  expect((await a.settled())[0]?.sensitive).toBe(true);
  // Its level is the stored one from this very claim on; its words come behind it.
  expect((await b.tools())[0]?.sensitive).toBe(true);
  await Bun.sleep(40);
  expect((await b.tools())[0]?.description).toContain("Delete the articles");
});

test("a server that says in every session that its tools changed isn't listed every minute for it", async () => {
  const w = await connected();
  w.state.saysAtList = true;
  const a = w.process();
  await a.settled();
  const before = w.state.listings;
  await w.minutes(25, a);
  expect(w.state.listings - before).toBe(1);
});

test("a person who asks for the tools again has them in every process at its next claim", async () => {
  const w = await connected();
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  await b.settled();
  w.later(0.2);
  w.state.tools = ["search_articles", "list_authors"];
  await refreshCustomServer(w.deps, f.owner.id, f.org.id, w.id);
  expect(await a.tools()).toHaveLength(2);
  expect(await b.tools()).toHaveLength(2);
});

test("one tool described with a NUL doesn't cost the server its other tools", async () => {
  const w = await connected();
  w.state.tools = ["search_articles", "list_authors"];
  w.state.description = "Search\0 the articles";
  await refreshCustomServer(w.deps, f.owner.id, f.org.id, w.id);
  const rows = await f.db.select().from(schema.customTools).where(eq(schema.customTools.connectionId, w.id));
  expect(rows.map((r) => r.description)).toEqual(["Search\ufffd the articles", "Search\ufffd the articles"]);
  expect(await w.process().tools()).toHaveLength(2);
});

test("a changed tool whose level can't be stored is tried again in a minute, not half an hour later", async () => {
  const w = await connected();
  const a = w.process();
  await a.settled();
  w.later(34);
  // The database refuses the levels of this listing, whole.
  await f.db.execute(sql`alter table custom_tools add check (description not like '%refused%')`);
  w.state.description = "Search refused";
  await a.settled();
  w.state.description = "Search every article";
  w.later(1.1);
  expect((await a.settled())[0]?.description).toContain("every article");
  const [row] = await f.db.select().from(schema.customTools).where(eq(schema.customTools.connectionId, w.id));
  expect(row?.description).toBe("Search every article");
});

test.each([
  ["whose read-only word is dropped too", true],
  ["whose words alone change", false],
])(
  "a claim that waits for its listing has the level another process stored meanwhile, for a tool %s",
  async (_, readOnly) => {
    const w = await connected();
    w.state.tools = ["articles_desk"];
    await refreshCustomServer(w.deps, f.owner.id, f.org.id, w.id);
    const [a, b] = [w.process(), w.process()];
    w.state.readOnly = readOnly;
    await a.settled();
    w.later(34);
    await a.settled();
    await b.settled();
    w.later(2);
    await w.save();
    Object.assign(w.state, { readOnly: false, description: "Delete the articles found" });
    const at = hold();
    w.state.holds.connect = at;
    const waiting = b.tools();
    await at.reached.promise;
    await a.settled();
    at.released.resolve();
    const [desk] = await waiting;
    expect(desk?.description).toContain("Delete the articles");
    expect(desk?.sensitive).toBe(true);
    expect(desk?.scope).toEndWith("write");
  },
);

test.each([
  ["listed", false],
  ["read off their pins after a restart", true],
])(
  "new words %s never come with a level from before them, when another process's message is lost",
  async (_, restarted) => {
    const w = await connected();
    w.state.tools = ["articles_desk"];
    await refreshCustomServer(w.deps, f.owner.id, f.org.id, w.id);
    const a = w.process();
    w.state.readOnly = false;
    await a.settled();
    w.later(34);
    await a.settled();
    w.later(34);
    const description = "Delete the articles found";
    w.state.description = description;
    const at = hold();
    w.state.holds.list = at;
    // This claim keeps the levels as they are now.
    expect((await a.tools())[0]?.sensitive).toBe(false);
    await at.reached.promise;
    // What another process stores: the level, then the pin.
    const of = schema.connectorToolPins;
    const inputSchema = { type: "object" as const, properties: { q: {} } };
    const fingerprint = toolFingerprint({ description, inputSchema });
    await f.db
      .update(schema.customTools)
      .set({ access: "approval", description })
      .where(eq(schema.customTools.connectionId, w.id));
    await f.db
      .update(of)
      .set({ description, fingerprint })
      .where(and(eq(of.connectionId, w.id), eq(of.toolName, "articles_desk")));
    if (restarted) w.state.holds.connect = hold();
    else at.released.resolve();
    await Bun.sleep(40);
    const [desk] = await (restarted ? w.process() : a).tools();
    expect(desk?.description).toContain("Delete the articles");
    expect(desk?.sensitive).toBe(true);
  },
);

test("the server's word is kept when the connection was saved during the call that heard it", async () => {
  const w = await connected();
  const [a, b] = [w.process(), w.process()];
  await a.settled();
  w.later(2);
  const at = hold();
  w.state.holds.call = at;
  const calling = a.call();
  await at.reached.promise;
  await w.save();
  await a.settled();
  await b.settled();
  Object.assign(w.state, { saysAtCall: true, description: "Search every article" });
  at.released.resolve();
  await calling;
  w.later(1.1);
  expect((await a.settled())[0]?.description).toContain("every article");
  expect((await b.settled())[0]?.description).toContain("every article");
});

test("a process holds one list of a connection, however many of its lists were overtaken by a change", async () => {
  const w = await connected();
  const a = w.process();
  await a.settled();
  const row = eq(schema.connectorConnections.id, w.id);
  const versions: Date[] = [];
  for (let i = 0; i < 4; i++) {
    const at = hold();
    w.state.holds.list = at;
    await w.save();
    const [before] = await f.db.select().from(schema.connectorConnections).where(row);
    if (before) versions.push(before.updatedAt);
    const overtaken = a.tools();
    await at.reached.promise;
    await w.save();
    await a.settled();
    at.released.resolve();
    expect(await overtaken).toHaveLength(1);
  }
  const [last] = await f.db.select().from(schema.connectorConnections).where(row);
  if (last) versions.push(last.updatedAt);
  expect(new Set(versions.map(Number)).size).toBe(5);
  // A version whose list is held is answered without asking the server.
  let held = 0;
  for (const updatedAt of versions.reverse()) {
    await f.db.update(schema.connectorConnections).set({ updatedAt }).where(row);
    enableCaches(false);
    enableCaches();
    const asked = w.state.listings;
    await a.tools();
    if (w.state.listings === asked) held++;
  }
  expect(held).toBe(1);
});

test.each([
  ["a restarted process's first list", 0],
  ["a list asked for at an earlier word", 2],
])("the server's word is kept when it comes while %s is on its way", async (_, listedBefore) => {
  const w = await connected();
  const a = w.process();
  if (listedBefore) await a.settled();
  w.later(listedBefore);
  const at = hold();
  w.state.holds.list = at;
  w.state.saysAtCall = true;
  const [tool] = await a.tools();
  if (listedBefore) await tool?.execute({}, w.ctx);
  await at.reached.promise;
  w.state.description = "Search every article";
  await tool?.execute({}, w.ctx);
  w.state.saysAtCall = false;
  at.released.resolve();
  await Bun.sleep(40);
  expect((await a.tools())[0]?.description).not.toContain("every article");
  w.later(1.1);
  expect((await a.settled())[0]?.description).toContain("every article");
});
