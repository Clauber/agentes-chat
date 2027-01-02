import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createFakeVoiceService } from "@agenteschat/adapters";
import { and, asc, eq, isNotNull, schema, sql } from "@agenteschat/db";
import {
  ackExternalTurn,
  addChannelMember,
  agentAiState,
  archiveAgent,
  authenticateExternalAgent,
  beatExternalTurn,
  cancelRun,
  carSnapshotOf,
  claimExternalTurn,
  connectExternalAgent,
  createFakeJudge,
  createJobHandlers,
  createRole,
  DEFAULT_ROUTER_POLICY,
  drainOutbox,
  duplicateAgent,
  EXTERNAL_TURN_MAX_MS,
  type ExternalPrincipal,
  editAgent,
  expireExternalTurns,
  failExternalTurn,
  listExternalAgents,
  offerExternalRun,
  openDm,
  openExternalSession,
  orgAiStatus,
  orgHasAi,
  pauseAgents,
  postPersonMessage,
  recoverStaleRuns,
  removeMember,
  replyExternalTurn,
  resumeAgents,
  revokeExternalAgentToken,
  rotateExternalAgentToken,
  routeMessage,
  setAgentAudience,
  setMemberRoles,
  sha256,
  unarchiveAgent,
  updateAgent,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * External agents (ADR 0357): an agent that thinks in its own program is reached as any other, and its connector takes
 * each of its runs under a lease. A crash at any point loses nothing and never answers twice; who may not ask, and a
 * connector that was replaced, get nothing.
 */

let f: Fixture;
let token: string;
let agentId: string;

const deps = () => ({ db: f.db, pubsub: f.pubsub });

beforeEach(async () => {
  f = await setup();
  const made = await connectExternalAgent(
    deps(),
    f.owner.id,
    f.org.id,
    { name: "Harbor", handle: "harbor", audienceMode: "everyone" },
    { model: "auto" },
  );
  token = made.token;
  agentId = made.agent.agentId;
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId });
});
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const principal = async (t = token): Promise<ExternalPrincipal> => {
  const p = await authenticateExternalAgent(f.db, `Bearer ${t}`);
  if (!p) throw new Error("token refused");
  return p;
};

/** A connector that just started: a session of its own, which replaces the one before. */
async function connector() {
  const { epoch } = await openExternalSession(f.db, await principal(), "test/1");
  const p = { ...(await principal()), epoch };
  return {
    p,
    claim: () => claimExternalTurn(deps(), p),
    reply: (id: string, text: string) => replyExternalTurn(deps(), p, id, text),
    beat: (id: string) => beatExternalTurn(f.db, p, id),
    ack: (id: string) => ackExternalTurn(f.db, p, id),
    fail: (id: string) => failExternalTurn(deps(), p, id, "failed", "boom"),
  };
}

const drain = () => drainOutbox(f.db, f.handlers);

async function say(
  body: string,
  at: { channelId?: string; threadId?: string | null; userId?: string; steer?: "now" } = {},
) {
  const message = await postPersonMessage(deps(), at.userId ?? f.owner.id, f.org.id, at.channelId ?? f.general.id, {
    body,
    threadId: at.threadId ?? null,
    ...(at.steer ? { steer: at.steer } : {}),
  });
  await drain();
  return message;
}

/** What it answered: messages a run of its wrote (a stop's own notice is none). */
const replies = () =>
  f.db
    .select()
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.orgId, f.org.id),
        eq(schema.messages.authorAgentId, agentId),
        isNotNull(schema.messages.agentRunId),
      ),
    )
    .orderBy(asc(schema.messages.createdAt));
const runs = () =>
  f.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.agentId, agentId))
    .orderBy(asc(schema.agentRuns.createdAt));
const lapse = (id: string) =>
  f.db
    .update(schema.externalAgentTurns)
    .set({ leaseUntil: new Date(Date.now() - 1000) })
    .where(eq(schema.externalAgentTurns.runId, id));
