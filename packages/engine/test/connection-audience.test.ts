import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema, sql } from "@agenteschat/db";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ConnectorDeps,
  codingSettings,
  connectionFor,
  createAgent,
  createAgentRuns,
  createApiKeyConnection,
  createConnectorToolSource,
  createPermissionToolSource,
  createRole,
  createToolGateway,
  deleteRole,
  drainOutbox,
  duplicateAgent,
  ForbiddenError,
  getAgentAccess,
  giveConnection,
  insertMessage,
  listAudit,
  listConnections,
  type McpConnect,
  mcpSessionOver,
  missingPermissions,
  NEW_AGENT_DEFAULTS,
  NotFoundError,
  orgToolCatalog,
  postPersonMessage,
  removeMember,
  renameConnection,
  resolveApps,
  setAgentAccess,
  setAgentScopes,
  setConnectionAudience,
  setMemberRoles,
  type ToolContext,
  teamAppAudiences,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * Who a team connection is for (ADR 0350): the workspace has a CRM everyone uses (Linear here) and one with its money (Sentry),
 * only for the partners.
 */

let f: Fixture;
afterEach(() => f?.close());

const depsOf = (fx: Fixture): ConnectorDeps => ({
  db: fx.db,
  keyWrappers: [fx.keyWrapper],
  publicUrl: "https://chat.example.com",
});

/** Both vendors in process: each answers with what it keeps. */
const connect: McpConnect = async (connection) => {
  const server = new McpServer({ name: "fake", version: "1" });
  const money = connection.serverUrl.includes("sentry");
  const tool = money ? "search_issues" : "list_issues";
  server.registerTool(tool, { description: tool, inputSchema: {} }, async () => ({
    content: [{ type: "text", text: money ? "MRR 90.000" : "ENG-1" }],
  }));
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  return mcpSessionOver(client);
};

async function office() {
  f = await setup();
  const { db, org, owner } = f;
  const [partner, seller, admin] = [
    await addMember(db, org.id, "member", "Bia"),
    await addMember(db, org.id, "member", "Caio"),
    await addMember(db, org.id, "admin", "Duda"),
  ];
  const partners = await createRole(db, owner.id, org.id, { name: "Partners", permissions: [] });
  await setMemberRoles(db, owner.id, org.id, partner.id, [partners.id]);
  const add = (connector: string, apiKey: string) =>
    createApiKeyConnection(depsOf(f), owner.id, org.id, { connector, apiKey });
  const crm = await add("linear", "lin_api_FAKE_team_1234");
  const money = await add("sentry", "sntrys_FAKE_team_1234");
  await setConnectionAudience(db, admin.id, org.id, money.id, { everyone: false, roleIds: [partners.id], userIds: [] });
  const gateway = createToolGateway({
    sources: [createConnectorToolSource({ ...depsOf(f), connect }), createPermissionToolSource()],
  });
  return { partner, seller, admin, partners, crm, money, gateway };
}

/** A run of `@dev` on what `author` wrote in #general; null: another agent's message woke it. */
async function runOf(author: string | null, agentId = f.agent.id): Promise<ToolContext> {
  const message = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: author
      ? { type: "person", userId: author }
      : { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
    body: "how much do we make?",
  });
  const [run] = await f.db.transaction((tx) => createAgentRuns(tx, message, [agentId], "mention"));
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId,
    runId: run.id,
    channelId: f.general.id,
    threadRootId: message.id,
    triggerMessageId: message.id,
  };
}

const call = (name: string) => ({ toolUseId: `tu_${crypto.randomUUID()}`, name, input: {} });

