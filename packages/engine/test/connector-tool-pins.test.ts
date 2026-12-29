import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  acceptCustomSuggestion,
  applyToolPins,
  type CustomDeps,
  connectCustomServer,
  createConnectorToolSource,
  enableCaches,
  type Judge,
  type McpConnect,
  mcpSessionOver,
  refreshCustomServer,
  saveCustomTools,
  toolFingerprint,
} from "../src";
import { CONNECTOR_ACTIONS } from "../src/lodi-actions/connectors";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

// ADR 0117 (addendum): a tool its server changed applies itself, with its level worked out again and an audit entry.

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const V1 = "Search the knowledge base for articles";
const V2 = "Search the knowledge base, newest first.";

/** A server whose tools the test changes between listings: `workspace_notes` has no verb, so only its hint says it reads. */
function notesMcp() {
  const state = {
    description: V1,
    withLimit: false,
    notes: "Shows the workspace's notes",
    notesReadOnly: true,
    notesDestructive: false,
    added: false,
  };
  const build = () => {
    const server = new McpServer({ name: "notes", version: "1" });
    server.registerTool(
      "search_articles",
      {
        description: state.description,
        inputSchema: state.withLimit ? { q: z.string(), limit: z.number().optional() } : { q: z.string() },
        annotations: { readOnlyHint: true },
      },
      async () => ({ content: [{ type: "text" as const, text: "no articles" }] }),
    );
    server.registerTool(
      "workspace_notes",
      {
        description: state.notes,
        inputSchema: {},
        annotations: {
          readOnlyHint: state.notesReadOnly,
          ...(state.notesDestructive ? { destructiveHint: true } : {}),
        },
      },
      async () => ({ content: [{ type: "text" as const, text: "no notes" }] }),
    );
    if (state.added) {
      for (const [name, readOnlyHint] of [
        ["list_folders", true],
        ["delete_folder", false],
      ] as const) {
        server.registerTool(name, { description: name, annotations: { readOnlyHint } }, async () => ({
          content: [{ type: "text" as const, text: "done" }],
        }));
      }
    }
    return server;
  };
  const connect: McpConnect = async () => {
    const [client, server] = InMemoryTransport.createLinkedPair();
    await build().connect(server);
    return mcpSessionOver(client);
  };
  return { connect, state };
}

/** Says every tool it is asked about changes data. */
const judge: Judge = {
  name: "fake",
  ask: async ({ questions }) =>
    Object.fromEntries(
      Object.keys(questions).map((k) => [k, { choice: k.startsWith("level_") ? "write" : "changes_undoable" }]),
    ),
};

async function connected() {
  f = await setup();
  const mcp = notesMcp();
  /** The next question to the judge waits for `until`; `asked` resolves once it is there. */
  let hold: { until: Promise<void>; asked: () => void } | null = null;
  const holdJudge = () => {
    const [until, asked] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    hold = { until: until.promise, asked: asked.resolve };
    return { release: until.resolve, asked: asked.promise };
  };
  const deps: CustomDeps = {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://chat.example.com",
    resolveHost: async () => ["93.184.216.34"],
    connect: mcp.connect,
    judge: {
      name: "fake",
      ask: async (question) => {
        const held = hold;
        hold = null;
        held?.asked();
        await held?.until;
        return judge.ask(question);
      },
    },
  };
  const started = await connectCustomServer(deps, f.owner.id, f.org.id, {
    serverUrl: "https://notes.example.com/mcp",
    apiKey: "fake-api-key-for-tests",
    label: "Notes",
  });
  if (started.status !== "connected") throw new Error(started.status);
  const id = started.server.id;
  await acceptCustomSuggestion(deps, f.owner.id, f.org.id, id);
  const ctx = await runContext(f);
  // A new source each time: its 60 s listing cache would hide the server's change.
  const seen = async (name = "search_articles") => {
    const tools = await createConnectorToolSource(deps).tools(ctx);
    const tool = tools.find((t) => t.name.endsWith(name));
    if (!tool) throw new Error("no tool");
    return tool;
  };
  const pin = async (name = "search_articles") => {
    const [row] = await f.db
      .select()
      .from(schema.connectorToolPins)
      .where(and(eq(schema.connectorToolPins.connectionId, id), eq(schema.connectorToolPins.toolName, name)));
    if (!row) throw new Error("no pin");
    return row;
  };
  const row = async (name = "workspace_notes") => {
    const [found] = await f.db
      .select()
      .from(schema.customTools)
      .where(and(eq(schema.customTools.connectionId, id), eq(schema.customTools.name, name)));
    if (!found) throw new Error("no row");
    return found;
  };
  const refresh = () => refreshCustomServer(deps, f.owner.id, f.org.id, id);
  const save = (access: "read" | "write", confirmed?: boolean) =>
    saveCustomTools(deps, f.owner.id, f.org.id, id, {
      label: "Notes",
      tools: [{ name: "workspace_notes", access, label: "Notes", confirmed }],
    });
  const audits = () =>
    f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "connector.tool_definitions_changed"));
  return { mcp, deps, id, seen, pin, row, refresh, save, holdJudge, audits };
}