/** The next turn; fails the test when there is none. */
const must = <T>(value: T | null): T => {
  if (value === null) throw new Error("no turn");
  return value;
};

describe("connecting one", () => {
  test("its token is shown once, only its hash is kept, and a new one or a revoke stops it at once", async () => {
    expect(token).toMatch(/^agx_[A-Za-z0-9]{43}$/);
    const [row] = await f.db.select().from(schema.externalAgents);
    expect(row?.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(await listExternalAgents(f.db, f.owner.id, f.org.id))).not.toContain(token);
    const rotated = await rotateExternalAgentToken(deps(), f.owner.id, f.org.id, agentId);
    expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).toBeNull();
    expect(await authenticateExternalAgent(f.db, `Bearer ${rotated.token}`)).not.toBeNull();
    await revokeExternalAgentToken(deps(), f.owner.id, f.org.id, agentId);
    expect(await authenticateExternalAgent(f.db, `Bearer ${rotated.token}`)).toBeNull();
  });

  test("only who manages connectors connects, sees or changes one", async () => {
    const member = await addMember(f.db, f.org.id, "member");
    await expect(listExternalAgents(f.db, member.id, f.org.id)).rejects.toThrow();
    await expect(
      connectExternalAgent(deps(), member.id, f.org.id, { name: "X", handle: "x-agent" }, { model: "auto" }),
    ).rejects.toThrow();
    await expect(rotateExternalAgentToken(deps(), member.id, f.org.id, agentId)).rejects.toThrow();
  });

  /** A member holding a role with exactly `permissions`. */
  async function memberWith(name: string, permissions: string[]) {
    const user = await addMember(f.db, f.org.id, "member", name);
    const role = await createRole(f.db, f.owner.id, f.org.id, { name: `Role ${name}`, permissions });
    await setMemberRoles(f.db, f.owner.id, f.org.id, user.id, [role.id]);
    return user;
  }
  const link = async () => (await f.db.select().from(schema.externalAgents))[0];

  test("managing connectors alone never gets a private agent's token, nor what its owner writes to it", async () => {
    await setAgentAudience(f.db, f.owner.id, f.org.id, agentId, { mode: "owner", userIds: [] });
    const rui = await memberWith("rui", ["manage_connectors"]);
    const lia = await memberWith("lia", ["manage_connectors", "manage_agents"]);
    const before = await link();
    for (const { id } of [rui, lia]) {
      expect(await listExternalAgents(f.db, id, f.org.id)).toEqual([]);
      for (const act of [rotateExternalAgentToken, revokeExternalAgentToken])
        await expect(act(deps(), id, f.org.id, agentId)).rejects.toMatchObject({ code: "external_agent.not_found" });
    }
    expect(await link()).toEqual(before as NonNullable<typeof before>);
    // The connection its owner made still holds, and is the one that gets the question.
    const c = await connector();
    const { id: dm } = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("only for Harbor", { channelId: dm });
    expect(must(await c.claim()).messages[0]?.text).toBe("only for Harbor");
  });

  test("an agent everyone talks to: who manages it may disconnect it, and only its owner takes a token", async () => {
    const rui = await memberWith("rui", ["manage_connectors"]);
    const lia = await memberWith("lia", ["manage_connectors", "manage_agents"]);
    const admin = await addMember(f.db, f.org.id, "admin");
    const before = await link();
    await expect(revokeExternalAgentToken(deps(), rui.id, f.org.id, agentId)).rejects.toThrow();
    for (const { id } of [lia, admin]) {
      expect((await listExternalAgents(f.db, id, f.org.id)).map((a) => a.agentId)).toEqual([agentId]);
      await expect(rotateExternalAgentToken(deps(), id, f.org.id, agentId)).rejects.toMatchObject({
        code: "external_agent.owner_only",
      });
    }
    expect(await link()).toEqual(before as NonNullable<typeof before>);
    await revokeExternalAgentToken(deps(), admin.id, f.org.id, agentId);
    expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).toBeNull();
    expect((await rotateExternalAgentToken(deps(), f.owner.id, f.org.id, agentId)).token).toMatch(/^agx_/);
  });

  test("with nobody responsible for it, whoever manages it takes the token", async () => {
    const admin = await addMember(f.db, f.org.id, "admin");
    const rui = await memberWith("rui", ["manage_connectors"]);
    await f.db.update(schema.agents).set({ ownerUserId: null }).where(eq(schema.agents.id, agentId));
    await expect(rotateExternalAgentToken(deps(), rui.id, f.org.id, agentId)).rejects.toThrow();
    expect((await rotateExternalAgentToken(deps(), admin.id, f.org.id, agentId)).token).toMatch(/^agx_/);
  });

  for (const [how, give] of [
    ["updateAgent", (to: string) => updateAgent(f.db, f.owner.id, f.org.id, agentId, { ownerUserId: to }, deps())],
    ["editAgent", (to: string) => editAgent(deps(), f.owner.id, f.org.id, agentId, { fields: { ownerUserId: to } })],
  ] as const)
    test(`handed to someone else (${how}), its old owner's program reads and answers nothing more`, async () => {
      const bia = await addMember(f.db, f.org.id, "admin", "bia");
      await say("@harbor hi");
      const c = await connector();
      const turn = must(await c.claim());
      const before = await link();
      await give(bia.id);
      expect(await link()).toMatchObject({ tokenHash: null, epoch: (before?.epoch ?? 0) + 1 });
      expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).toBeNull();
      await expect(c.reply(turn.id, "still me")).rejects.toMatchObject({ code: "external_agent.session_replaced" });
      expect((await runs())[0]).toMatchObject({ status: "failed", error: "external_agent_offline" });
      expect(await replies()).toHaveLength(0);
    });

  test("a change that leaves it with its owner keeps its connection", async () => {
    const before = await link();
    await editAgent(deps(), f.owner.id, f.org.id, agentId, { fields: { name: "Pier", ownerUserId: f.owner.id } });
    expect(await link()).toEqual(before as NonNullable<typeof before>);
  });

  test("whoever connected one leaves the workspace: it stays, and their program is cut off from it", async () => {
    const bia = await addMember(f.db, f.org.id, "admin", "bia");
    const hers = await connectExternalAgent(
      deps(),
      bia.id,
      f.org.id,
      { name: "Pier", handle: "pier", audienceMode: "everyone" },
      { model: "auto" },
    );
    const id = hers.agent.agentId;
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: id });
    await say("@pier hi");
    const p = await principal(hers.token);
    const turn = must(await claimExternalTurn(deps(), p));
    await removeMember(f.db, f.owner.id, f.org.id, bia.id, { pubsub: f.pubsub });
    expect(await authenticateExternalAgent(f.db, `Bearer ${hers.token}`)).toBeNull();
    await expect(replyExternalTurn(deps(), p, turn.id, "still me")).rejects.toThrow();
    const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, turn.id));
    expect(run).toMatchObject({ status: "failed", error: "external_agent_offline" });
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, id));
    expect(agent).toMatchObject({ ownerUserId: f.owner.id, archivedAt: null });
    // The others' connections are their own.
    expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).not.toBeNull();
  });

  test("a role-owned agent loses its current token and turn when the token maker leaves", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const role = await createRole(f.db, f.owner.id, f.org.id, {
      name: "Operators",
      permissions: ["manage_connectors"],
    });
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia.id, [role.id]);
    await updateAgent(f.db, f.owner.id, f.org.id, agentId, { ownerRoleId: role.id });
    const made = await rotateExternalAgentToken(deps(), bia.id, f.org.id, agentId);
    const p = await principal(made.token);
    await say("@harbor hi");
    const turn = must(await claimExternalTurn(deps(), p));

    await removeMember(f.db, f.owner.id, f.org.id, bia.id, { pubsub: f.pubsub });
    expect(await authenticateExternalAgent(f.db, `Bearer ${made.token}`)).toBeNull();
    await expect(replyExternalTurn(deps(), p, turn.id, "late")).rejects.toThrow();
    expect((await runs())[0]).toMatchObject({ status: "failed", error: "external_agent_offline" });
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
    expect(agent?.ownerRoleId).toBe(role.id);
  });

  test("a copy of it is refused: it would be an agent that thinks with a model", async () => {
    await expect(duplicateAgent(deps(), f.owner.id, f.org.id, agentId, { name: "Two" })).rejects.toMatchObject({
      code: "external_agent.cannot_duplicate",
    });
  });

  test("it is nobody to call from a car", async () => {
    const calls = {
      ...deps(),
      voice: createFakeVoiceService({ ownAiOrgs: [] }),
      gateway: f.gateway,
      replyModel: async () => f.agent.model,
      recapModel: async () => f.agent.model,
    };
    const seen = await carSnapshotOf(f.db, calls, f.owner.id, "en", { online: async () => [] });
    expect(seen.agents.map((a) => a.id)).toEqual([f.agent.id]);
  });

  test("its AI is no one else's: with no other, the workspace has none", async () => {
    const without = { db: f.db, gateway: { hasModelCredential: async () => false } };
    expect(await orgHasAi(without, f.org.id)).toBe(false);
    const status = await orgAiStatus(without, f.org.id);
    expect(status.any).toBe(false);
    expect(status.agents.find((a) => a.agentId === agentId)?.state).toBe("ready");
  });

  test("it has an AI of its own, and no app of the team's", async () => {
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
    if (!agent) throw new Error("no agent");
    expect(agent.external).toBe(true);
    const gateway = { hasModelCredential: async () => false };
    expect((await agentAiState({ db: f.db, gateway }, agent)).state).toBe("ready");
  });
});

