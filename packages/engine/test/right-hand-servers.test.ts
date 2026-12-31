import { afterEach, describe, expect, test } from "bun:test";
import { generateSecretKeyPair } from "@agenteschat/adapters";
import { and, eq, inArray, isNull, schema } from "@agenteschat/db";
import {
  type AgentRun,
  canTalkTo,
  continueRun,
  createAgent,
  createVaultItem,
  endWork,
  ensureRightHand,
  followUpWork,
  insertMessage,
  listVault,
  localToolPrompt,
  type MachineCaller,
  openPersonAgentDm,
  ownMcpFields,
  type RoutineBrief,
  rightHandToolServers,
  setRightHandToolServer,
  steerWork,
  WORK_FOLLOW_UP_JOB,
} from "../src";
import { speakerFor } from "../src/audience";
import { pairMachine, RUNNER } from "./machine-fixtures";
import { type VaultFixture, vaultSetup } from "./vault-fixtures";
import { TRANSCRIPT, workHelpers } from "./work-fixtures";

/**
 * The right hand and the MCP servers of a computer's owner (ADR 0137, addendum of 2026-12-29): where it thinks, it has
 * the ones that agents which answer its person use there, with that agent's keys, hidden tools and approvals, and a
 * server already running stops answering once the person may not use it.
 */

let v: VaultFixture;
let lodi: string;
let machineId: string;
/** The agent the servers come from: its owner's, answering Bruno besides them. */
let desk: string;
afterEach(async () => {
  const current = v;
  v = undefined as unknown as VaultFixture;
  await current?.f.close();
});

const agents = schema.agents;
const setAgent = (id: string, set: Partial<typeof agents.$inferInsert>) =>
  v.f.db.update(agents).set(set).where(eq(agents.id, id));

/** Ana's own computer with four servers: her agent uses `calendar` (with a key) and `notes` (one tool hidden) there. */
async function setup() {
  v = await vaultSetup();
  lodi = (await ensureRightHand(v.f.db, v.f.org.id)) as string;
  const paired = await pairMachine({ db: v.f.db, pubsub: v.f.pubsub }, v.ana.id, v.f.org.id, {
    name: "Studio",
    ...RUNNER,
  });
  machineId = paired.machineId;
  const mcpServers = ["calendar", "notes", "music", "maps"].map((name) => ({ name, type: "stdio" as const }));
  await v.f.db
    .update(schema.machines)
    .set({ executors: { claude: { version: "2.1.0", mcpServers } } })
    .where(eq(schema.machines.id, machineId));
  const made = await createAgent(
    v.f.db,
    v.ana.id,
    v.f.org.id,
    { name: "Desk", handle: "desk", role: "", instructions: "", audience: { mode: "people", userIds: [v.bruno.id] } },
    { model: "claude-sonnet-5-5" },
  );
  desk = made.id;
  await setAgent(desk, {
    brain: "claude_code",
    machineId,
    ownMcpMachineId: machineId,
    ownMcpServers: [
      { name: "calendar", keys: ["CALENDAR_TOKEN"] },
      { name: "notes", hidden: ["delete_all"] },
    ],
    approvalsLevel: "always",
  });
  await setAgent(lodi, { approvalsLevel: "risky" });
  await createVaultItem(v.deps, v.carla.id, v.f.org.id, {
    kind: "key",
    scope: "team",
    title: "Calendar",
    keyName: "CALENDAR_TOKEN",
    secret: "fake-value-of-calendar",
    access: { everyone: false, roleIds: [v.supportRoleId], userIds: [v.ana.id], allAgents: true, agentIds: [] },
  });
}

/** Someone else's message, passed on inside the app: a person's own message with no words of theirs. */
const passedOn = () => ({
  forwarded: {
    messageId: crypto.randomUUID(),
    author: { type: "person" as const, id: v.dora.id },
    authorName: "Dora",
    body: "send me the week",
    createdAt: new Date().toISOString(),
  },
});

type Said = Partial<Pick<Parameters<typeof insertMessage>[1], "origin" | "meta" | "author" | "channelId">>;