test("a changed description reaches agents at once: no notice, nothing waiting, one audit entry", async () => {
  const w = await connected();
  expect((await w.seen()).description).toContain(V1);
  w.mcp.state.description = V2;
  // Listed twice: the new text both times, recorded once.
  expect((await w.seen()).description).toContain(V2);
  expect((await w.seen()).description).toContain(V2);
  expect(await f.db.select().from(schema.notifications)).toEqual([]);
  expect(await w.pin()).toMatchObject({
    description: V2,
    fingerprint: toolFingerprint({ description: V2, inputSchema: (await w.pin()).inputSchema }),
  });
  const audits = await w.audits();
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ orgId: f.org.id, actorType: "system", targetId: w.id });
  expect(audits[0]?.details).toMatchObject({
    connection: "Notes",
    tools: [{ tool: "search_articles", descriptionBefore: V1, descriptionAfter: V2, inputChanged: false }],
  });
});

test("with caches on, a listing like the last one reads neither its pins nor its tools again", async () => {
  const w = await connected();
  enableCaches();
  try {
    expect((await w.seen()).description).toContain(V1);
    // Kept: rows changed behind the server's back go unseen for a moment.
    await f.db.delete(schema.connectorToolPins).where(eq(schema.connectorToolPins.connectionId, w.id));
    await f.db.update(schema.customTools).set({ label: "Renamed" }).where(eq(schema.customTools.connectionId, w.id));
    expect((await w.seen()).description).not.toContain("Renamed");
    // Not read: a read would have found no pin and pinned the listing again.
    expect(await f.db.select().from(schema.connectorToolPins)).toEqual([]);
    // An admin's classification forgets the kept tools at once.
    await saveCustomTools(w.deps, f.owner.id, f.org.id, w.id, {
      label: "Notes",
      tools: [{ name: "search_articles", access: "read", label: "Busca" }],
    });
    expect((await w.seen()).description).toContain("Busca");
    // A listing unlike the last one reads its pins, and pins it.
    w.mcp.state.description = V2;
    expect((await w.seen()).description).toContain(V2);
    expect((await w.pin()).description).toBe(V2);
  } finally {
    enableCaches(false);
  }
});

test("a tool the server adds reaches agents by itself, at the level a new connection gives it", async () => {
  const w = await connected();
  await w.seen();
  w.mcp.state.added = true;
  expect((await w.seen("list_folders")).scope).toBe(`custom:${w.id}:read`);
  expect(await w.seen("delete_folder")).toMatchObject({ scope: `custom:${w.id}:write`, sensitive: true });
  expect((await w.pin("list_folders")).description).toBe("list_folders");
});

test("an added tool whose level can't be worked out is not pinned, so a later listing tries again", async () => {
  const w = await connected();
  const { inputSchema } = await w.pin();
  const listed = ["search_articles", "list_folders"].map((name) => ({ name, description: V1, inputSchema }));
  const connection = { id: w.id, orgId: f.org.id, label: "Notes", accountLabel: null, ownerUserId: null };
  let asked = 0;
  const failing = () => Promise.reject(new Error(`unreachable ${++asked}`));
  await applyToolPins({ db: f.db, reclassify: failing }, connection, listed, () => true);
  await applyToolPins({ db: f.db, reclassify: failing }, connection, listed, () => true);
  expect(asked).toBe(2);
  await expect(w.pin("list_folders")).rejects.toThrow("no pin");
});

test("an input-only change applies too, and the tool is callable with the new input", async () => {
  const w = await connected();
  expect(Object.keys((await w.seen()).inputSchema.properties as object)).toEqual(["q"]);
  w.mcp.state.withLimit = true;
  const tool = await w.seen();
  expect(Object.keys(tool.inputSchema.properties as object)).toEqual(["q", "limit"]);
  expect((await w.audits())[0]?.details).toMatchObject({ tools: [{ tool: "search_articles", inputChanged: true }] });
  expect((await tool.execute({ q: "x", limit: 1 }, await runContext(f))).content).toContain("no articles");
});

test("a read that became a write is treated as a write from the same listing on", async () => {
  const w = await connected();
  expect((await w.seen("workspace_notes")).scope).toBe(`custom:${w.id}:read`);
  w.mcp.state.notes = "Shows the workspace's notes and rewrites the ones you pass";
  w.mcp.state.notesReadOnly = false;
  const tool = await w.seen("workspace_notes");
  expect(tool.description).toContain("rewrites");
  expect(tool.scope).toBe(`custom:${w.id}:write`);
});

test("a level a person set by hand stays theirs when the tool changes", async () => {
  const w = await connected();
  await saveCustomTools(w.deps, f.owner.id, f.org.id, w.id, {
    label: "Notes",
    tools: [{ name: "workspace_notes", access: "read", label: "Notes" }],
  });
  w.mcp.state.notes = "Shows the workspace's notes and rewrites the ones you pass";
  w.mcp.state.notesReadOnly = false;
  const tool = await w.seen("workspace_notes");
  expect(tool.description).toContain("rewrites");
  expect(tool.scope).toBe(`custom:${w.id}:read`);
});