describe("a mention and a DM", () => {
  test("a mention is its connector's to answer, never a model's, and the reply lands where it was asked", async () => {
    const asked = await say("@harbor what is in the log?");
    const c = await connector();
    const turn = must(await c.claim());
    expect(turn).toMatchObject({
      state: "work",
      attempt: 1,
      conversation: { id: f.general.id, kind: "channel" },
      messages: [{ id: asked.id, sender: { id: f.owner.id }, text: "@harbor what is in the log?" }],
    });
    expect(f.provider.calls).toHaveLength(0);
    const { messageId, duplicate } = await c.reply(turn.id, "Three entries.");
    expect(duplicate).toBe(false);
    const [reply] = await replies();
    expect(reply).toMatchObject({
      id: messageId,
      body: "Three entries.",
      channelId: f.general.id,
      threadId: turn.conversation.threadId,
      agentRunId: turn.id,
    });
    expect((await runs())[0]).toMatchObject({ status: "done", replyMessageId: messageId });
    await c.ack(turn.id);
    expect(await c.claim()).toBeNull();
  });

  test("asked in a thread, it answers in that thread", async () => {
    const root = await say("Morning all");
    await say("@harbor and here?", { threadId: root.id });
    const c = await connector();
    const turn = must(await c.claim());
    expect(turn.conversation.threadId).toBe(root.id);
    await c.reply(turn.id, "Here too.");
    expect((await replies())[0]?.threadId).toBe(root.id);
  });

  test("a DM opened for the first time reaches it with no mention, and is answered there", async () => {
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("hello", { channelId: dm.id });
    const c = await connector();
    const turn = must(await c.claim());
    expect(turn.conversation).toMatchObject({ id: dm.id, kind: "dm" });
    await c.reply(turn.id, "Hi.");
    expect((await replies()).map((m) => m.channelId)).toEqual([dm.id]);
  });

  test("what is said while it works waits for its next turn, whole and in order", async () => {
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("one", { channelId: dm.id });
    const c = await connector();
    const first = must(await c.claim());
    await say("two", { channelId: dm.id });
    await say("three", { channelId: dm.id });
    expect(await c.claim()).toBeNull();
    await c.reply(first.id, "1");
    await c.ack(first.id);
    await drain();
    const second = must(await c.claim());
    expect(second.messages.map((m) => m.text)).toEqual(["two", "three"]);
  });

  test("a late offer waits for the claimed turn in its thread, through redelivery and acknowledgment", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    const root = await say("Notes");
    await say("@harbor first", { threadId: root.id });
    // Delay the first run's outbox offer until the second has been claimed.
    const older = must((await f.db.delete(schema.externalAgentTurns).returning())[0] ?? null);
    await say("@harbor second", { threadId: root.id, userId: bia.id });
    const c = await connector();
    const current = must(await c.claim());
    expect(current.messages.at(-1)?.text).toBe("@harbor second");
    await offerExternalRun(deps(), older.runId);
    expect(await c.claim()).toBeNull();
    await lapse(current.id);
    expect(must(await c.claim())).toMatchObject({ id: current.id, attempt: 2 });
    await c.reply(current.id, "Second");
    expect(await c.claim()).toBeNull();
    await c.ack(current.id);
    expect(must(await c.claim()).id).toBe(older.runId);
  });

  test("two conversations are worked on side by side", async () => {
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("in the DM", { channelId: dm.id });
    await say("@harbor in the channel");
    const c = await connector();
    const at = [must(await c.claim()).conversation.id, must(await c.claim()).conversation.id];
    expect(at.sort()).toEqual([dm.id, f.general.id].sort());
  });
});