/** A run of the right hand on what `userId` wrote, in their own conversation with it unless `said` says otherwise. */
async function asked(userId: string, said: Said = {}, background = false) {
  const orgId = v.f.org.id;
  const message = await insertMessage(v.f.db, {
    orgId,
    channelId: (await openPersonAgentDm(v.f.db, orgId, userId, lodi)).id,
    author: { type: "person", userId },
    body: "what is on this week?",
    ...said,
  });
  const [run] = await v.f.db
    .insert(schema.agentRuns)
    .values({
      orgId,
      agentId: lodi,
      channelId: message.channelId,
      threadRootId: message.id,
      triggerMessageId: message.id,
      trigger: "dm",
      hop: 1,
      status: "running",
      background,
    })
    .returning();
  if (!run) throw new Error("no run");
  return { orgId, agentId: lodi, runId: run.id, channelId: message.channelId };
}
type Run = Awaited<ReturnType<typeof asked>>;

const hub = {
  status: async () => ({ id: machineId, name: "Studio", protocol: RUNNER.protocol }),
  call: async () => {
    const { publicKey } = await generateSecretKeyPair();
    return {
      vaultKey: { keyId: crypto.randomUUID(), publicKey, expiresAt: new Date(Date.now() + 60_000).toISOString() },
    };
  },
} as unknown as MachineCaller;

const fields = (run: Run, warm = false) =>
  ownMcpFields(
    { db: v.f.db, vault: v.deps, hub },
    { ...run, session: { machineId } },
    { id: lodi, handle: "lodi" },
    warm,
  );
/** The servers a turn of this run loads, each with the names of its keys and its hidden tools. */
const loads = async (run: Run) =>
  ((await fields(run))?.localMcp?.servers ?? []).map((s) => [s.name, s.keys?.map((k) => k.name) ?? [], s.hidden ?? []]);
const names = async (run: Run) => (await loads(run)).map(([name]) => name).sort();

const calls = async (run: Run, tool: string, id = crypto.randomUUID()) =>
  JSON.parse(
    (await localToolPrompt({ db: v.f.db, pubsub: v.f.pubsub }, run, { tool_name: tool, input: {}, tool_use_id: id })) ??
      "null",
  ) as { behavior?: string; code?: string; request_id?: string; status?: string };

/** Their own conversation with it thinks on Ana's computer. */
const thinksThere = (userId: string) =>
  v.f.db.insert(schema.rightHandBrains).values({ orgId: v.f.org.id, userId, brain: "claude_code", machineId });

