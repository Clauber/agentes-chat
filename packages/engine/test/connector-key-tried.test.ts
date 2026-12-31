import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  type CustomDeps,
  connectCustomServer,
  connectOverHttpWith,
  createApiKeyConnection,
  listCustomServers,
  type McpConnect,
  mcpPreset,
} from "../src";
import { type Fixture, setup } from "./fixtures";

/** A key is tried before it is stored: one the server refuses, or can't answer for, connects nothing. */

const WRONG = "fake-wrong-key-0001";
const RIGHT = "fake-right-key-0002";
const TYPED = "https://tickets.example.com/mcp";
const AIRTABLE = mcpPreset("airtable")?.serverUrl ?? "";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

/** A server that takes `RIGHT` and answers any other key with `no`. */
function server(no: () => unknown) {
  let asked = 0;
  const logged: string[] = [];
  const connect: McpConnect = async (_connection, headers) => {
    asked++;
    return {
      listTools: async () => {
        const sent = [headers.authorization, headers["x-api-key"]];
        if (!sent.some((value) => value?.endsWith(RIGHT))) throw no();
        return [{ name: "list_tickets", description: "Lists tickets", inputSchema: { type: "object" } }];
      },
      callTool: async () => ({ content: "{}", isError: false }),
      close: async () => {},
    };
  };
  const log = {
    warn: (message: string, data?: Record<string, unknown>) => logged.push(JSON.stringify([message, data])),
  };
  return { connect, log, logged, asked: () => asked };
}

const depsOf = (fx: Fixture, extra: Partial<CustomDeps>): CustomDeps => ({
  db: fx.db,
  keyWrappers: [fx.keyWrapper],
  publicUrl: "https://chat.example.com",
  resolveHost: async () => ["93.184.216.34"],
  ...extra,
});

const kept = (fx: Fixture) =>
  fx.db.select().from(schema.connectorConnections).where(eq(schema.connectorConnections.orgId, fx.org.id));

const http = (status: number, words = "") => new StreamableHTTPError(status, `Error POSTing to endpoint: ${words}`);

test("a key the server refuses connects nothing and is said without repeating it", async () => {
  f = await setup();
  const fx = f;
  const refusals = [
    http(401, `{"error":"${WRONG} is not a key"}`),
    http(403),
    http(400, "invalid API key"),
    // GitHub's, to a key that isn't in one of its shapes, and Egnyte's.
    http(400, "bad request: Authorization header is badly formatted\n"),
    http(400),
    // A 200 with a JSON-RPC error of the server's own.
    new McpError(-32600, "Access denied: MCP token is invalid"),
  ];
  for (const refusal of refusals) {
    const it = server(() => refusal);
    const failed = await connectCustomServer(depsOf(fx, it), fx.owner.id, fx.org.id, {
      serverUrl: AIRTABLE,
      apiKey: WRONG,
    }).catch((e) => e);
    expect(failed).toMatchObject({ code: "connector.key_refused" });
    expect(`${failed.message} ${it.logged.join()}`).not.toContain(WRONG);
  }
  expect(await kept(fx)).toEqual([]);
});

test("at an address a person typed, a refusal is known by its words, however they are written", async () => {
  f = await setup();
  const fx = f;
  const start = (no: unknown) =>
    connectCustomServer(
      depsOf(
        fx,
        server(() => no),
      ),
      fx.owner.id,
      fx.org.id,
      { serverUrl: TYPED, apiKey: WRONG },
    ).catch((e) => e.code);
  for (const words of [
    '{"error":"invalid_api_key"}',
    '{"error":"invalid_token"}',
    "API_KEY_INVALID",
    "Authentication failed",
    "Not authenticated",
    "Invalid Authorization header",
    "Forbidden",
  ]) {
    expect([words, await start(http(400, words))]).toEqual([words, "connector.key_refused"]);
    expect([words, await start(new McpError(-32600, words))]).toEqual([words, "connector.key_refused"]);
  }
  expect(await start(http(400, "Bad Request"))).toBe("connector.mcp_status");
  expect(await start(new McpError(-32001, "Request timed out"))).toBe("connector.mcp_unreachable");
});

test("a key that can't go in a header is refused without asking the server", async () => {
  f = await setup();
  const fx = f;
  const it = server(() => http(401));
  const deps = depsOf(fx, it);
  for (const apiKey of [
    "patAbc…9f3e21",
    "sk-••••••1234",
    "“fake-key-0001”",
    "fake-key\n-0001",
    "fake\u200b-key-0001",
  ]) {
    for (const serverUrl of [AIRTABLE, TYPED]) {
      await expect(connectCustomServer(deps, fx.owner.id, fx.org.id, { serverUrl, apiKey })).rejects.toMatchObject({
        code: "connector.key_refused",
      });
    }
    await expect(
      createApiKeyConnection(deps, fx.owner.id, fx.org.id, { connector: "github", apiKey }),
    ).rejects.toMatchObject({ code: "connector.key_refused" });
  }
  expect(it.asked()).toBe(0);
  expect(await kept(fx)).toEqual([]);
});