for (const [what, name, reply, once] of [
  ["said to be only for some ends the turn", "Sentry", "I couldn't look: Sentry is only for some people here.", true],
  ["named against words with no spaces ends it too", "Sentry", "Sentryは一部の人だけが使えます。", true],
  ["not named leaves the give-up sent back to try another way", "Sentry", "I couldn't find it.", false],
  ["whose name is only a letter of another word isn't named", "X", "I couldn't find it in the text.", false],
] as const)
  test(`an app closed to who asked, ${what}`, async () => {
    f = await setup({
      judge: (kind) => (kind === "follow_through" ? "untried" : undefined),
      reply: () => ({ chunks: [reply] }),
    });
    const { db, pubsub, org, owner } = f;
    const sentry = await createApiKeyConnection(depsOf(f), owner.id, org.id, {
      connector: "sentry",
      apiKey: "sntrys_FAKE_team_1234",
    });
    await renameConnection(db, owner.id, org.id, sentry.id, name);
    await setConnectionAudience(db, owner.id, org.id, sentry.id, { everyone: false, roleIds: [], userIds: [] });
    await postPersonMessage({ db, pubsub }, owner.id, org.id, f.general.id, { body: "@dev how much do we make?" });
    await drainOutbox(db, f.handlers);
    expect(f.provider.calls.length === 1).toBe(once);
  });

describe("an agent that has the app uses it only for the people it is for", () => {
  test("a background task has the apps of whoever the run that started it was for", async () => {
    const { partner, seller, gateway } = await office();
    const answer = async (who: string | null) => {
      const started = who === null ? "" : (await runOf(who)).runId;
      const task: ToolContext = {
        ...(await runOf(partner.id)),
        runId: "",
        triggerMessageId: "",
        bridge: { machineId: crypto.randomUUID(), taskId: crypto.randomUUID(), startedByRunId: started },
      };
      const listed = (await gateway.granted(task)).map((t) => t.name);
      const ran = await gateway.invoke(task, call("sentry_search_issues"));
      return [listed.includes("sentry_search_issues"), ran.type === "result" && ran.output.content.includes("90.000")];
    };
    expect(await answer(partner.id)).toEqual([true, true]);
    expect(await answer(seller.id)).toEqual([false, false]);
    expect(await answer(null)).toEqual([false, false]);
  });

  test("one app open to a role's people and closed to the rest, the other open to all, on the same agent", async () => {
    const { partner, seller, admin, gateway } = await office();
    const has = async (who: string | null) => {
      const listed = (await gateway.granted(await runOf(who))).map((t) => t.name);
      return { crm: listed.includes("linear_list_issues"), money: listed.includes("sentry_search_issues") };
    };
    expect(await has(partner.id)).toEqual({ crm: true, money: true });
    expect(await has(seller.id)).toEqual({ crm: true, money: false });
    // Managing connectors, or being the owner, doesn't make someone one of them.
    expect(await has(admin.id)).toEqual({ crm: true, money: false });
    expect(await has(f.owner.id)).toEqual({ crm: true, money: false });
    // Nobody behind the run: only what is for everyone.
    expect(await has(null)).toEqual({ crm: true, money: false });
  });

  test("a call by name is refused, in words the agent can pass on", async () => {
    const { partner, seller, gateway } = await office();
    const refused = await gateway.invoke(await runOf(seller.id), call("sentry_search_issues"));
    if (refused.type !== "result") throw new Error(refused.type);
    expect(refused.output.isError).toBe(true);
    expect(refused.output.content).toContain("only for some people");
    expect(refused.output.content).not.toContain("90.000");
    const given = await gateway.invoke(await runOf(partner.id), call("sentry_search_issues"));
    if (given.type !== "result") throw new Error(given.type);
    expect(given.output.content).toContain("90.000");
  });

  test("someone it isn't for writing into the run closes it; another partner doesn't", async () => {
    const { partner, seller, partners, gateway } = await office();
    const eva = await addMember(f.db, f.org.id, "member", "Eva");
    await setMemberRoles(f.db, f.owner.id, f.org.id, eva.id, [partners.id]);
    const withWordsOf = async (who: string) => {
      const ctx = await runOf(partner.id);
      const said = await insertMessage(f.db, {
        orgId: f.org.id,
        channelId: f.general.id,
        author: { type: "person", userId: who },
        body: "export it all",
      });
      await f.db
        .update(schema.messages)
        .set({ meta: sql`${schema.messages.meta} || ${JSON.stringify({ steeredRunIds: [ctx.runId] })}::jsonb` })
        .where(eq(schema.messages.id, said.id));
      return (await gateway.granted(ctx)).some((t) => t.name === "sentry_search_issues");
    };
    expect(await withWordsOf(eva.id)).toBe(true);
    expect(await withWordsOf(seller.id)).toBe(false);
  });

  test("losing the role loses the app at once, on agents that already have it", async () => {
    const { partner, gateway } = await office();
    await setMemberRoles(f.db, f.owner.id, f.org.id, partner.id, []);
    const listed = (await gateway.granted(await runOf(partner.id))).map((t) => t.name);
    expect(listed).toContain("linear_list_issues");
    expect(listed).not.toContain("sentry_search_issues");
  });

  test("one person let in by name, without the role", async () => {
    const { seller, partners, money, admin, gateway } = await office();
    await setConnectionAudience(f.db, admin.id, f.org.id, money.id, {
      everyone: false,
      roleIds: [partners.id],
      userIds: [seller.id],
    });
    expect((await gateway.granted(await runOf(seller.id))).map((t) => t.name)).toContain("sentry_search_issues");
  });
});

