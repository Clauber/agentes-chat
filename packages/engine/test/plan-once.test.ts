import { expect, test } from "bun:test";
import { join } from "node:path";
import { eq, schema } from "@agenteschat/db";
import { issuedBy } from "@agenteschat/db/testing";
import {
  type ArtifactContent,
  agentStatuses,
  countWaitingThreads,
  createAgent,
  createChannel,
  createConversationArtifact,
  insertMessage,
  listChannels,
  listDms,
  listMessages,
  listNotifications,
  listRecents,
  listThreads,
  listWorkingRuns,
  messageCards,
  openAgentDm,
  openPersonAgentDm,
  orgOverview,
  postPersonMessage,
  taskManager,
  withMessageDetails,
  withPersonFacts,
} from "../src";
import { readableChannelIds } from "../src/channels";
import { machineActivity } from "../src/machine-wake";
import { missionCounts } from "../src/missions";
import { hasOpenRequest } from "../src/open-requests";
import { countUnreadThreads } from "../src/threads";
import { addMember, insertRuns, setup } from "./fixtures";

/**
 * Every connection keeps the plan of each text a marked read (`planOnce`) has, some of them megabytes. A read whose text
 * changes with how much there is to read (a list of ids as `in ($1, $2, …)`) would fill the connections.
 */
