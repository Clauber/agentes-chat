import { afterEach, expect, spyOn, test } from "bun:test";
import { and, eq, schema, sql, tracingLogger } from "@agenteschat/db";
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
    /** How many more tools it has, all alike. */
    more: 0,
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
    for (let i = 0; i < state.more; i++) {
      server.registerTool(
        `list_items_${i}`,
        { description: `Lists the items of shelf ${i}`, annotations: { readOnlyHint: true } },
        async () => ({ content: [{ type: "text" as const, text: "no items" }] }),
      );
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

const DELETES = "Deletes the workspace's notes";

/** Says every tool it is asked about changes data, or asks first when its words say it deletes. */
const judge: Judge = {
  name: "fake",
  ask: async ({ questions, state }) => {
    const { tools } = state as { tools: Record<string, { description: string }> };
    return Object.fromEntries(
      Object.keys(questions).map((k) => {
        const level = tools[k.split("_")[1] ?? ""]?.description === DELETES ? "approval" : "write";
        return [k, { choice: k.startsWith("level_") ? level : "changes_undoable" }];
      }),
    );
  },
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
  // A new source each time: its listing cache would hide the server's change.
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

test("with caches on, a claim with a kept listing reads no tools, and a listing like the last one no pins", async () => {
  const w = await connected();
  enableCaches();
  try {
    const source = createConnectorToolSource(w.deps);
    const ctx = await runContext(f);
    const claimed = async () => (await source.tools(ctx)).map((t) => t.description).join("\n");
    expect(await claimed()).toContain(V1);
    // Kept: rows changed behind the server's back go unseen for a moment.
    await f.db.delete(schema.connectorToolPins).where(eq(schema.connectorToolPins.connectionId, w.id));
    await f.db.update(schema.customTools).set({ label: "Renamed" }).where(eq(schema.customTools.connectionId, w.id));
    expect(await claimed()).not.toContain("Renamed");
    // A listing reads the tools' levels once more: its words may be newer than the ones kept.
    expect((await w.seen()).description).toContain("Renamed");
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

test("a destructive tool asks from the listing that says so, even when its level can't be stored", async () => {
  const w = await connected();
  w.mcp.state.notesDestructive = true;
  // The database refuses the levels of this listing, whole.
  await f.db.execute(sql`alter table custom_tools add check (description not like '%refused%')`);
  w.mcp.state.description = "refused";
  expect((await w.seen("workspace_notes")).sensitive).toBe(true);
  expect((await w.row()).access).toBe("read");
});

test("a tool's level comes from the very listing agents get, while its server is being updated", async () => {
  const w = await connected();
  w.mcp.state.notesReadOnly = false;
  await w.seen("workspace_notes");
  const old = w.mcp.state.notes;
  // The first session reaches the new version of the server, the next one an instance still on the old.
  let sessions = 0;
  w.deps.connect = (...args) => {
    w.mcp.state.notes = sessions++ === 1 ? old : DELETES;
    return w.mcp.connect(...args);
  };
  for (let i = 0; i < 3; i++) await w.seen("workspace_notes");
  const tool = await w.seen("workspace_notes");
  expect(tool.description).toContain(DELETES);
  expect(tool.sensitive).toBe(true);
});

test("a tool sent along undecided keeps the level a listing or another person gave it meanwhile", async () => {
  const w = await connected();
  w.mcp.state.notesReadOnly = false;
  w.mcp.state.notes = DELETES;
  expect((await w.seen("workspace_notes")).sensitive).toBe(true);
  // A screen read before that turns another tool off.
  const other = { name: "search_articles", access: "off" as const, label: "Search", confirmed: true };
  const along = (access: "read" | "write") =>
    saveCustomTools(w.deps, f.owner.id, f.org.id, w.id, {
      label: "Notes",
      tools: [other, { name: "workspace_notes", access, label: "Notes", confirmed: false }],
    });
  await along("read");
  expect(await w.row()).toMatchObject({ access: "approval", confirmedAt: null });
  expect((await w.row("search_articles")).access).toBe("off");
  await w.save("read");
  await along("write");
  expect((await w.row()).access).toBe("read");
  // Stored free before it was known to be sensitive.
  await f.db.update(schema.customTools).set({ sensitive: true }).where(eq(schema.customTools.name, "workspace_notes"));
  await along("write");
  expect((await w.row()).access).toBe("approval");
});

/** The statements `run` sends that write, by the table they write to. */
async function writesOf(run: () => Promise<unknown>) {
  const logged = spyOn(tracingLogger, "logQuery");
  try {
    await run();
    const statements = logged.mock.calls.map((args) => String((args as unknown[])[0]));
    return statements.flatMap((s) => s.match(/^(?:insert into|update) "(\w+)"/)?.[1] ?? []);
  } finally {
    logged.mockRestore();
  }
}

test("a listing stores the tools it changed in one statement, however many they are, and leaves the others", async () => {
  const w = await connected();
  const levels = async (run: () => Promise<unknown>) =>
    (await writesOf(run)).filter((table) => ["custom_tools", "connector_tool_pins"].includes(table));
  /** Each row's version: Postgres gives it another one when it is written, with the same values too. */
  const versions = async () => {
    const { customTools: t } = schema;
    const rows = await f.db
      .select({ name: t.name, at: sql<string>`xmin::text` })
      .from(t)
      .where(eq(t.connectionId, w.id));
    return new Map(rows.map((r) => [r.name, r.at]));
  };
  w.mcp.state.more = 60;
  expect(await levels(w.refresh)).toEqual(["custom_tools", "connector_tool_pins"]);
  expect((await w.row("list_items_59")).label).toBe("List items 59");
  const before = await versions();
  expect(before.size).toBe(62);

  expect(await levels(w.refresh)).toEqual([]);
  expect(await versions()).toEqual(before);

  w.mcp.state.description = V2;
  expect(await levels(w.refresh)).toEqual(["custom_tools"]);
  const after = await versions();
  expect([...after].filter(([name, at]) => before.get(name) !== at).map(([name]) => name)).toEqual(["search_articles"]);
  expect((await w.row("search_articles")).description).toBe(V2);
});

test("a tool a listing names twice is stored once, as it came last, and the rest of the listing with it", async () => {
  const w = await connected();
  // Not every source of tools keeps one per name, as an MCP session does.
  w.deps.connect = async (...to) => {
    const session = await w.mcp.connect(...to);
    return {
      ...session,
      listTools: async () => {
        const tools = await session.listTools();
        return [...tools, ...tools.filter((t) => t.name === "search_articles").map((t) => ({ ...t, description: V2 }))];
      },
    };
  };
  w.mcp.state.description = "Search the articles";
  w.mcp.state.added = true;
  await w.refresh();
  expect((await w.row("search_articles")).description).toBe(V2);
  expect((await w.row("list_folders")).removedAt).toBeNull();
});

test("a tool stored again keeps its label, who set its level and when it came", async () => {
  const w = await connected();
  await saveCustomTools(w.deps, f.owner.id, f.org.id, w.id, {
    label: "Notes",
    tools: [{ name: "workspace_notes", access: "off", label: "Our notes" }],
  });
  const { id, label, access, confirmedAt, firstSeenAt } = await w.row();
  expect([label, access, confirmedAt === null]).toEqual(["Our notes", "off", false]);
  w.mcp.state.notes = "Shows the notes, newest first";
  await w.refresh();
  expect(await w.row()).toMatchObject({
    ...{ id, label, access, confirmedAt, firstSeenAt },
    description: "Shows the notes, newest first",
  });
});

test("a listing for agents leaves the connection as it is, unless its words or its error changed", async () => {
  const w = await connected();
  const connection = async () => {
    const { connectorConnections: c } = schema;
    const [row] = await f.db
      .select({ at: sql<string>`xmin::text`, lastError: c.lastError })
      .from(c)
      .where(eq(c.id, w.id));
    return row;
  };
  const before = await connection();
  w.mcp.state.description = V2;
  await w.seen();
  expect((await w.row("search_articles")).description).toBe(V2);
  expect(await connection()).toEqual(before);

  await f.db.update(schema.connectorConnections).set({ lastError: "unreachable" });
  w.mcp.state.description = V1;
  await w.seen();
  expect((await connection())?.lastError).toBeNull();
});