test("a server that doesn't work isn't a refused key: a known service is busy, a typed address may be the wrong one", async () => {
  f = await setup();
  const fx = f;
  const start = (serverUrl: string, no: () => unknown) => {
    const it = server(no);
    return connectCustomServer(depsOf(fx, it), fx.owner.id, fx.org.id, { serverUrl, apiKey: WRONG }).catch((e) => {
      expect(`${e.message} ${it.logged.join()}`).not.toContain(WRONG);
      return e;
    });
  };
  const down = () => new TypeError(`fetch failed for ${WRONG}`);
  expect(await start(AIRTABLE, down)).toMatchObject({ code: "connector.busy" });
  expect(await start(AIRTABLE, () => http(503, "token bucket empty"))).toMatchObject({ code: "connector.busy" });
  expect(await start(TYPED, down)).toMatchObject({ code: "connector.mcp_unreachable" });
  expect(await start(TYPED, () => http(404))).toMatchObject({ code: "connector.mcp_status", params: { status: 404 } });
  expect(await kept(fx)).toEqual([]);
});

test("a key that works connects with its tools, asked once; a wrong one on Reconnect leaves the account as it was", async () => {
  f = await setup();
  const fx = f;
  const it = server(() => http(401));
  const deps = depsOf(fx, it);
  const started = await connectCustomServer(deps, fx.owner.id, fx.org.id, { serverUrl: TYPED, apiKey: RIGHT });
  if (started.status !== "connected") throw new Error(started.status);
  expect(started.server.tools.map((t) => t.name)).toEqual(["list_tickets"]);
  expect(it.asked()).toBe(1);

  const before = await kept(fx);
  await expect(
    connectCustomServer(deps, fx.owner.id, fx.org.id, {
      serverUrl: TYPED,
      apiKey: WRONG,
      connectionId: started.server.id,
    }),
  ).rejects.toMatchObject({ code: "connector.key_refused" });
  expect(await kept(fx)).toEqual(before);
  expect((await listCustomServers(fx.db, fx.owner.id, fx.org.id))[0]?.status).toBe("active");
});

test("a tool another listing stores while a new key is tried isn't taken for one the server dropped", async () => {
  f = await setup();
  const fx = f;
  const it = server(() => http(401));
  let meanwhile = async () => {};
  const connect: McpConnect = async (...to) => {
    const session = await it.connect(...to);
    return { ...session, listTools: () => session.listTools().finally(() => meanwhile()) };
  };
  const start = (connectionId?: string) =>
    connectCustomServer(depsOf(fx, { connect }), fx.owner.id, fx.org.id, {
      serverUrl: TYPED,
      apiKey: RIGHT,
      connectionId,
    });
  const started = await start();
  if (started.status !== "connected") throw new Error(started.status);
  const connectionId = started.server.id;
  meanwhile = async () => {
    await fx.db.insert(schema.customTools).values({
      orgId: fx.org.id,
      connectionId,
      name: "close_ticket",
      access: "write",
      label: "Close ticket",
    });
  };
  const again = await start(connectionId);
  if (again.status !== "connected") throw new Error(again.status);
  expect(again.server.tools.map((t) => t.name)).toEqual(["close_ticket", "list_tickets"]);
});

test("headers alone are tried too: refused at the tools, the server asks for a key as when its door refuses them", async () => {
  f = await setup();
  const fx = f;
  const deps = depsOf(fx, {
    ...server(() => http(401)),
    http: (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch,
  });
  const headers = (value: string) => [{ name: "X-API-Key", value }];
  const connect = (value: string) =>
    connectCustomServer(deps, fx.owner.id, fx.org.id, { serverUrl: TYPED, headers: headers(value) });
  expect(await connect(WRONG)).toEqual({ status: "needs_key" });
  expect(await kept(fx)).toEqual([]);
  expect((await connect(RIGHT)).status).toBe("connected");
});

test("a service of our own catalog with an MCP server tries its key the same way", async () => {
  f = await setup();
  const fx = f;
  const deps = depsOf(
    fx,
    server(() => http(401)),
  );
  const connect = (apiKey: string) =>
    createApiKeyConnection(deps, fx.owner.id, fx.org.id, { connector: "github", apiKey });
  await expect(connect(WRONG)).rejects.toMatchObject({ code: "connector.key_refused" });
  expect(await kept(fx)).toEqual([]);
  expect((await connect(RIGHT)).status).toBe("active");
});

test("over the real transport, a 401 that repeats the key is a refusal that doesn't", async () => {
  f = await setup();
  const fx = f;
  const logged: string[] = [];
  const answer = async () => new Response(`Bearer ${WRONG} is unknown`, { status: 401 });
  const deps = depsOf(fx, {
    connect: (c, headers) => connectOverHttpWith(c, headers, answer),
    log: { warn: (...said) => logged.push(JSON.stringify(said)) },
  });
  const failed = await connectCustomServer(deps, fx.owner.id, fx.org.id, { serverUrl: AIRTABLE, apiKey: WRONG }).catch(
    (e) => e,
  );
  expect(failed).toMatchObject({ code: "connector.key_refused" });
  expect(`${failed.message} ${logged.join()}`).not.toContain(WRONG);
});