test("a read planned once a connection has the same text in a small workspace and in a larger one", async () => {
  const f = await setup();
  const { db } = f;
  const [me, org] = [f.owner.id, f.org.id];
  const soon = new Date(Date.now() + 3_600_000);
  const post = (channelId: string, body: string, threadId?: string) =>
    postPersonMessage(f, me, org, channelId, { body, threadId });
  const member = await addMember(db, org, "member");
  const bare = await createChannel(db, me, org, { name: "bare" });
  await post(bare.id, "Hello");
  const busy = await createChannel(db, me, org, { name: "busy" });
  await db
    .insert(schema.channelMembers)
    .values([f.general, busy].map((c) => ({ orgId: org, channelId: c.id, userId: member.id })));
  /** A conversation as the apps open it: its page with replies and cards, and the thread of its first message. */
  const conversation = async (userId: string, channelId: string) => {
    const page = await listMessages(db, userId, org, channelId, { includeReplies: true });
    const cards = await messageCards(f.artifactDeps, userId, org, page);
    await withPersonFacts(db, userId, org, cards.artifacts);
    await listMessages(db, userId, org, channelId, { threadId: page[0]?.id });
    return [page.length, cards.artifacts.length, cards.approvals.length];
  };
  const pages = async () => {
    for (const reader of [me, member.id]) await conversation(reader, f.general.id);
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
    await listNotifications(f, me, org);
    await countUnreadThreads(db, me, org);
    await missionCounts(db, me, org);
    const channels = await db.select({ id: schema.channels.id }).from(schema.channels);
    await readableChannelIds(
      db,
      org,
      me,
      channels.map((c) => c.id),
    );
    await machineActivity(db, { id: crypto.randomUUID(), orgId: org });
    const [run] = await db.select().from(schema.agentRuns).limit(1);
    if (!run) throw new Error("no run");
    await hasOpenRequest(db, run);
  };
  /** How many ids each list of a marked read went in with, over the whole test. */
  const sizes = new Map<string, Set<number>>();
  const isMarked = (text: string) => text.includes("/* plan once */");
  const markedBy = async (read: () => Promise<unknown>) => {
    const issued = await issuedBy(read, (text, params) => {
      if (!isMarked(text)) return;
      for (const [list, n] of text.matchAll(/\S+ = any\(\$(\d+)::\w+\[\]\)/g)) {
        const ids = String(params[Number(n) - 1]).slice(1, -1);
        const key = `${list}\n${text}`;
        sizes.set(key, (sizes.get(key) ?? new Set()).add(ids === "" ? 0 : ids.split(",").length));
      }
    });
    return new Set(issued.filter(isMarked));
  };
  const marked = () => markedBy(pages);

  const newAgent = (name: string) =>
    createAgent(
      db,
      me,
      org,
      { name, handle: name, role: "Helps", instructions: "Help.", credentialId: f.credential.id },
      { model: "claude-sonnet-5-6" },
    );

  /**
   * A question, its reply, and an agent's message with all a message can carry: each list the page's reads take grows
   * by one with it. `n`: a number of its own.
   */
  const exchange = async (channelId: string, n: number) => {
    const { id: root } = await post(channelId, "A question");
    await post(channelId, "And more", root);
    const helper = await newAgent(`helper-${n}`);
    const room = await createChannel(db, me, org, { name: `files-${n}` });
    const by = { orgId: org, channelId, agentId: f.agent.id };
    const cards = [
      { kind: "poll", question: "Which day?", options: ["Mon", "Fri"], multiple: false },
      { kind: "choices", questions: [{ question: "Now?", options: [{ label: "Yes" }, { label: "No" }] }] },
      {
        kind: "block",
        spec: { parts: [{ type: "slider", name: "n", label: "N", min: 1, max: 9, step: 1, value: 2 }] },
      },
    ] as ArtifactContent[];
    const artifacts = [];
    for (const content of cards) {
      const input = { title: content.kind, content } as never;
      const maker = {
        type: "agent" as const,
        agentId: helper.id,
        channelId: content.kind === "poll" ? room.id : channelId,
      };
      const a = await createConversationArtifact(f.artifactDeps, maker, org, input);
      artifacts.push({ id: a.id, version: a.version, title: a.title });
      // Another version of it, which a message may name without there being one.
      if (content.kind === "poll") artifacts.push({ id: a.id, version: n + 1, title: a.title });
    }
    const vote = { artifactId: artifacts[0]?.id as string, orgId: org };
    await db.insert(schema.polls).values({ ...vote, runId: crypto.randomUUID(), closesAt: soon });
    await db.insert(schema.pollVotes).values({ ...vote, userId: me, option: 0 });
    const run = { ...by, threadRootId: root, triggerMessageId: root, trigger: "mention" as const, hop: 1 };
    const [{ id: runId } = { id: "" }] = await db
      .insert(schema.agentRuns)
      .values({ ...run, status: "done" })
      .returning();
    const [connection] = await db
      .insert(schema.connectorConnections)
      .values({
        orgId: org,
        connector: `desk-${n}`,
        label: "Desk",
        toolPrefix: `desk_${n}`,
        serverUrl: "https://desk.example.com/mcp",
        authType: "none",
      })
      .returning();
    const asks = { ...by, threadRootId: root, params: {}, ownerUserId: me, expiresAt: soon, title: "List the tickets" };
    const approvalOf = async (ofRun: string, status: "pending" | "approved") => {
      const call = { toolUseId: crypto.randomUUID(), actionHash: crypto.randomUUID(), highRisk: false };
      const tool = { tool: "list_tickets", scope: "desk:read", connectionId: connection?.id };
      const row = { ...asks, ...call, ...tool, runId: ofRun, messageId: root, status };
      const [approval] = await db.insert(schema.approvals).values(row).returning();
      return approval?.id;
    };
    const [approvalId, toRunId] = [await approvalOf(runId, "pending"), await approvalOf(runId, "approved")];
    const [issue] = await db
      .insert(schema.issues)
      .values({ orgId: org, number: 100 + n, title: "A task", createdByType: "person", createdById: me })
      .returning();
    // Works handed to another agent: one waits for a person's yes, one for an answer, one in line.
    const workOf = async (status: string, waits?: "waiting_approval" | "waiting_input") => {
      const between = { askerRunId: runId, askerAgentId: f.agent.id, targetAgentId: helper.id };
      const [handed] = await db
        .insert(schema.agentConsultations)
        .values({
          ...between,
          orgId: org,
          channelId,
          messageId: crypto.randomUUID(),
          waitId: crypto.randomUUID(),
          question: "A report",
          chain: [f.agent.id],
          expiresAt: soon,
        })
        .returning();
      const [work] = await db
        .insert(schema.agentWorks)
        .values({
          orgId: org,
          channelId,
          agentId: helper.id,
          anchorMessageId: crypto.randomUUID(),
          ownThread: true,
          title: "A report",
          status,
          how: "handed",
          lastUpdateAt: new Date(),
          consultationId: handed?.id,
          issueId: issue?.id,
          resultMessageId: status === "done" ? root : null,
        })
        .returning();
      if (waits) {
        const own = { ...run, agentId: helper.id, triggerMessageId: crypto.randomUUID() };
        const [waiting] = await db
          .insert(schema.agentRuns)
          .values({ ...own, workId: work?.id, status: waits })
          .returning();
        if (waits === "waiting_approval") await approvalOf(waiting?.id as string, "pending");
      }
      return work?.id;
    };
    const workId = await workOf("done");
    await workOf("queued");
    await workOf("live", "waiting_approval");
    await workOf("live", "waiting_input");
    const asked = { ...by, runId, toolUseId: crypto.randomUUID(), text: "Which one?", expiresAt: soon };
    const [question] = await db.insert(schema.agentQuestions).values(asked).returning();
    await db
      .update(schema.messages)
      .set({ meta: { steeredRunIds: [runId], answersQuestionId: question?.id, approvalId: toRunId } })
      .where(eq(schema.messages.id, root));
    const { id: messageId } = await insertMessage(db, {
      orgId: org,
      channelId,
      threadId: null,
      author: { type: "agent", agentId: f.agent.id, runId, hop: 1 },
      body: "Done, see [[A page]]",
      meta: { artifacts, approvalId, longWork: { id: workId }, replyTo: { messageId: root } },
    });
    await db.insert(schema.messageReactions).values({ orgId: org, messageId, userId: me, reaction: "👍" });
  };

  await exchange(f.general.id, 0);
  const dm = await openPersonAgentDm(db, org, me, f.agent.id);
  await post(dm.id, "Hello");
  await insertRuns(f, 1);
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
  const bareTexts = await markedBy(() => conversation(me, bare.id));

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
  for (const n of [1, 2, 3, 4]) await exchange(busy.id, n);
  const large = await marked();
  const busyTexts = await markedBy(async () => {
    expect(await conversation(me, busy.id)).toEqual([8, 12, 8]);
    expect(await conversation(member.id, busy.id)).toEqual([8, 12, 8]);
    // Messages of several conversations at once.
    await withMessageDetails(db, org, await db.select().from(schema.messages).where(eq(schema.messages.orgId, org)));
  });
  await f.close();

  // The texts tell `in ($1, $2, …)` from one array only where a list had two sizes: a new read's list needs them too.
  expect([...sizes].filter(([, seen]) => seen.size < 2).map(([key]) => key.split("\n")[0])).toEqual([]);
  expect([...large, ...bareTexts, ...busyTexts].filter((text) => !small.has(text))).toEqual([]);
  // Each place that marks one is read above, so a new one belongs there too. One has two texts: the approvals on a page,
  // for who sees them all and for who doesn't.
  const places = await Array.fromAsync(
    new Bun.Glob("**/*.ts").scan(join(import.meta.dir, "../src")),
    async (file) =>
      (await Bun.file(join(import.meta.dir, "../src", file)).text()).split(/planOnce(?:\(|: )/).length - 1,
  );
  expect(small.size).toBe(places.reduce((a, b) => a + b, 1));
});
