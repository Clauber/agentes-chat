import { afterAll, beforeAll, expect, test } from "bun:test";
import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, schema, sql } from "@agenteschat/db";
import {
  type CallRecapCard,
  createChannel,
  createIssue,
  deleteIssue,
  getIssue,
  insertMessage,
  makeRecapTasks,
  openDm,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
beforeAll(async () => {
  f = await setup();
});
afterAll(() => f.close());

const person = (userId: string) => ({ type: "person" as const, userId });
const p = (id: string) => ({ type: "person" as const, id });

type Step = CallRecapCard["actionItems"][number];
const step = (id: string, patch: Partial<Step> = {}): Step => ({
  id,
  text: `Step ${id}`,
  owner: null,
  due: null,
  taskNumber: null,
  ...patch,
});

/** An ended call in `channelId`, with these steps on its recap; `make` is one press on it. */
async function recapped(channelId: string, steps: Step[]) {
  const at = new Date();
  const [call] = await f.db
    .insert(schema.calls)
    .values({ orgId: f.org.id, channelId, state: "ended", startedAt: at, endedAt: at, hadAgent: true })
    .returning();
  if (!call) throw new Error("no call");
  const card: CallRecapCard = {
    v: 1,
    callId: call.id,
    title: "Planning",
    startedAt: at.toISOString(),
    endedAt: at.toISOString(),
    durationMs: 0,
    participants: [],
    actionItems: steps,
    decisions: [],
    sections: [],
    words: 100,
    state: "posted",
  };
  const message = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
    body: "Recap",
    meta: { callRecap: card },
    origin: "system",
  });
  await f.db.update(schema.calls).set({ recapMessageId: message.id }).where(eq(schema.calls.id, call.id));
  return {
    messageId: message.id,
    make: (
      items?: Parameters<typeof makeRecapTasks>[4],
      by = f.owner.id,
      over: { db?: Database; pubsub?: PubSub } = {},
    ) => makeRecapTasks({ db: f.db, pubsub: f.pubsub, ...over }, by, f.org.id, call.id, items),
    tasks: () =>
      f.db
        .select()
        .from(schema.issues)
        .where(sql`${schema.issues.source}->>'messageId' = ${message.id}`)
        .orderBy(schema.issues.number),
  };
}

const channel = (name: string) =>
  createChannel(f.db, f.owner.id, f.org.id, { name, visibility: "public" }, { pubsub: f.pubsub });
const numbers = (card: CallRecapCard) => card.actionItems.map((i) => i.taskNumber !== null);

test("two of three are made as they were edited, and the rest later", async () => {
  const room = await channel("two-of-three");
  const events = f.listen(room.id);
  const recap = await recapped(room.id, [
    step("a1", { due: "2027-03-01", owner: { kind: "person", id: f.owner.id } }),
    step("a2"),
    step("a3"),
  ]);
  const first = await recap.make([
    { id: "a1" },
    { id: "a3", title: "Order the chairs", description: "Twelve", assignees: [p(f.owner.id)], dueDate: "2027-02-01" },
  ]);
  expect(first.state).toBe("posted");
  expect(numbers(first)).toEqual([true, false, true]);
  expect(first.failed).toEqual([]);
  const tasks = await recap.tasks();
  expect(first.made).toEqual(
    ["a1", "a3"].map((id, n) => ({ id, issueId: tasks[n]?.id, number: tasks[n]?.number })) as never,
  );
  expect(tasks.map((t) => [t.title, t.description, t.dueDate])).toEqual([
    ["Step a1", "", "2027-03-01"],
    ["Order the chairs", "Twelve", "2027-02-01"],
  ]);
  const chairs = await getIssue(f.db, person(f.owner.id), f.org.id, { id: tasks[1]?.id as string });
  expect(chairs.assignees).toEqual([p(f.owner.id)]);
  // Pressed again, a step that has its task is left alone.
  expect(await recap.make([{ id: "a1" }])).toMatchObject({ made: [], failed: [] });
  // What an installed app sends: every step left.
  const rest = await recap.make();
  expect(rest.state).toBe("tasks_made");
  expect(rest.made.map((m) => m.id)).toEqual(["a2"]);
  expect(await recap.tasks()).toHaveLength(3);
  const told = events.filter((e) => e.type === "call_recap.updated") as unknown as { recap: CallRecapCard }[];
  expect(told.map((e) => e.recap.state)).toEqual(["posted", "tasks_made"]);
});

