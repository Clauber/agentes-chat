import { expect, test } from "bun:test";
import { join } from "node:path";
import { schema } from "@agenteschat/db";
import { issuedBy } from "@agenteschat/db/testing";
import {
  agentStatuses,
  countWaitingThreads,
  createAgent,
  createChannel,
  listChannels,
  listDms,
  listMessages,
  listRecents,
  listThreads,
  listWorkingRuns,
  openAgentDm,
  openPersonAgentDm,
  orgOverview,
  postPersonMessage,
  taskManager,
} from "../src";
import { insertRuns, setup } from "./fixtures";

/**
 * Every connection keeps the plan of each text a marked read (`planOnce`) has, some of them megabytes. A read whose text
 * changes with how much there is to read (a list of ids as `in ($1, $2, …)`) would fill the connections.
 */
test("a read planned once a connection has the same text in a small workspace and in a larger one", async () => {
  const f = await setup();
  const { db } = f;
  const [me, org] = [f.owner.id, f.org.id];
  const post = (channelId: string, body: string, threadId?: string) =>
    postPersonMessage(f, me, org, channelId, { body, threadId });
  const pages = async () => {
    await listMessages(db, me, org, f.general.id);
    await listThreads(db, me, { orgId: org });
    await listThreads(db, me, { orgId: org, channelId: f.general.id });
    await countWaitingThreads(db, me, org);
    await listChannels(db, me, org);
    await listDms(db, me, org);
    await listRecents(db, me, org);
    await listWorkingRuns(db, me, org);
    await agentStatuses(db, me, org);
    await orgOverview(db, me, org);
    await taskManager(db, me, org, { doneToday: true });
  };
  const marked = async () => new Set((await issuedBy(pages)).filter((text) => text.includes("/* plan once */")));

  const dm = await openPersonAgentDm(db, org, me, f.agent.id);
  await post(dm.id, "Hello");
  await insertRuns(f, 1);
  const newAgent = (name: string) =>
    createAgent(
      db,
      me,
      org,
      { name, handle: name, role: "Helps", instructions: "Help.", credentialId: f.credential.id },
      { model: "claude-sonnet-5-6" },
    );
  // Work one agent asked of another, in their own conversation.
  const ada = await newAgent("ada");
  const between = { orgId: org, channelId: (await openAgentDm(db, org, f.agent.id, ada.id)).id };
  const handOver = async () => {
    const asked = { ...between, authorType: "agent" as const, authorAgentId: ada.id, body: "Have a look?" };
    const [ask] = await db.insert(schema.messages).values(asked).returning();
    if (!ask) throw new Error("no message");
    const run = { ...between, agentId: f.agent.id, trigger: "mention" as const, hop: 1 };
    await db.insert(schema.agentRuns).values({ ...run, threadRootId: ask.id, triggerMessageId: ask.id });
  };
  await handOver();
  const small = await marked();

  for (const n of [1, 2, 3]) {
    const agent = await newAgent(`agent-${n}`);
    await post((await openPersonAgentDm(db, org, me, agent.id)).id, "Hello");
    const channel = await createChannel(db, me, org, { name: `room-${n}` });
    const root = await post(channel.id, "A question");
    await post(channel.id, "And more", root.id);
  }
  await insertRuns(f, 4);
  await handOver();
  await handOver();
  const large = await marked();
  await f.close();

  expect([...large].filter((text) => !small.has(text))).toEqual([]);
  // Each place that marks one is read above, so a new one belongs there too.
  const places = await Array.fromAsync(
    new Bun.Glob("**/*.ts").scan(join(import.meta.dir, "../src")),
    async (file) => (await Bun.file(join(import.meta.dir, "../src", file)).text()).split("planOnce(").length - 1,
  );
  expect(small.size).toBe(places.reduce((a, b) => a + b, 0));
});
