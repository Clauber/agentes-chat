import { afterEach, expect, setSystemTime, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  type AdminAsk,
  addChannelMember,
  askAdmins,
  type Brain,
  type BrainEvent,
  ConflictError,
  clearPlanLimits,
  createChannel,
  createJobHandlers,
  drainOutbox,
  insertMessage,
  listNotifications,
  markAllNotificationsRead,
  postPersonMessage,
  RESUME_AFTER_MS,
  RESUME_GAP_MS,
  resolveNotifications,
  settleAgentAiAsks,
  settleConnectCards,
  speechOwnerIn,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";
import { channelRoutine, fire } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  setSystemTime();
  clearPlanLimits();
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });
const asks = async (userId: string) =>
  (await listNotifications(deps(), userId, f.org.id)).items.filter((n) => n.kind === "admin_ask");

test("an ask to add an agent to a channel reaches who manages channels, merges, and is done once it's added", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "squad" });
  const ask = { what: "channel_agent" as const, channelId: room.id, agentId: f.agent.id };

  expect(await askAdmins(deps(), bia.id, f.org.id, ask)).toEqual({ sent: 1 });
  await askAdmins(deps(), bia.id, f.org.id, ask);
  const [row, ...more] = await asks(f.owner.id);
  expect(more).toEqual([]);
  expect(row).toMatchObject({
    waiting: true,
    source: { channelId: room.id, agentId: f.agent.id, label: "squad" },
    latest: { reason: "channel_agent" },
    actors: [{ type: "user", id: bia.id }],
  });

  await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { agentId: f.agent.id }, { pubsub: f.pubsub });
  expect(await asks(f.owner.id)).toEqual([]);
});

test("someone who may do it is told to, and a webhook ask names its service", async () => {
  f = await setup();
  await expect(askAdmins(deps(), f.owner.id, f.org.id, { what: "create_agents" })).rejects.toBeInstanceOf(
    ConflictError,
  );
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await askAdmins(deps(), bia.id, f.org.id, { what: "webhook", provider: "github" });
  expect((await asks(f.owner.id))[0]).toMatchObject({ waiting: false, latest: { reason: "webhook", title: "GitHub" } });
});

test("an ask to connect a service names it by the catalog or by its address, and is answered once the team has it", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const address = "https://mcp.tickets.example.com/mcp";
  for (const connector of ["meta-ads", address, address]) {
    await askAdmins(deps(), bia.id, f.org.id, { what: "connector", connector });
  }
  const shown = async () => (await asks(f.owner.id)).map((n) => [n.latest.reason, n.latest.title, n.source.connector]);
  expect((await shown()).sort()).toEqual([
    ["connector", "Meta Ads", "meta-ads"],
    ["connector", "mcp.tickets.example.com", address],
  ]);
  // A path or a query can be a server's only credential: the audit log keeps its origin alone.
  const logged = await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "admin.ask"));
  expect(logged.map((row) => row.details.connector).sort()).toEqual([
    "https://mcp.tickets.example.com",
    "https://mcp.tickets.example.com",
    "meta-ads",
  ]);
  for (const connector of ["", "not a service", "file:///etc/passwd", "https://user:pass@mcp.example.com/mcp"]) {
    await expect(askAdmins(deps(), bia.id, f.org.id, { what: "connector", connector })).rejects.toBeInstanceOf(
      ValidationError,
    );
  }

  const made = (serverUrl: string, ownerUserId: string | null) =>
    settleConnectCards(deps(), {
      id: crypto.randomUUID(),
      orgId: f.org.id,
      connector: "custom:tickets",
      serverUrl,
      label: "Tickets",
      ownerUserId,
      createdByUserId: f.owner.id,
    });
  await made(`${address}/`, f.owner.id);
  expect(await shown()).toHaveLength(2);
  await made(`${address}/`, null);
  expect(await shown()).toEqual([["connector", "Meta Ads", "meta-ads"]]);
  await made("https://mcp.facebook.com/ads", null);
  expect(await shown()).toEqual([]);
});

test("an ask to turn on voice reaches the server's owner alone, who can't ask themselves", async () => {
  f = await setup();
  const admin = await addMember(f.db, f.org.id, "admin", "ana");
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await f.db.insert(schema.instanceTelemetry).values({ ownerUserId: f.owner.id });
  expect(await speechOwnerIn(f.db, f.org.id)).toEqual({ userId: f.owner.id, name: f.owner.name });

  expect(await askAdmins(deps(), bia.id, f.org.id, { what: "voice" })).toEqual({ sent: 1 });
  expect((await asks(f.owner.id))[0]).toMatchObject({ latest: { reason: "voice" }, actors: [{ id: bia.id }] });
  // An admin of the workspace can't choose it: only who runs the server.
  expect(await asks(admin.id)).toEqual([]);
  await expect(askAdmins(deps(), f.owner.id, f.org.id, { what: "voice" })).rejects.toBeInstanceOf(ConflictError);
});