test("two people at once on one step make it once", async () => {
  const room = await channel("two-at-once");
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: room.id, userId: bia.id });
  const recap = await recapped(room.id, [step("a1"), step("a2"), step("a3")]);
  const [mine, theirs] = await Promise.all([
    recap.make([{ id: "a1" }, { id: "a2" }]),
    recap.make([{ id: "a2" }, { id: "a3" }], bia.id),
  ]);
  expect([...mine.made, ...theirs.made].map((m) => m.id).sort()).toEqual(["a1", "a2", "a3"]);
  expect([...mine.failed, ...theirs.failed]).toEqual([]);
  expect((await recap.tasks()).map((t) => t.title).sort()).toEqual(["Step a1", "Step a2", "Step a3"]);
  // Neither press wrote over the other's.
  expect(await recap.make()).toMatchObject({ state: "tasks_made", made: [] });
});

test("a step that can't be made says why, leaves the others made, and is free to make again", async () => {
  const recap = await recapped((await channel("one-fails")).id, [step("a1"), step("a2"), step("a3")]);
  const first = await recap.make([
    { id: "a1" },
    { id: "a2", projectId: crypto.randomUUID() },
    { id: "a3" },
    { id: "a9" },
  ]);
  expect(first.made.map((m) => m.id)).toEqual(["a1", "a3"]);
  expect(first.failed.map((x) => x.id)).toEqual(["a2", "a9"]);
  expect(first.failed.every((x) => x.code.length > 0 && x.code !== "internal_error")).toBe(true);
  expect(first.state).toBe("posted");
  expect((await recap.make([{ id: "a2" }])).state).toBe("tasks_made");
  expect(await recap.tasks()).toHaveLength(3);
});

test("a press that stopped halfway is taken over after a minute, and finds the task it had made", async () => {
  const room = await channel("stopped-halfway");
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const recap = await recapped(room.id, [
    step("a1", { making: ago(5_000) }),
    step("a2", { making: ago(120_000) }),
    step("a3", { making: ago(120_000) }),
  ]);
  const there = await createIssue({ db: f.db }, person(f.owner.id), f.org.id, {
    title: "Step a2",
    source: { type: "message", channelId: room.id, messageId: recap.messageId, itemId: "a2" },
  });
  // It holds what that press wrote, so this one never says it made it.
  const taken = await recap.make([{ id: "a2", title: "Something else", assignees: [p(f.owner.id)] }]);
  expect(taken).toMatchObject({ made: [], failed: [] });
  expect(taken.actionItems[1]?.taskNumber).toBe(there.number);
  const after = await recap.make();
  expect(after.made.map((m) => m.id)).toEqual(["a3"]);
  expect(numbers(after)).toEqual([false, true, true]);
  expect(await recap.tasks()).toHaveLength(2);
});

test("a press slower than its claim lasts, refused at last, leaves the card to the one that took over", async () => {
  const recap = await recapped((await channel("late-refusal")).id, [step("a1")]);
  let transactions = 0;
  let second: Awaited<ReturnType<typeof recap.make>> | undefined;
  const slow = new Proxy(f.db, {
    get(db, key) {
      const value = Reflect.get(db, key);
      if (key !== "transaction") return typeof value === "function" ? value.bind(db) : value;
      return async (run: Parameters<Database["transaction"]>[0]) => {
        // Its claim was the first; the second writes on the card what came of it.
        if (++transactions === 2) {
          await f.db
            .update(schema.messages)
            .set({
              meta: sql`jsonb_set(${schema.messages.meta}, '{callRecap,actionItems,0,making}', '"2020-01-01T00:00:00.000Z"')`,
            })
            .where(eq(schema.messages.id, recap.messageId));
          second = await recap.make([{ id: "a1" }]);
        }
        return db.transaction(run);
      };
    },
  });
  const first = await recap.make([{ id: "a1", projectId: crypto.randomUUID() }], f.owner.id, { db: slow });
  expect(second?.made).toHaveLength(1);
  expect(first).toMatchObject({ state: "tasks_made", made: [], failed: [] });
  expect(first.actionItems[0]?.taskNumber).toBe(second?.made[0]?.number as number);
  expect((await recap.make()).made).toEqual([]);
  expect(await recap.tasks()).toHaveLength(1);
});