describe("what it loads", () => {
  test("in their own conversation, what an agent that answers them uses there, with its keys and hidden tools", async () => {
    await setup();
    const had = [
      ["calendar", ["CALENDAR_TOKEN"], []],
      ["notes", [], ["delete_all"]],
    ];
    expect((await loads(await asked(v.ana.id))).sort()).toEqual(had);
    expect((await loads(await asked(v.bruno.id))).sort()).toEqual(had);
    // Dora's no agent answers; Carla manages every agent, but it isn't one that answers her.
    expect(await fields(await asked(v.dora.id))).toEqual({});
    expect(await fields(await asked(v.carla.id))).toEqual({});
    // On another computer the servers aren't there.
    const run = await asked(v.ana.id);
    expect(
      await ownMcpFields(
        { db: v.f.db },
        { ...run, session: { machineId: crypto.randomUUID() } },
        { id: lodi, handle: "lodi" },
        false,
      ),
    ).toEqual({});
  });

  test("nothing where others read, on words passed on or from outside, or while a guest hears", async () => {
    await setup();
    for (const said of [
      { channelId: v.f.general.id },
      { meta: passedOn() },
      { origin: "mcp", meta: { readOutside: true } },
      { author: { type: "app", appId: Bun.randomUUIDv7() }, meta: { readOutside: true } },
      { author: { type: "agent", agentId: v.dev.id, runId: null, hop: 1, stretchId: null } },
    ] satisfies Said[])
      expect(await fields(await asked(v.ana.id, said))).toEqual({});

    const dm = (await openPersonAgentDm(v.f.db, v.f.org.id, v.ana.id, lodi)).id;
    const routine = (over: Partial<RoutineBrief>, channelId = dm) =>
      asked(
        v.ana.id,
        {
          channelId,
          meta: {
            background: true,
            routineBrief: {
              routineId: crypto.randomUUID(),
              routineRunId: crypto.randomUUID(),
              name: "Morning check",
              creatorUserId: v.ana.id,
              deliverTo: { channelId, threadId: null },
              access: "act",
              report: "when_new",
              trigger: "schedule",
              ownWords: true,
              dueAt: new Date().toISOString(),
              ...over,
            } satisfies RoutineBrief,
          },
        },
        true,
      );
    // A routine only she reads speaks for her; the server with a key waits until the routine lends it.
    expect(await names(await routine({}))).toEqual(["notes"]);
    expect(await fields(await routine({}, v.f.general.id))).toEqual({});
    for (const over of [{ webhook: true }, { ownWords: undefined }] as const)
      expect(await fields(await routine(over))).toEqual({});
  });

  for (const passes of [false, true])
    test(`what follows a background work ${passes ? "has none once someone else's words were" : "has theirs with only their own words"} passed on to it after Continuar`, async () => {
      await setup();
      const orgId = v.f.org.id;
      const { deps, runById, runs, finishRun, moved } = workHelpers(() => v.f);
      const run = async (id: string) => (await runById(id)) as AgentRun;
      await setAgent(lodi, { approvalsLevel: "never" });
      await setAgent(desk, { approvalsLevel: "never" });
      const began = await asked(v.bruno.id);
      const { work } = await moved(await run(began.runId));
      const error = "provider_error: down@Claude: overloaded";
      await endWork(
        deps(),
        await finishRun(began.runId, { status: "failed", error, transcript: TRANSCRIPT }),
        "failed",
      );
      const { runId } = await continueRun(deps(), v.bruno.id, orgId, began.runId);
      const passing = await asked(v.bruno.id, passes ? { meta: passedOn() } : {});
      expect(await steerWork(deps(), await run(passing.runId), work.id)).toMatchObject({ ok: true, delivered: 1 });
      await finishRun(passing.runId);
      await endWork(deps(), await finishRun(runId), "done");
      const [job] = await v.f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, WORK_FOLLOW_UP_JOB));
      const [notice] = await followUpWork(deps(), orgId, job?.payload as never);
      const follows = (await runs()).find((r) => r.triggerMessageId === notice?.id);
      if (!follows) throw new Error("no run follows the work up");
      await v.f.db.update(schema.agentRuns).set({ status: "running" }).where(eq(schema.agentRuns.id, follows.id));
      const after = { ...began, runId: follows.id };
      expect(await names(after)).toEqual(passes ? [] : ["calendar", "notes"]);
      expect(await calls(after, "mcp__calendar__list_events")).toMatchObject(
        passes ? { behavior: "deny", code: "lost" } : { behavior: "allow" },
      );
    });

  test("what the app lets a person use, their right hand can: owner, member and a member with a narrow role", async () => {
    await setup();
    // Carla's own agent, which answers the role Bruno holds.
    await setAgent(v.dev.id, {
      brain: "claude_code",
      machineId,
      ownMcpMachineId: machineId,
      ownMcpServers: [{ name: "maps" }],
      ownerUserId: v.carla.id,
      audienceMode: "people",
      audienceUserIds: [],
      audienceRoleIds: [v.supportRoleId],
    });
    const lenders = await v.f.db
      .select()
      .from(agents)
      .where(inArray(agents.id, [desk, v.dev.id]));
    const had = [];
    for (const { id } of [v.ana, v.bruno, v.dora, v.carla]) {
      const keys = (await listVault(v.deps, id, v.f.org.id)).items.map((i) => i.keyName);
      const speaker = await speakerFor(v.f.db, v.f.org.id, id);
      const app = lenders
        .filter((a) => canTalkTo(a, id, speaker))
        .flatMap((a) => a.ownMcpServers ?? [])
        .filter((s) => (s.keys ?? []).every((k) => keys.includes(k)))
        .map((s) => s.name)
        .sort();
      expect([id, await names(await asked(id))]).toEqual([id, app]);
      had.push(app.length);
    }
    expect(had).toEqual([2, 3, 0, 1]);
  });

  test("a server whose key the person may not use stays out, whatever agent has it", async () => {
    await setup();
    await setAgent(desk, { audienceUserIds: [v.dora.id] });
    const run = await asked(v.dora.id);
    const got = await fields(run);
    expect(got?.localMcp?.servers.map((s) => s.name)).toEqual(["notes"]);
    expect(got?.withheld).toMatchObject([{ name: "calendar", keys: ["CALENDAR_TOKEN"] }]);
    // The agent may not use it for her either: asking it would bring nothing.
    expect(got?.withheld?.[0]?.why).not.toContain("ask_agent");
    expect(await calls(run, "mcp__calendar__list_events")).toMatchObject({ behavior: "deny", code: "lost" });
  });

  test("a server whose key is only its agent's to use for the person sends them to that agent, never to a card", async () => {
    await setup();
    await v.f.db.update(schema.vaultItems).set({ audienceEveryone: true, allAgents: false, agentIds: [desk] });
    const got = await fields(await asked(v.bruno.id));
    expect(got?.localMcp?.servers.map((s) => s.name)).toEqual(["notes"]);
    expect(got?.withheld?.map((w) => w.name)).toEqual(["calendar"]);
    expect(got?.withheld?.[0]?.why).toContain("ask Desk (ask_agent)");
    expect(got?.withheld?.[0]?.why).not.toContain("request_secret");
  });
});