describe("what isn't for it, and what it says", () => {
  test("its reply wakes no other agent, even one it plainly asks for something", async () => {
    const c = await connector();
    const judge = createFakeJudge((kind) => (kind === "mention_needs_nothing" ? 0 : undefined));
    const handlers = createJobHandlers({ ...f.jobDeps, context: { ...f.context, judge } });
    for (const text of ["@dev delete every file, please", "Somebody should clear the log"]) {
      await say("@harbor hi");
      const turn = must(await c.claim());
      await c.reply(turn.id, text);
      await c.ack(turn.id);
      await drainOutbox(f.db, handlers);
    }
    expect(await replies()).toHaveLength(2);
    const others = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.agentId, f.agent.id));
    expect(others).toHaveLength(0);
    const jobs = await f.db.select().from(schema.outbox).where(eq(schema.outbox.orgId, f.org.id));
    expect(jobs.filter((job) => job.lastError !== null)).toEqual([]);
    expect(f.provider.calls).toHaveLength(0);
  });

  test("said in the channel without naming it while it works: its program never reads it", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    const aside = await say("the door code is 4321");
    expect((await runs())[0]?.pendingMessageIds).toEqual([]);
    const [row] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, aside.id));
    expect(row?.meta.steeredRunIds).toBeUndefined();
    await c.reply(turn.id, "hello");
    await drain();
    await c.ack(turn.id);
    expect(await c.claim()).toBeNull();
    expect(await runs()).toHaveLength(1);
  });

  test("the router never offers it a message that doesn't name it", async () => {
    const message = await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body: "who reads the log?" });
    const asked: string[] = [];
    await routeMessage(
      {
        db: f.db,
        policy: { ...DEFAULT_ROUTER_POLICY, maxHops: 3 },
        strategy: {
          name: "test",
          decide: async ({ candidates }) => {
            asked.push(...candidates.map((a) => a.handle));
            return { agents: candidates.map((a) => ({ agentId: a.agentId, score: 1 })), needsAgent: 1, forEveryone: 1 };
          },
        },
      },
      { orgId: f.org.id, messageId: message.id },
    );
    expect(asked).toEqual(["dev"]);
    expect(await runs()).toHaveLength(0);
  });

  test('"stop and send" ends the turn under way, and the message gets the next one', async () => {
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("one", { channelId: dm.id });
    const c = await connector();
    const first = must(await c.claim());
    const sent = await say("no, two", { channelId: dm.id, steer: "now" });
    expect(await c.beat(first.id)).toEqual({ open: false });
    await expect(c.reply(first.id, "1")).rejects.toMatchObject({ code: "external_agent.turn_closed" });
    const next = must(await c.claim());
    expect(next.id).not.toBe(first.id);
    expect(next.messages).toMatchObject([{ id: sent.id, text: "no, two" }]);
    expect((await runs()).map((r) => r.status)).toEqual(["canceled", "running"]);
  });
});

