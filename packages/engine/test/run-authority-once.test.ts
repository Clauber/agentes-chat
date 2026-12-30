import { afterEach, describe, expect, test } from "bun:test";
import { and, countQueries, type Executor, eq, schema } from "@agenteschat/db";
import { ProviderError } from "@agenteschat/providers";
import {
  type CacheOp,
  CONFIDENTIAL_KEEP_DAYS,
  caches,
  continueTasks,
  createAgentRuns,
  deleteMessage,
  drainOutbox,
  enableCaches,
  ensureRightHand,
  hasScope,
  insertMessage,
  type Message,
  postPersonMessage,
  pruneConfidential,
  type RoutineBrief,
  removeMember,
  restoreMessage,
  runAuthorityById,
  runPerson,
  type ToolSource,
} from "../src";
import { routineBriefOfRun } from "../src/background";
import { RIGHT_HAND_COMPUTER_GRANTS, RIGHT_HAND_GRANTS } from "../src/right-hand";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * Who is behind a run is asked at every tool list and call: what can't change while the run lives (its trigger, its
 * routine's brief) is read once, and what can is read each time. Caches are on, as in the server.
 */

let f: Fixture;
afterEach(async () => {
  enableCaches(false);
  await f?.close();
});

type Author = Parameters<typeof insertMessage>[1]["author"];
const write = (author: Author, meta: Record<string, unknown> = {}) =>
  insertMessage(f.db, { orgId: f.org.id, channelId: f.general.id, author, body: "Look at the build", meta });
const byPerson = (meta?: Record<string, unknown>, userId = f.owner.id) => write({ type: "person", userId }, meta);
const byAgent = (meta?: Record<string, unknown>) =>
  write({ type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null }, meta);
/** A run at work on `message`; one at a time, so another message starts its own. */
async function runOn(message: Message, background = false) {
  await f.db.update(schema.agentRuns).set({ status: "done", finishedAt: new Date() });
  const [run] = await f.db.transaction((tx) =>
    createAgentRuns(tx, message, [f.agent.id], "mention", background ? { background } : {}),
  );
  if (!run) throw new Error("no run");
  return run;
}
const brief = (over: Partial<RoutineBrief> = {}): RoutineBrief => ({
  routineId: crypto.randomUUID(),
  routineRunId: crypto.randomUUID(),
  name: "Morning check",
  creatorUserId: f.owner.id,
  deliverTo: { channelId: f.general.id, threadId: null },
  access: "act",
  report: "when_new",
  trigger: "schedule",
  dueAt: "2026-01-05T09:00:00.000Z",
  ...over,
});
const behind = (runId: string, db: Executor = f.db) => runAuthorityById(db, f.org.id, runId);
/** Who is behind the run, and the statements it took once it had been asked before. */
async function again(runId: string) {
  await behind(runId);
  const { result, queries } = await countQueries(() => behind(runId));
  return { result, queries };
}
const NOBODY = { kind: "unattended", personId: null, reason: "agent" } as const;

describe("asked again", () => {
  test("a person's run and a routine's cost no statement, one a person may write into costs that alone", async () => {
    f = await setup();
    enableCaches();
    const asked = await runOn(await byPerson());
    expect(await again(asked.id)).toEqual({ result: { kind: "person", personId: f.owner.id }, queries: 0 });

    const b = brief();
    const fired = await runOn(await byPerson({ routineBrief: b, background: true }), true);
    expect(await again(fired.id)).toEqual({ result: { kind: "routine", personId: null, brief: b }, queries: 0 });
    expect((await countQueries(() => routineBriefOfRun(f.db, fired))).queries).toBe(0);

    const report = { kind: "routine_handoff", text: "Down", from: "Morning check", refs: { runId: fired.id } };
    const woken = await runOn(await byAgent({ notice: report }));
    expect(await again(woken.id)).toEqual({
      result: { kind: "unattended", personId: null, reason: "routine_report", brief: b },
      queries: 1,
    });
  });

  test("of a message that carries no brief nothing is kept", async () => {
    f = await setup();
    enableCaches();
    const plain = await byPerson();
    expect(await routineBriefOfRun(f.db, { orgId: f.org.id, triggerMessageId: plain.id })).toBeNull();
    expect(caches.routineBriefs.get(`${f.org.id}:${plain.id}`)).toBeUndefined();
  });

  test("whether an agent holds a permission costs its grants alone", async () => {
    f = await setup();
    enableCaches();
    await hasScope(f.db, f.org.id, f.agent.id, null, "issues:read");
    expect((await countQueries(() => hasScope(f.db, f.org.id, f.agent.id, null, "issues:read"))).queries).toBe(1);
  });
});