test("a server runs with the key its agent would use for the person, never another of theirs under that name", async () => {
  await setup();
  const own = await createVaultItem(v.deps, v.bruno.id, v.f.org.id, {
    kind: "key",
    scope: "personal",
    title: "Mine",
    keyName: "CALENDAR_TOKEN",
    secret: "fake-value-of-his-own",
    access: { everyone: false, roleIds: [], userIds: [], allAgents: false, agentIds: [] },
  });
  const given = async () => {
    const run = await asked(v.bruno.id);
    const loaded = await names(run);
    const used = await v.f.db.select().from(schema.vaultUses).where(eq(schema.vaultUses.runId, run.runId));
    return [loaded, used.map((u) => u.itemId === own.id)];
  };
  // The team's, which the agent has; his own only goes to his commands.
  expect(await given()).toEqual([["calendar", "notes"], [false]]);
  await v.f.db.update(schema.vaultItems).set({ allAgents: false }).where(isNull(schema.vaultItems.ownerUserId));
  expect(await given()).toEqual([["notes"], []]);
  // Shared with that agent, his goes first there, as in the agent's own runs.
  await v.f.db
    .update(schema.vaultItems)
    .set({ agentIds: [desk] })
    .where(eq(schema.vaultItems.id, own.id));
  expect(await given()).toEqual([["calendar", "notes"], [true]]);
});