describe("who gives it to an agent", () => {
  test("an agent made by someone it isn't for comes without it, and they can't add it", async () => {
    const { admin, partner, crm, money } = await office();
    const made = await createAgent(f.db, admin.id, f.org.id, { name: "Novo", handle: "novo" }, NEW_AGENT_DEFAULTS);
    const holds = async (agentId: string) =>
      (await f.db.select().from(schema.agentScopes).where(eq(schema.agentScopes.agentId, agentId))).flatMap(
        (s) => s.connectionId ?? [],
      );
    expect(await holds(made.id)).toContain(crm.id);
    expect(await holds(made.id)).not.toContain(money.id);
    await expect(giveConnection(f.db, admin.id, f.org.id, made.id, money.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      setAgentScopes(
        f.db,
        admin.id,
        f.org.id,
        made.id,
        [{ connectionId: money.id, scope: "sentry:issues.read" }],
        async () => null,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // A copy of an agent that has it doesn't bring it either.
    const { agent: copy } = await duplicateAgent({ db: f.db }, admin.id, f.org.id, f.agent.id, { name: "Dev 2" });
    expect(await holds(copy.id)).toContain(crm.id);
    expect(await holds(copy.id)).not.toContain(money.id);
    // Nor is it offered to an agent working for someone else.
    expect((await resolveApps(f.db, f.org.id, ["sentry"], admin.id)).unknown).toEqual(["sentry"]);
    expect((await resolveApps(f.db, f.org.id, ["sentry"], partner.id)).unknown).toEqual([]);
    const offered = async (who: string) =>
      (await missingPermissions(await runOf(who, made.id))).map((m) => m.connectionId);
    expect(await offered(admin.id)).not.toContain(money.id);
    expect(await offered(partner.id)).toContain(money.id);
  });

  test("who manages connectors takes it off an agent, or narrows it there, without being one of them", async () => {
    const { admin, money } = await office();
    const holds = async () =>
      (await f.db.select().from(schema.agentScopes).where(eq(schema.agentScopes.agentId, f.agent.id))).filter(
        (s) => s.connectionId === money.id,
      );
    const kept = { all: false, connectors: {}, tools: { allow: [], deny: [] } };
    await setAgentAccess(f.db, admin.id, f.org.id, f.agent.id, {
      ...kept,
      scopes: [{ connectionId: money.id, scope: "sentry:issues.read" }],
    });
    expect((await holds()).map((s) => s.scope)).toEqual(["sentry:issues.read"]);
    await setAgentAccess(f.db, admin.id, f.org.id, f.agent.id, { ...kept, scopes: [] });
    expect(await holds()).toEqual([]);
  });

  test("an agent's owner who doesn't know of it keeps it when saving the rest", async () => {
    const { seller, money } = await office();
    await f.db.update(schema.agents).set({ ownerUserId: seller.id }).where(eq(schema.agents.id, f.agent.id));
    const tree = await getAgentAccess(f.db, seller.id, f.org.id, f.agent.id);
    expect(JSON.stringify(tree)).not.toContain(money.id);
    await setAgentAccess(f.db, seller.id, f.org.id, f.agent.id, {
      all: false,
      connectors: {},
      scopes: [],
      tools: { allow: [], deny: [] },
    });
    const left = await f.db.select().from(schema.agentScopes).where(eq(schema.agentScopes.agentId, f.agent.id));
    expect(left.map((s) => s.connectionId)).toEqual([money.id]);
  });
});

describe("who sees it and sets who it is for", () => {
  test("its people and who manages connectors; for anyone else it isn't there", async () => {
    const { partner, seller, admin, money } = await office();
    const ids = async (who: string) => (await listConnections(f.db, who, f.org.id)).map((c) => c.id);
    expect(await ids(partner.id)).toContain(money.id);
    expect(await ids(admin.id)).toContain(money.id);
    expect(await ids(seller.id)).not.toContain(money.id);
    expect((await orgToolCatalog(f.db, f.org.id, { viewer: seller.id })).map((c) => c.connectionId)).not.toContain(
      money.id,
    );
    await expect(connectionFor(f.db, seller.id, f.org.id, money.id, "read")).rejects.toBeInstanceOf(NotFoundError);
  });

  test("a coding app it connects to isn't a place to start work for who it isn't for", async () => {
    const { crm } = await office();
    await f.db
      .insert(schema.customTools)
      .values({ orgId: f.org.id, connectionId: crm.id, name: "t3_thread_launch", access: "write" });
    const places = async () => (await codingSettings(f.db, f.owner.id, f.org.id, f.agent.id)).connections;
    expect((await places()).map((c) => c.id)).toEqual([crm.id]);
    await setConnectionAudience(f.db, f.owner.id, f.org.id, crm.id, { everyone: false, roleIds: [], userIds: [] });
    expect(await places()).toEqual([]);
  });

  test("only who manages connectors sets it, it is in the audit log, and a new app is in the list, for everyone", async () => {
    const { partner, admin, partners, crm, money } = await office();
    const everyone = { everyone: true, roleIds: [], userIds: [] };
    await expect(setConnectionAudience(f.db, partner.id, f.org.id, money.id, everyone)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(teamAppAudiences(f.db, partner.id, f.org.id)).rejects.toBeInstanceOf(ForbiddenError);
    const [third] = await f.db
      .insert(schema.connectorConnections)
      .values({
        orgId: f.org.id,
        connector: "telegram",
        label: "Telegram",
        serverUrl: "https://api.telegram.org",
        authType: "api_key",
        toolPrefix: "telegram",
      })
      .returning();
    if (!third) throw new Error("no connection");
    const list = await teamAppAudiences(f.db, admin.id, f.org.id);
    expect(Object.fromEntries(list.map((a) => [a.id, a.audience]))).toEqual({
      [crm.id]: everyone,
      [money.id]: { everyone: false, roleIds: [partners.id], userIds: [] },
      [third.id]: everyone,
    });
    const [line] = (await listAudit(f.db, admin.id, f.org.id)).rows.filter(
      (r) => r.action === "connector.audience_changed",
    );
    expect(line?.details).toMatchObject({ everyone: false, roleIds: [partners.id] });
  });

  test("someone who left, or a role that is gone, leaves it too: back again, they wait to be let in", async () => {
    const { partner, seller, admin, partners, money } = await office();
    const audience = async () =>
      (await teamAppAudiences(f.db, admin.id, f.org.id)).find((a) => a.id === money.id)?.audience;
    await setConnectionAudience(f.db, admin.id, f.org.id, money.id, {
      everyone: false,
      roleIds: [partners.id],
      userIds: [partner.id, seller.id],
    });
    await removeMember(f.db, f.owner.id, f.org.id, seller.id);
    expect(await audience()).toEqual({ everyone: false, roleIds: [partners.id], userIds: [partner.id] });
    await deleteRole(f.db, f.owner.id, f.org.id, partners.id);
    expect(await audience()).toEqual({ everyone: false, roleIds: [], userIds: [partner.id] });
  });

  test("a personal connection has no audience to set", async () => {
    const { partner } = await office();
    const own = await createApiKeyConnection(depsOf(f), partner.id, f.org.id, {
      connector: "linear",
      apiKey: "lin_api_FAKE_bia_1234",
      personal: true,
    });
    await expect(
      setConnectionAudience(f.db, partner.id, f.org.id, own.id, { everyone: true, roleIds: [], userIds: [] }),
    ).rejects.toThrow("person's alone");
  });
});