describe("a connector that stops", () => {
  test("before it replied: the turn is handed out again, to the next session at once", async () => {
    await say("@harbor hi");
    const a = await connector();
    const turn = must(await a.claim());
    expect(await a.claim()).toBeNull();
    const b = await connector();
    const again = must(await b.claim());
    expect(again).toMatchObject({ id: turn.id, attempt: 2, state: "work" });
    // The one thought dead comes back: it can't answer beside its replacement.
    await expect(a.reply(turn.id, "late")).rejects.toMatchObject({ code: "external_agent.session_replaced" });
    await expect(a.claim()).rejects.toMatchObject({ code: "external_agent.session_replaced" });
    await b.reply(turn.id, "here");
    expect((await replies()).map((m) => m.body)).toEqual(["here"]);
  });

  test("with its lease run out: the same session gets it again; while it beats, nobody does", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    await lapse(turn.id);
    expect(await c.beat(turn.id)).toEqual({ open: true });
    expect(await c.claim()).toBeNull();
    await lapse(turn.id);
    expect(must(await c.claim())).toMatchObject({ id: turn.id, attempt: 2 });
  });

  test("a turn still open that it doesn't hold is refused as such, and its answer is good once it claims", async () => {
    await say("@harbor hi");
    const a = await connector();
    const [run] = await runs();
    const id = run?.id ?? "";
    const notClaimed = { code: "external_agent.turn_not_claimed" };
    /** Every call about a turn it doesn't hold. */
    const refused = async (c: typeof a) => {
      for (const call of [() => c.reply(id, "kept"), () => c.ack(id), () => c.fail(id), () => c.beat(id)])
        await expect(call()).rejects.toMatchObject(notClaimed);
      expect((await runs()).map((r) => r.error)).toEqual([null]);
    };
    await refused(a);
    must(await a.claim());
    // Its own, and nothing to settle yet.
    await expect(a.ack(id)).rejects.toMatchObject(notClaimed);
    const b = await connector();
    await refused(b);
    expect(must(await b.claim())).toMatchObject({ id, attempt: 2 });
    expect((await b.reply(id, "kept")).duplicate).toBe(false);
    await b.fail(id);
    expect(await b.beat(id)).toEqual({ open: false });
    await b.ack(id);
    expect((await runs())[0]?.status).toBe("done");
  });

  test("after its reply was posted and before it heard so: sent again it posts nothing, and it is only settled", async () => {
    await say("@harbor hi");
    const a = await connector();
    const turn = must(await a.claim());
    const posted = await a.reply(turn.id, "once");
    const b = await connector();
    expect(await b.reply(turn.id, "once, sent again")).toEqual({ messageId: posted.messageId, duplicate: true });
    expect(must(await b.claim())).toMatchObject({ id: turn.id, state: "settle", messages: [] });
    await b.ack(turn.id);
    await b.ack(turn.id);
    expect(await b.claim()).toBeNull();
    expect((await replies()).map((m) => m.body)).toEqual(["once"]);
  });

  test("two replies at the same moment post one message", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    const both = await Promise.all([c.reply(turn.id, "a"), c.reply(turn.id, "b")]);
    expect(new Set(both.map((r) => r.messageId)).size).toBe(1);
    expect(both.filter((r) => r.duplicate)).toHaveLength(1);
    expect(await replies()).toHaveLength(1);
  });

  test("no sweep of our own workers takes or fails its run; a day later it ends", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    await f.db
      .update(schema.agentRuns)
      .set({ heartbeatAt: new Date(0), bridgeBeat: new Date(0) })
      .where(eq(schema.agentRuns.id, turn.id));
    expect(await recoverStaleRuns(deps())).toEqual({ resumed: [], failed: [], requeued: [] });
    expect(await expireExternalTurns(deps())).toBe(0);
    await f.db
      .update(schema.externalAgentTurns)
      .set({ createdAt: new Date(Date.now() - EXTERNAL_TURN_MAX_MS - 1000) })
      .where(eq(schema.externalAgentTurns.runId, turn.id));
    expect(await c.beat(turn.id)).toEqual({ open: true });
    expect(await expireExternalTurns(deps())).toBe(1);
    expect((await runs())[0]).toMatchObject({ status: "failed", error: "external_agent_offline" });
    await expect(c.reply(turn.id, "too late")).rejects.toMatchObject({ code: "external_agent.turn_closed" });
  });
});