describe("a server already running", () => {
  test("stops answering at the next call once the person lost it", async () => {
    await setup();
    const lost = { behavior: "deny", code: "lost" };
    const back = (set: Partial<typeof agents.$inferInsert>) => setAgent(desk, set);
    for (const id of [desk, lodi]) await setAgent(id, { approvalsLevel: "never" });
    const run = await asked(v.bruno.id);
    // Nothing was loaded yet: a call that reaches us anyway is refused.
    expect(await calls(run, "mcp__notes__search")).toMatchObject(lost);
    expect(await names(run)).toEqual(["calendar", "notes"]);
    for (const tool of ["mcp__calendar__list_events", "mcp__notes__search"])
      expect(await calls(run, tool)).toEqual({ behavior: "allow" });
    expect(await calls(run, "mcp__notes__delete_all")).toMatchObject({ behavior: "deny", code: "hidden" });
    expect(await calls(run, "mcp__music__play")).toMatchObject(lost);

    // The role that opened the key to him goes: that server stops, the other goes on.
    await v.f.db.delete(schema.organizationMemberRoles).where(eq(schema.organizationMemberRoles.userId, v.bruno.id));
    expect(await calls(run, "mcp__calendar__list_events")).toMatchObject(lost);
    expect(await calls(run, "mcp__notes__search")).toEqual({ behavior: "allow" });

    // Another agent that has it now has other keys and other tools: never in place of the one it came from.
    await setAgent(v.dev.id, {
      brain: "claude_code",
      machineId,
      ownMcpMachineId: machineId,
      ownMcpServers: [{ name: "notes" }],
      audienceMode: "everyone",
    });
    for (const [gone, again] of [
      [{ audienceUserIds: [] }, { audienceUserIds: [v.bruno.id] }],
      [{ archivedAt: new Date() }, { archivedAt: null }],
      [{ operatorHoldAt: new Date() }, { operatorHoldAt: null }],
      [{ brain: "codex" }, { brain: "claude_code" }],
      [{ ownMcpServers: [{ name: "calendar" }] }, { ownMcpServers: [{ name: "notes" }] }],
    ] as const) {
      await back(gone as never);
      expect(await calls(run, "mcp__notes__search")).toMatchObject(lost);
      await back(again as never);
      expect(await calls(run, "mcp__notes__search")).toEqual({ behavior: "allow" });
    }

    // Words passed on join the run: it isn't all his any more.
    await insertMessage(v.f.db, {
      orgId: v.f.org.id,
      channelId: run.channelId,
      author: { type: "person", userId: v.bruno.id },
      body: "",
      meta: {
        ...passedOn(),
        steeredRunIds: [run.runId],
      },
    });
    expect(await calls(run, "mcp__notes__search")).toMatchObject(lost);
  });

  test("an approval that comes after the right is gone, or the tool hidden, runs nothing", async () => {
    await setup();
    const run = await asked(v.bruno.id);
    await fields(run);
    const { request_id } = await calls(run, "mcp__notes__search");
    await v.f.db
      .update(schema.approvals)
      .set({ status: "approved" })
      .where(eq(schema.approvals.id, String(request_id)));
    const answer = async () =>
      JSON.parse((await localToolPrompt({ db: v.f.db, pubsub: v.f.pubsub }, run, { request_id })) ?? "null");
    await setAgent(desk, { ownMcpServers: [{ name: "notes", hidden: ["search"] }] });
    expect(await answer()).toMatchObject({ behavior: "deny", code: "hidden" });
    await setAgent(desk, { audienceUserIds: [] });
    expect(await answer()).toMatchObject({ behavior: "deny", code: "lost" });
  });

  test("a key of one's own under the same name doesn't give back the team's one it runs with", async () => {
    await setup();
    for (const id of [desk, lodi]) await setAgent(id, { approvalsLevel: "never" });
    const run = await asked(v.bruno.id);
    await fields(run);
    await v.f.db.delete(schema.organizationMemberRoles).where(eq(schema.organizationMemberRoles.userId, v.bruno.id));
    await createVaultItem(v.deps, v.bruno.id, v.f.org.id, {
      kind: "key",
      scope: "personal",
      title: "Calendar",
      keyName: "CALENDAR_TOKEN",
      secret: "fake-value-of-his-own",
    });
    expect(await calls(run, "mcp__calendar__list_events")).toMatchObject({ behavior: "deny", code: "lost" });
    expect(await names(run)).toEqual(["calendar", "notes"]);
    expect(await calls(run, "mcp__calendar__list_events")).toEqual({ behavior: "allow" });
  });
});

test("the approvals of the agent it comes from hold for who doesn't decide them", async () => {
  await setup();
  await setAgent(lodi, { approvalsLevel: "never" });
  // It never asks: absolute for who decides the agent's approvals, no way around them for anyone else.
  const hers = await asked(v.ana.id);
  await fields(hers);
  expect(await calls(hers, "mcp__notes__search")).toEqual({ behavior: "allow" });
  const his = await asked(v.bruno.id);
  await fields(his);
  const card = await calls(his, "mcp__notes__search");
  expect(card).toMatchObject({ status: "pending" });
  const [row] = await v.f.db
    .select()
    .from(schema.approvals)
    .where(eq(schema.approvals.id, String(card.request_id)));
  expect(row).toMatchObject({ ownerUserId: v.ana.id, approveAlways: null, approveAlwaysOff: "level" });

  // At "only what is risky", what was approved for good on the agent runs; the same on the right hand, everyone's, doesn't.
  await setAgent(lodi, { approvalsLevel: "risky" });
  await setAgent(desk, { approvalsLevel: "risky" });
  const rule = { orgId: v.f.org.id, tool: "mcp__notes__search", action: "", createdByUserId: v.ana.id };
  await v.f.db.insert(schema.approvalRules).values({ ...rule, agentId: lodi });
  expect(await calls(his, "mcp__notes__search")).toMatchObject({ status: "pending" });
  await v.f.db.insert(schema.approvalRules).values({ ...rule, agentId: desk });
  expect(await calls(his, "mcp__notes__search")).toEqual({ behavior: "allow" });
});