describe("changed in the middle of the run, it holds at the next check", () => {
  test("a person writes into a run a routine's report woke: they are behind it; into a webhook's, never", async () => {
    f = await setup();
    enableCaches();
    const steeredBy = { messages: [], steeredBy: f.owner.id };
    for (const webhook of [false, true]) {
      const fired = await runOn(
        await byPerson({ routineBrief: brief(webhook ? { webhook } : {}), background: true }),
        true,
      );
      const report = { kind: "routine_handoff", text: "Down", from: "Morning check", refs: { runId: fired.id } };
      const woken = await runOn(await byAgent({ notice: report }));
      expect(await behind(woken.id)).toMatchObject({ kind: "unattended", reason: "routine_report" });
      await f.db.update(schema.agentRuns).set({ transcript: steeredBy }).where(eq(schema.agentRuns.id, woken.id));
      expect(await behind(woken.id)).toMatchObject(
        webhook ? { kind: "unattended", personId: null } : { kind: "person", personId: f.owner.id },
      );
    }
  });

  test("the person leaves the workspace: the run reaches nothing of theirs, and their email reads as a stranger's", async () => {
    f = await setup();
    enableCaches();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const asked = await runOn(await byPerson({}, bia.id));
    const mail = { itemId: crypto.randomUUID(), memberId: bia.id };
    const [email] = await f.db
      .insert(schema.messages)
      .values({
        orgId: f.org.id,
        channelId: f.general.id,
        authorType: "app",
        body: "Hello",
        meta: { app: { id: crypto.randomUUID() }, mail },
      })
      .returning();
    const emailed = await runOn(email as Message);
    expect(await runPerson(f.db, f.org.id, asked.id)).toBe(bia.id);
    expect(await behind(emailed.id)).toMatchObject({ reason: "app", memberId: bia.id });

    await removeMember(f.db, f.owner.id, f.org.id, bia.id);
    expect(await runPerson(f.db, f.org.id, asked.id)).toBeNull();
    const now = await behind(emailed.id);
    expect(now).toMatchObject({ reason: "app", senderLeft: true });
    expect(now).not.toHaveProperty("memberId");
  });

  test("a permission taken from an agent, or from the right hand, is gone; the right hand's own stay", async () => {
    f = await setup();
    enableCaches();
    const { agentScopes } = schema;
    const [computer] = RIGHT_HAND_COMPUTER_GRANTS;
    const [own] = RIGHT_HAND_GRANTS;
    if (!computer || !own) throw new Error("no grants");
    const rightHand = (await f.db.transaction((tx) => ensureRightHand(tx, f.org.id))) as string;
    await f.db
      .insert(agentScopes)
      .values({ orgId: f.org.id, agentId: f.agent.id, connectionId: null, scope: computer })
      .onConflictDoNothing();
    const holds = (agentId: string, scope: string) => hasScope(f.db, f.org.id, agentId, null, scope);
    for (const agentId of [f.agent.id, rightHand]) {
      expect(await holds(agentId, computer)).toBe(true);
      await f.db.delete(agentScopes).where(and(eq(agentScopes.agentId, agentId), eq(agentScopes.scope, computer)));
      expect(await holds(agentId, computer)).toBe(false);
    }
    expect(await holds(rightHand, own)).toBe(true);
  });
});