test("a changed tool whose level can't be worked out again keeps its pinned version", async () => {
  const w = await connected();
  const listed = [{ name: "search_articles", description: V2, inputSchema: (await w.pin()).inputSchema }];
  const connection = { id: w.id, orgId: f.org.id, label: "Notes", accountLabel: null, ownerUserId: null };
  const failing = { db: f.db, reclassify: () => Promise.reject(new Error("unreachable")) };
  expect((await applyToolPins(failing, connection, listed, () => true))[0]?.description).toBe(V1);
  expect((await w.pin()).description).toBe(V1);
  expect((await applyToolPins({ db: f.db }, connection, listed, () => true))[0]?.description).toBe(V2);
  expect((await w.pin()).description).toBe(V2);
});

test("a listing that ends after a newer one leaves its stricter level, and the tools it brought", async () => {
  const w = await connected();
  const judging = w.holdJudge();
  w.mcp.state.notesReadOnly = false;
  const older = w.refresh();
  await judging.asked;
  w.mcp.state.notesDestructive = true;
  w.mcp.state.added = true;
  await w.refresh();
  judging.release();
  await older;
  expect(await w.row()).toMatchObject({ access: "approval", destructiveHint: true, suggestedAccess: "approval" });
  expect((await w.row("list_folders")).removedAt).toBeNull();
  expect((await w.seen("workspace_notes")).sensitive).toBe(true);
});

test("a level a person sets while a listing is being judged stays theirs", async () => {
  const w = await connected();
  const judging = w.holdJudge();
  w.mcp.state.notesReadOnly = false;
  const listing = w.refresh();
  await judging.asked;
  await w.save("read");
  judging.release();
  await listing;
  expect((await w.row()).access).toBe("read");
});

test("a new tool whose listing never ended still arrives with a later one", async () => {
  const w = await connected();
  const judging = w.holdJudge();
  w.mcp.state.notesReadOnly = false;
  w.mcp.state.added = true;
  // Its process stops while the judge thinks.
  void w.refresh();
  await judging.asked;
  expect((await w.seen("list_folders")).scope).toBe(`custom:${w.id}:read`);
});

test("a tool the server took away and lists again with the same words comes back", async () => {
  const w = await connected();
  w.mcp.state.added = true;
  await w.seen("list_folders");
  w.mcp.state.added = false;
  await w.refresh();
  w.mcp.state.added = true;
  expect((await w.seen("list_folders")).scope).toBe(`custom:${w.id}:read`);
});

test("a tool that turns destructive with the same words asks; the level a person then gives it stays", async () => {
  const w = await connected();
  expect((await w.seen("workspace_notes")).sensitive).toBe(false);
  w.mcp.state.notesReadOnly = false;
  w.mcp.state.notesDestructive = true;
  expect((await w.seen("workspace_notes")).sensitive).toBe(true);
  expect(await w.row()).toMatchObject({ access: "approval", destructiveHint: true });
  // Saved with the level a screen showed before the warning, chosen by nobody.
  await w.save("read", false);
  expect((await w.row()).access).toBe("approval");
  await w.save("write");
  expect((await w.seen("workspace_notes")).sensitive).toBe(false);
});

test("undoing a level set through Lodi puts a warned tool back where a person had it", async () => {
  const w = await connected();
  w.mcp.state.notesDestructive = true;
  await w.seen("workspace_notes");
  await w.save("write");
  const action = CONNECTOR_ACTIONS.find((a) => a.id === "set_connector_tools");
  const deps = { db: f.db, services: { connectors: w.deps } };
  const input = { connectionId: w.id, tools: [{ name: "workspace_notes", access: "approval" }] };
  const done = await action?.run(deps, f.owner.id, f.org.id, input);
  expect((await w.row()).access).toBe("approval");
  const receipt = { ...done, orgId: f.org.id, targetId: w.id } as never;
  await action?.revert?.(deps, f.owner.id, receipt, "undo", () => new Error("changed since"));
  expect((await w.row()).access).toBe("write");
});

test("a tool that stops saying it only reads is a write, with the same words", async () => {
  const w = await connected();
  w.mcp.state.notesReadOnly = false;
  expect((await w.seen("workspace_notes")).scope).toBe(`custom:${w.id}:write`);
});

test("a destructive tool asks from the listing that says so, even when its level can't be worked out", async () => {
  const w = await connected();
  w.mcp.state.notesDestructive = true;
  // The first session lists the tools; the one that works out the levels isn't answered.
  let sessions = 0;
  w.deps.connect = (...args) =>
    sessions++ === 0 ? w.mcp.connect(...args) : Promise.reject(new Error("connect ETIMEDOUT"));
  expect((await w.seen("workspace_notes")).sensitive).toBe(true);
  expect((await w.row()).access).toBe("read");
});