test("an ask for an agent's AI reaches its owner alone, else who manages it, and nobody who may change it asks", async () => {
  f = await setup();
  const ana = await addMember(f.db, f.org.id, "member", "ana");
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await f.db.update(schema.agents).set({ ownerUserId: ana.id }).where(eq(schema.agents.id, f.agent.id));
  const ask = { what: "agent_ai" as const, agentId: f.agent.id };

  expect(await askAdmins(deps(), bia.id, f.org.id, ask)).toEqual({ sent: 1 });
  await askAdmins(deps(), bia.id, f.org.id, ask);
  const [row, ...more] = await asks(ana.id);
  expect(more).toEqual([]);
  expect(row).toMatchObject({
    source: { agentId: f.agent.id, label: f.agent.name },
    latest: { reason: "agent_ai" },
    actors: [{ type: "user", id: bia.id }],
  });
  expect(await asks(f.owner.id)).toEqual([]);
  for (const may of [ana.id, f.owner.id])
    await expect(askAdmins(deps(), may, f.org.id, ask)).rejects.toBeInstanceOf(ConflictError);

  await f.db.update(schema.agents).set({ ownerUserId: null }).where(eq(schema.agents.id, f.agent.id));
  await askAdmins(deps(), bia.id, f.org.id, ask);
  expect(await asks(f.owner.id)).toHaveLength(1);
});

test("a second ask, of any kind, adds to an unread row, and comes as a new one once the first was read or done", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const caio = await addMember(f.db, f.org.id, "member", "caio");
  await f.db.insert(schema.instanceTelemetry).values({ ownerUserId: f.owner.id });
  await f.db.update(schema.agents).set({ ownerUserId: f.owner.id }).where(eq(schema.agents.id, f.agent.id));
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "squad" });
  const card = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: room.id,
    author: { type: "agent", agentId: f.agent.id, runId: null, hop: 0, stretchId: null },
    body: "Connect it",
    meta: { actionCard: { kind: "connect_app", params: { connector: "meta-ads" } } },
  });
  const kinds: AdminAsk[] = [
    { what: "channel_agent", channelId: room.id, agentId: f.agent.id },
    { what: "create_agents" },
    { what: "webhook", provider: "github" },
    { what: "voice" },
    { what: "connector", messageId: card.id },
    { what: "connector", connector: "meta-ads" },
    { what: "agent_ai", agentId: f.agent.id },
  ];
  // Weeks between them: an ask is never taken for the first one retried.
  let now = Date.parse("2030-01-01T09:00:00Z");
  const later = () => {
    now += 21 * 86_400_000;
    return { ...deps(), now: () => new Date(now) };
  };
  for (const ask of kinds) {
    // Only its asker is one person's to ask: letting them create agents.
    const other = ask.what === "create_agents" ? bia : caio;
    const send = (who: { id: string }) => askAdmins(later(), who.id, f.org.id, ask);
    const unread = async () => (await asks(f.owner.id)).filter((n) => !n.readAt);

    expect([ask.what, await send(bia), await send(other)]).toEqual([ask.what, { sent: 1 }, { sent: 1 }]);
    const [row, ...more] = await unread();
    expect([ask.what, more, row?.count]).toEqual([ask.what, [], 2]);
    expect(row?.actors.map((a) => a.id)).toEqual(other === bia ? [bia.id] : [caio.id, bia.id]);

    await markAllNotificationsRead(deps(), f.owner.id, f.org.id);
    expect(await unread()).toEqual([]);
    expect(await send(other)).toEqual({ sent: 1 });
    const [again] = await unread();
    expect([ask.what, again?.count, again?.actors.map((a) => a.id)]).toEqual([ask.what, 1, [other.id]]);

    await resolveNotifications(deps(), f.org.id, { ids: (await asks(f.owner.id)).map((n) => n.id) });
    expect(await asks(f.owner.id)).toEqual([]);
    expect(await send(bia)).toEqual({ sent: 1 });
    expect([ask.what, (await asks(f.owner.id)).length]).toEqual([ask.what, 1]);
    await resolveNotifications(deps(), f.org.id, { ids: (await asks(f.owner.id)).map((n) => n.id) });
  }
});