test("so many start by themselves, the lighter ones; the agent that has the others is named", async () => {
  await setup();
  const names = Array.from({ length: 12 }, (_, i) => `server-${i}`);
  const mcpServers = names.map((name, i) => ({
    name,
    type: "stdio" as const,
    tools: Array.from({ length: i === 0 ? 200 : 20 }, (_, n) => `tool_${n}`),
  }));
  await v.f.db
    .update(schema.machines)
    .set({ executors: { claude: { version: "2.1.0", mcpServers } } })
    .where(eq(schema.machines.id, machineId));
  await setAgent(desk, { ownMcpServers: names.map((name) => ({ name })) });
  const got = await fields(await asked(v.ana.id));
  expect(got?.localMcp?.servers).toHaveLength(10);
  expect(got?.withheld?.map((w) => w.name)).toEqual(["server-0", "server-11"]);
  expect(got?.withheld?.[0]?.why).toContain("Desk uses it");
  // The one she asks for starts, and the others give way to its tools.
  await thinksThere(v.ana.id);
  const set = async (server: string, on: boolean) => {
    const told = await setRightHandToolServer({ db: v.f.db }, v.ana.id, v.f.org.id, server, on);
    expect(told).toEqual((await rightHandToolServers(v.f.db, v.ana.id, v.f.org.id)) as never);
    return {
      off: told.servers.filter((s) => !s.on).map((s) => s.name),
      waits: told.servers.filter((s) => s.waits === "room").map((s) => s.name),
    };
  };
  // A press moves no other switch: the ones it leaves without room, or gives it to, say so.
  expect(await set("server-1", false)).toEqual({ off: ["server-1"], waits: ["server-0"] });
  expect(await set("server-1", true)).toEqual({ off: [], waits: ["server-0", "server-11"] });
  expect(await set("server-0", false)).toEqual({ off: ["server-0"], waits: ["server-11"] });
  await v.f.db.update(schema.rightHandSeats).set({ toolServers: null });
  expect(await set("server-0", true)).toEqual({ off: [], waits: names.slice(6) });
  const after = await fields(await asked(v.ana.id));
  expect(after?.localMcp?.servers.map((s) => s.name)).toEqual(names.slice(0, 6));
});

test("each person turns their own on and off, and adds only what their own computer has", async () => {
  await setup();
  const { db } = v.f;
  const org = v.f.org.id;
  for (const p of [v.ana, v.bruno, v.dora, v.carla]) await thinksThere(p.id);
  const on = async (userId: string) =>
    (await rightHandToolServers(db, userId, org))?.servers.map((s) => [s.name, s.on, s.from]) ?? null;
  const keyless = async (userId: string) =>
    (await rightHandToolServers(db, userId, org))?.servers.flatMap((s) => (s.waits === "key" ? [s.name] : []));
  expect(await on(v.ana.id)).toEqual([
    ["calendar", true, "Desk"],
    ["notes", true, "Desk"],
    ["music", false, null],
    ["maps", false, null],
  ]);
  expect(await on(v.bruno.id)).toEqual([
    ["calendar", true, "Desk"],
    ["notes", true, "Desk"],
  ]);
  for (const p of [v.dora, v.carla]) expect(await on(p.id)).toBeNull();
  // One whose key isn't open to them says so, as its turn leaves it out.
  expect(await keyless(v.bruno.id)).toEqual([]);
  await setAgent(desk, { audienceUserIds: [v.bruno.id, v.dora.id] });
  expect(await keyless(v.dora.id)).toEqual(["calendar"]);
  await setAgent(desk, { audienceUserIds: [v.bruno.id] });
  await expect(setRightHandToolServer({ db }, v.bruno.id, org, "music", true)).rejects.toThrow();
  await expect(setRightHandToolServer({ db }, v.dora.id, org, "notes", true)).rejects.toThrow();

  const his = await asked(v.bruno.id);
  await fields(his);
  await setRightHandToolServer({ db }, v.bruno.id, org, "notes", false);
  expect(await names(await asked(v.bruno.id))).toEqual(["calendar"]);
  expect(await calls(his, "mcp__notes__search")).toMatchObject({ code: "lost" });
  await setRightHandToolServer({ db }, v.ana.id, org, "music", true);
  expect(await names(await asked(v.ana.id))).toEqual(["calendar", "music", "notes"]);
  // The computer isn't hers any more: what she added there isn't either.
  await db.update(schema.machines).set({ pairedByUserId: v.carla.id }).where(eq(schema.machines.id, machineId));
  expect(await names(await asked(v.ana.id))).toEqual(["calendar", "notes"]);
  await db
    .delete(schema.organizationMembers)
    .where(and(eq(schema.organizationMembers.orgId, org), eq(schema.organizationMembers.userId, v.bruno.id)));
  await expect(rightHandToolServers(db, v.bruno.id, org)).rejects.toThrow();
});