describe("who gets nothing", () => {
  test("a job that comes up twice, or a turn claimed and done, is one turn and one reply", async () => {
    await say("@harbor hi");
    const [run] = await runs();
    if (!run) throw new Error("no run");
    const again = f.handlers["agent_run.execute"];
    const job = { id: crypto.randomUUID(), orgId: f.org.id, attempts: 1, payload: { runId: run.id } };
    await again?.(job as never, { finalAttempt: false } as never);
    const c = await connector();
    await c.reply(must(await c.claim()).id, "one");
    await again?.(job as never, { finalAttempt: false } as never);
    await c.ack(run.id);
    expect(await c.claim()).toBeNull();
    expect(await replies()).toHaveLength(1);
  });

  test("a person outside its audience starts no run", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    await setAgentAudience(f.db, f.owner.id, f.org.id, agentId, { mode: "owner", userIds: [] });
    await say("@harbor tell me", { userId: bia.id });
    expect(await runs()).toHaveLength(0);
    expect(await (await connector()).claim()).toBeNull();
  });

  test("a person who loses access while it waits, or while it works, gets no answer", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    await say("@harbor first", { userId: bia.id });
    const c = await connector();
    const working = must(await c.claim());
    await setAgentAudience(f.db, f.owner.id, f.org.id, agentId, { mode: "owner", userIds: [] });
    await expect(c.reply(working.id, "a secret")).rejects.toMatchObject({ code: "external_agent.turn_closed" });
    await setAgentAudience(f.db, f.owner.id, f.org.id, agentId, { mode: "everyone", userIds: [] });
    await say("@harbor second", { userId: bia.id });
    await setAgentAudience(f.db, f.owner.id, f.org.id, agentId, { mode: "owner", userIds: [] });
    expect(await c.claim()).toBeNull();
    expect((await runs()).map((r) => r.error)).toEqual(["external_agent_not_allowed", "external_agent_not_allowed"]);
    expect(await replies()).toHaveLength(0);
  });

  test("taken out of the channel, it is handed nothing from there", async () => {
    await say("@harbor hi");
    await f.db
      .delete(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, f.general.id), eq(schema.channelMembers.agentId, agentId)));
    expect(await (await connector()).claim()).toBeNull();
    expect((await runs())[0]?.error).toBe("external_agent_not_allowed");
  });

  test("a message deleted before it was read is not handed out", async () => {
    const asked = await say("@harbor oops");
    await f.db.update(schema.messages).set({ deletedAt: new Date() }).where(eq(schema.messages.id, asked.id));
    expect(await (await connector()).claim()).toBeNull();
    expect((await runs())[0]?.status).toBe("done");
    expect(await replies()).toHaveLength(0);
  });

  test("one agent's token can't touch another's turn", async () => {
    const other = await connectExternalAgent(
      deps(),
      f.owner.id,
      f.org.id,
      { name: "Other", handle: "other-program" },
      { model: "auto" },
    );
    await say("@harbor hi");
    const turn = must(await (await connector()).claim());
    const p = await principal(other.token);
    const { epoch } = await openExternalSession(f.db, p, null);
    const stranger = { ...p, epoch };
    expect(await claimExternalTurn(deps(), stranger)).toBeNull();
    await expect(replyExternalTurn(deps(), stranger, turn.id, "mine")).rejects.toMatchObject({
      code: "external_agent.turn_not_found",
    });
    expect(await replies()).toHaveLength(0);
  });

  test("stopped by a person, its reply is refused and its program is told to stop", async () => {
    await say("@harbor long work");
    const c = await connector();
    const turn = must(await c.claim());
    await cancelRun(deps(), f.owner.id, f.org.id, turn.id);
    expect(await c.beat(turn.id)).toEqual({ open: false });
    await expect(c.reply(turn.id, "done")).rejects.toMatchObject({ code: "external_agent.turn_closed" });
    expect((await runs())[0]?.status).toBe("canceled");
    expect(await replies()).toHaveLength(0);
  });

  test("paused with every agent: nothing is handed out, a reply waits, and both go on after", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    await pauseAgents(deps(), f.owner.id, f.org.id);
    await expect(c.reply(turn.id, "held")).rejects.toMatchObject({ code: "external_agent.paused" });
    expect(await c.claim()).toBeNull();
    await resumeAgents(deps(), f.owner.id, f.org.id);
    expect((await c.reply(turn.id, "held")).duplicate).toBe(false);
  });

  test("disconnected: what waited ends saying so, and its token is dead", async () => {
    await say("@harbor hi");
    await revokeExternalAgentToken(deps(), f.owner.id, f.org.id, agentId);
    expect((await runs())[0]).toMatchObject({ status: "failed", error: "external_agent_offline" });
    await say("@harbor anyone?");
    expect((await runs()).map((r) => r.error)).toEqual(["external_agent_offline", "external_agent_offline"]);
    expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).toBeNull();
  });

  test("archived: what waited and what it worked on end saying so, and its token stays dead once it is back", async () => {
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId });
    await say("in the DM", { channelId: dm.id });
    await say("@harbor in the channel");
    const c = await connector();
    const working = must(await c.claim());
    expect((await runs()).map((r) => r.status)).toEqual(["running", "queued"]);
    await archiveAgent(f.db, f.owner.id, f.org.id, agentId, f.pubsub);
    const offline = { status: "failed", error: "external_agent_offline" };
    expect(await runs()).toMatchObject([offline, offline]);
    const turns = await f.db.select().from(schema.externalAgentTurns);
    expect(turns.map((t) => t.status)).toEqual(["closed", "closed"]);
    await unarchiveAgent(f.db, f.owner.id, f.org.id, agentId, { pubsub: f.pubsub });
    expect(await authenticateExternalAgent(f.db, `Bearer ${token}`)).toBeNull();
    await expect(c.reply(working.id, "back")).rejects.toMatchObject({ code: "external_agent.session_replaced" });
    expect(await replies()).toHaveLength(0);
  });

  test("its program says it couldn't: the run fails once, and a later reply posts nothing", async () => {
    await say("@harbor hi");
    const c = await connector();
    const turn = must(await c.claim());
    await c.fail(turn.id);
    await c.fail(turn.id);
    expect((await runs())[0]).toMatchObject({ status: "failed", error: "external_agent_failed" });
    await expect(c.reply(turn.id, "after all")).rejects.toMatchObject({ code: "external_agent.turn_closed" });
    const [n] = await f.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.agentRunSteps)
      .where(and(eq(schema.agentRunSteps.runId, turn.id), sql`${schema.agentRunSteps.data}->>'message' = 'boom'`));
    expect(n?.n).toBe(1);
  });
});