test("an ask for an agent's AI is done once that agent answers with one, never on an older answer", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await f.db.update(schema.agents).set({ ownerUserId: f.owner.id }).where(eq(schema.agents.id, f.agent.id));
  const answers = async () => {
    await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, {
      body: `@${f.agent.handle} hi`,
    });
    await drainOutbox(f.db, f.handlers);
  };
  await answers();
  await askAdmins(deps(), bia.id, f.org.id, { what: "agent_ai", agentId: f.agent.id });
  expect(await settleAgentAiAsks(deps())).toBe(0);
  expect(await asks(f.owner.id)).toHaveLength(1);
  await answers();
  expect(await settleAgentAiAsks(deps())).toBe(1);
  expect(await asks(f.owner.id)).toEqual([]);
});

test("an ask for an agent's AI stays open while its plan cuts the answer midway, though the turn's tokens are recorded", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const { machineId } = await pairMachine(deps(), f.owner.id, f.org.id, {
    name: "Studio",
    protocol: MACHINE_PROTOCOL_VERSION,
    exec: true,
  });
  const executors = { claude: { version: "2.1.318", loggedIn: true }, detectedAt: new Date().toISOString() };
  await f.db.update(schema.machines).set({ executors }).where(eq(schema.machines.id, machineId));
  await f.db
    .update(schema.agents)
    .set({ ownerUserId: f.owner.id, machineId, brain: "claude_code", brainModel: "opus" })
    .where(eq(schema.agents.id, f.agent.id));
  const usage: BrainEvent = { type: "usage", input: 40, output: 5, source: "plan", model: "claude-opus-5-5" };
  // A set clock: the turn comes after the ask and before the reset, however long the work between them takes.
  const now = Date.now();
  setSystemTime(new Date(now));
  let end: BrainEvent[] = [
    { type: "limit", resetsAt: new Date(now + 150).toISOString() },
    { type: "error", code: "plan_limit", message: "You've hit your limit", retryable: true },
  ];
  const brain: Brain = {
    kind: "claude_code",
    async *run() {
      yield usage;
      yield* end;
    },
  };
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: {
      status: async (id) => ({
        id,
        orgId: f.org.id,
        name: "Studio",
        online: true,
        execAllowed: true,
        os: "darwin",
        protocol: MACHINE_PROTOCOL_VERSION,
        executors,
      }),
    },
  });
  const statuses = async () => (await f.db.select().from(schema.agentRuns)).map((r) => r.status);
  await askAdmins(deps(), bia.id, f.org.id, { what: "agent_ai", agentId: f.agent.id });

  setSystemTime(new Date(now + 50));
  await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body: `@${f.agent.handle} hi` });
  await drainOutbox(f.db, handlers);
  expect(await statuses()).toEqual(["waiting_input"]);
  const recorded = await f.db.select().from(schema.usageRecords);
  expect(recorded.map((u) => [u.kind, u.partial])).toEqual([["agent", false]]);
  expect(await settleAgentAiAsks(deps())).toBe(0);
  expect(await asks(f.owner.id)).toHaveLength(1);

  // Let go while it waits, as `closeParked` ends it: done, and nobody was answered.
  const [parked] = await f.db.select().from(schema.agentRuns);
  if (!parked) throw new Error("no run");
  await f.db
    .update(schema.agentRuns)
    .set({ status: "done", transcript: { ...parked.transcript, catchUpTriage: { calls: 0, outcome: "closed" } } });
  expect(await settleAgentAiAsks(deps())).toBe(0);
  await f.db.update(schema.agentRuns).set({ status: parked.status, transcript: parked.transcript });

  end = [{ type: "done", text: "All tidy." }];
  setSystemTime(new Date(now + 200));
  await drainOutbox(f.db, handlers, { now: new Date(Date.now() + RESUME_AFTER_MS + RESUME_GAP_MS) });
  expect(await statuses()).toEqual(["done"]);
  expect(await settleAgentAiAsks(deps())).toBe(1);
});

test("an ask for an agent's AI stays open when only a routine on a model of its own answers", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await f.db.update(schema.agents).set({ ownerUserId: f.owner.id }).where(eq(schema.agents.id, f.agent.id));
  const routine = await channelRoutine(f);
  await f.db
    .update(schema.routines)
    .set({ model: { brain: "model", model: "claude-haiku-5-5" } })
    .where(eq(schema.routines.id, routine.id));
  await askAdmins(deps(), bia.id, f.org.id, { what: "agent_ai", agentId: f.agent.id });

  await fire(f, routine.id, new Date(), "schedule");
  await drainOutbox(f.db, f.handlers);
  const recorded = await f.db.select().from(schema.usageRecords);
  expect(recorded.map((u) => [u.kind, u.model])).toEqual([["agent", "claude-haiku-5-5"]]);
  expect(await settleAgentAiAsks(deps())).toBe(0);
  expect(await asks(f.owner.id)).toHaveLength(1);
});