describe("what is kept is forgotten here and in every process", () => {
  /** The invalidations other processes are told of `cache`. */
  const told = (cache: "runTriggers" | "routineBriefs") => {
    const keys: string[] = [];
    caches[cache].onInvalidate = (_op: CacheOp, key: string) => void keys.push(key);
    return keys;
  };
  afterEach(() => {
    caches.runTriggers.onInvalidate = undefined;
    caches.routineBriefs.onInvalidate = undefined;
  });

  test("a confidential thread's words are removed, a brief's with them", async () => {
    f = await setup();
    enableCaches();
    const keys = told("routineBriefs");
    const message = await byPerson({ routineBrief: brief({ webhook: true }), background: true });
    const run = await runOn(message, true);
    expect(await behind(run.id)).toMatchObject({ brief: { webhook: true } });
    await f.db.insert(schema.confidentialThreads).values({
      orgId: f.org.id,
      channelId: f.general.id,
      rootMessageId: message.id,
      markedAt: new Date(Date.now() - (CONFIDENTIAL_KEEP_DAYS + 1) * 86_400_000),
    });
    await pruneConfidential({ db: f.db });
    expect(await behind(run.id)).toEqual({ kind: "routine", personId: null, brief: null });
    expect(keys).toEqual([`${f.org.id}:${message.id}`]);
  });

  test("a stopped run started over is gone, one that goes on leaves its message to the new run", async () => {
    const lookup: ToolSource = {
      name: "lookup",
      tools: async () => [
        {
          name: "lookup",
          description: "Look something up",
          scope: "",
          inputSchema: { type: "object", properties: {} },
          execute: async () => ({ content: "found it" }),
        },
      ],
    };
    let works = false;
    f = await setup({
      toolSources: [lookup],
      reply: () => {
        if (!works) return new ProviderError("Your credit balance is too low", false, 402, undefined, "no credit");
        works = false;
        return { chunks: [], toolUses: [{ name: "lookup", input: {} }] };
      },
    });
    enableCaches();
    const keys = told("runTriggers");
    const deps = { db: f.db, pubsub: f.pubsub, gateway: f.gateway };
    const ask = async (body: string) => {
      const m = await postPersonMessage(deps, f.owner.id, f.org.id, f.general.id, { body });
      await drainOutbox(f.db, f.handlers);
      const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, m.id));
      if (run?.status !== "failed") throw new Error("the run did not stop");
      return { id: run.id, messageId: m.id };
    };
    const person = { kind: "person", personId: f.owner.id } as const;

    const idle = await ask("@dev write the notes");
    expect(await behind(idle.id)).toEqual(person);
    expect(await continueTasks(deps, f.owner.id, f.org.id, [idle.id])).toEqual({ continued: 1 });
    expect(await behind(idle.id)).toEqual(NOBODY);
    expect(keys).toEqual([`${f.org.id}:${idle.id}`]);
    await drainOutbox(f.db, f.handlers);

    works = true;
    const worked = await ask("@dev order the chairs");
    expect(await behind(worked.id)).toEqual(person);
    expect(await continueTasks(deps, f.owner.id, f.org.id, [worked.id])).toEqual({ continued: 1 });
    expect(keys.at(-1)).toBe(`${f.org.id}:${worked.id}`);
    expect(await behind(worked.id)).toEqual(person);
    const kept = caches.runTriggers.get(`${f.org.id}:${worked.id}`);
    expect(kept?.triggerMessageId).not.toBe(worked.messageId);
  });

  test("a run that ended as its message was deleted is gone once an Undo asks again", async () => {
    f = await setup();
    enableCaches();
    const keys = told("runTriggers");
    const deps = { db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps };
    const m = await postPersonMessage(deps, f.owner.id, f.org.id, f.general.id, { body: "@dev publish the note" });
    await deleteMessage(deps, f.owner.id, f.org.id, m.id);
    await drainOutbox(f.db, f.handlers);
    const [quiet] = await f.db.select().from(schema.agentRuns);
    expect(await behind(quiet?.id as string)).toMatchObject({ kind: "person" });
    await restoreMessage(deps, f.owner.id, f.org.id, m.id);
    expect(await behind(quiet?.id as string)).toEqual(NOBODY);
    expect(keys).toEqual([`${f.org.id}:${quiet?.id}`]);
  });
});