test("a press slower than its claim lasts makes no task when another has the step by then", async () => {
  const recap = await recapped((await channel("late-insert")).id, [step("a1")]);
  let transactions = 0;
  let second: Awaited<ReturnType<typeof recap.make>> | undefined;
  const slow = new Proxy(f.db, {
    get(db, key) {
      const value = Reflect.get(db, key);
      if (key !== "transaction") return typeof value === "function" ? value.bind(db) : value;
      return async (run: Parameters<Database["transaction"]>[0]) => {
        // Its claim was the first, its task the second: in between, its minute is over and somebody else presses.
        if (++transactions === 2) {
          await f.db
            .update(schema.messages)
            .set({
              meta: sql`jsonb_set(${schema.messages.meta}, '{callRecap,actionItems,0,making}', '"2020-01-01T00:00:00.000Z"')`,
            })
            .where(eq(schema.messages.id, recap.messageId));
          second = await recap.make([{ id: "a1", title: "The second one's" }]);
        }
        return db.transaction(run);
      };
    },
  });
  const first = await recap.make([{ id: "a1", title: "The first one's" }], f.owner.id, { db: slow });
  expect(second?.made).toHaveLength(1);
  expect(first).toMatchObject({ state: "tasks_made", made: [], failed: [] });
  expect((await recap.tasks()).map((t) => t.title)).toEqual(["The second one's"]);
});

test("a press with no choices keeps a long step's words, who took it on, and drops a day that doesn't exist", async () => {
  const text = "Count the boxes on every shelf ".repeat(20).trim();
  const recap = await recapped((await channel("as-the-card-has-it")).id, [
    step("a1", { text, ownerName: "Rui Dias", due: "2027-02-30" }),
  ]);
  expect((await recap.make()).failed).toEqual([]);
  const [task] = await recap.tasks();
  expect(task?.title.length).toBeLessThanOrEqual(300);
  expect(task?.title).toMatch(/ (Count|the|boxes|on|every|shelf)…$/);
  // In the language of who pressed.
  expect(task?.description).toBe(`${text}\n\nFicou com isso na reunião: Rui Dias`);
  expect(task?.dueDate).toBeNull();
});

test("a private channel with more people than a list holds: someone outside is refused, never somebody of it left out", async () => {
  const room = await createChannel(
    f.db,
    f.owner.id,
    f.org.id,
    { name: "crowd", visibility: "private" },
    { pubsub: f.pubsub },
  );
  const eva = await addMember(f.db, f.org.id, "member", "Eva Crowd");
  const crowd = Array.from({ length: 200 }, (_, i) => `crowd-${i}`);
  await f.db.insert(schema.users).values(crowd.map((id) => ({ id, name: id, email: `${id}@example.com` })));
  await f.db
    .insert(schema.organizationMembers)
    .values(crowd.map((userId) => ({ orgId: f.org.id, userId, role: "member" as const })));
  await f.db
    .insert(schema.channelMembers)
    .values(crowd.map((userId) => ({ orgId: f.org.id, channelId: room.id, userId })));
  const recap = await recapped(room.id, [step("a1")]);
  const asked = [{ id: "a1", assignees: [p(eva.id)] }];
  expect((await recap.make(asked)).failed).toEqual([{ id: "a1", code: "call.task_people" }]);
  expect((await recap.make([{ id: "a1", assignees: [p("crowd-7")] }])).made).toHaveLength(1);
});

test("a task made whose news couldn't go out counts as made, never made twice", async () => {
  const recap = await recapped((await channel("news-lost")).id, [step("a1")]);
  const deaf = {
    ...f.pubsub,
    publish: async (topic: string, payload: unknown) => {
      if (JSON.stringify(payload).includes("issue.created")) throw new Error("down");
      return f.pubsub.publish(topic, payload as never);
    },
  } as PubSub;
  const after = await recap.make([{ id: "a1" }], f.owner.id, { pubsub: deaf });
  expect(after).toMatchObject({ state: "tasks_made", failed: [] });
  expect(after.made).toHaveLength(1);
  expect(await recap.tasks()).toHaveLength(1);
});

test("someone outside a direct conversation can be chosen: the task is for its people and them", async () => {
  const [nilo, dani, eva] = await Promise.all(
    ["Nilo", "Dani", "Eva"].map((name) => addMember(f.db, f.org.id, "member", name)),
  );
  if (!nilo || !dani || !eva) throw new Error("no members");
  const dm = await openDm(f.db, nilo.id, f.org.id, { userId: dani.id }, { pubsub: f.pubsub });
  const recap = await recapped(dm.id, [step("a1"), step("a2", { owner: { kind: "person", id: eva.id } }), step("a3")]);
  const chosen = await recap.make([{ id: "a1", assignees: [p(eva.id)] }], nilo.id);
  expect(chosen.failed).toEqual([]);
  const id = chosen.made[0]?.issueId as string;
  for (const who of [nilo, dani, eva]) {
    expect((await getIssue(f.db, person(who.id), f.org.id, { id })).assignees).toEqual([p(eva.id)]);
  }
  const other = await addMember(f.db, f.org.id, "member", "Fabio");
  await expect(getIssue(f.db, person(other.id), f.org.id, { id })).rejects.toThrow();
  // Someone who is no member at all is that step's own failure, never a task with nobody on it.
  const stranger = await recap.make([{ id: "a3", assignees: [p("nobody")] }], nilo.id);
  expect(stranger).toMatchObject({ made: [], failed: [{ id: "a3", code: "issue.person_unknown" }] });
  const gone = await recap.make([{ id: "a3", assignees: [{ type: "agent", id: crypto.randomUUID() }] }], nilo.id);
  expect(gone).toMatchObject({ made: [], failed: [{ id: "a3", code: "issue.agent_unknown" }] });
  // Nobody chose: an installed app's press leaves the owner who can't read the conversation off the task.
  const rest = await recap.make(undefined, nilo.id);
  expect(rest.made.map((m) => m.id)).toEqual(["a2", "a3"]);
  const left = await getIssue(f.db, person(nilo.id), f.org.id, { id: rest.made[0]?.issueId as string });
  expect(left.assignees).toEqual([]);
  expect(left.channelId).toBe(dm.id);
});

test("a deleted task gives its step back, to be made again", async () => {
  const room = await channel("given-back");
  const recap = await recapped(room.id, [step("a1"), step("a2")]);
  const { made } = await recap.make();
  const events = f.listen(room.id);
  await deleteIssue(
    { db: f.db, pubsub: f.pubsub, hub: null, mail: undefined } as never,
    f.owner.id,
    f.org.id,
    made[0]?.issueId as string,
  );
  const told = events.filter((e) => e.type === "call_recap.updated") as unknown as { recap: CallRecapCard }[];
  expect(told.map((e) => [e.recap.state, numbers(e.recap)])).toEqual([["posted", [false, true]]]);
  const again = await recap.make([{ id: "a1" }]);
  expect(again.state).toBe("tasks_made");
  expect(again.made[0]?.number).toBeGreaterThan(made[1]?.number as number);
  const kept = await f.db
    .select()
    .from(schema.issues)
    .where(and(eq(schema.issues.orgId, f.org.id), eq(schema.issues.id, made[0]?.issueId as string)));
  expect(kept).toEqual([]);
});
