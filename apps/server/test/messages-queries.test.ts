import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { issuedBy } from "@agenteschat/db/testing";
import { type ArtifactContent, createConversationArtifact, insertMessage } from "@agenteschat/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer();
});
afterEach(() => t.close());

const soon = () => new Date(Date.now() + 3_600_000);

async function seed() {
  const owner = browser(t);
  await signUp(owner, "ana@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const member = await joinByInvitation(t, owner, orgId, "bia@example.com");
  const idOf = async (b: typeof owner) => ((await (await b("/api/app/me")).json()) as { user: { id: string } }).user.id;
  const ownerId = await idOf(owner);
  const memberId = await idOf(member);
  await t.db.delete(schema.messages);

  const say = async (body: string, meta: Record<string, unknown> = {}, threadId: string | null = null) =>
    (await insertMessage(t.db, { orgId, channelId, threadId, author: { type: "person", userId: ownerId }, body, meta }))
      .id;
  /** An agent's message, with the run that wrote it and what that run used. */
  const reply = async (
    to: string,
    body: string,
    meta: Record<string, unknown> = {},
    threadId: string | null = null,
  ) => {
    const [run] = await t.db
      .insert(schema.agentRuns)
      .values({
        orgId,
        agentId,
        channelId,
        threadRootId: to,
        triggerMessageId: to,
        trigger: "mention",
        hop: 1,
        status: "done",
      })
      .returning();
    const runId = run?.id as string;
    await t.db.insert(schema.usageRecords).values({
      orgId,
      agentId,
      runId,
      kind: "agent",
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      requestedModel: "claude-sonnet-5-5",
      inputTokens: 100,
      outputTokens: 10,
      costNanoUsd: 1,
    });
    const author = { type: "agent" as const, agentId, runId, hop: 1, stretchId: null };
    const { id } = await insertMessage(t.db, { orgId, channelId, threadId, author, body, meta });
    return { id, runId };
  };
  /** The page as the apps ask for it, with every statement the request sent: two are the sign-in's, cached in a server. */
  const messagesOf = async (b: typeof owner) => {
    let body: { messages: { id: string }[]; cards: Record<string, unknown[]> } | undefined;
    const issued = await issuedBy(async () => {
      const res = await b(
        `/api/app/organizations/${orgId}/channels/${channelId}/messages?include=replies,cards&limit=50`,
      );
      expect(res.status).toBe(200);
      body = (await res.json()) as typeof body;
    });
    return { ...(body as NonNullable<typeof body>), issued };
  };
  return { owner, member, orgId, channelId, agentId, ownerId, memberId, say, reply, messagesOf };
}

test("a page of text messages with replies is read in a few statements, however many messages it has", async () => {
  const s = await seed();
  for (let i = 0; i < 5; i++) {
    const root = await s.say(`question ${i}`);
    await s.reply(root, `answer ${i}`);
    const thanks = await s.say(`thanks ${i}`, {}, root);
    await s.reply(thanks, `any time ${i}`, {}, root);
  }
  const page = await s.messagesOf(s.member);
  expect(page.messages).toHaveLength(10);
  expect(page.issued.length).toBeLessThanOrEqual(6);
});

test("a page with every kind of card on it is read in a few statements, however many cards it has", async () => {
  const s = await seed();
  const actor = { type: "agent" as const, agentId: s.agentId, channelId: s.channelId };
  const card = async (title: string, content: ArtifactContent) => {
    const a = await createConversationArtifact(t.engine.artifacts, actor, s.orgId, { title, content } as never);
    return { id: a.id, version: a.version, title };
  };
  for (let i = 0; i < 3; i++) {
    const poll = await card(`Day ${i}`, {
      kind: "poll",
      question: "Which day?",
      options: ["Mon", "Fri"],
      multiple: false,
    });
    await t.db
      .insert(schema.polls)
      .values({ artifactId: poll.id, orgId: s.orgId, runId: crypto.randomUUID(), closesAt: soon() });
    await t.db.insert(schema.pollVotes).values([
      { artifactId: poll.id, orgId: s.orgId, userId: s.ownerId, option: 0 },
      { artifactId: poll.id, orgId: s.orgId, userId: s.memberId, option: 1 },
    ]);
    const choices = await card(`Go ${i}`, {
      kind: "choices",
      questions: [{ question: "Now?", options: [{ label: "Yes" }, { label: "No" }] }],
    } as ArtifactContent);
    const block = await card(`Counter ${i}`, {
      kind: "block",
      spec: { parts: [{ type: "slider", name: "price", label: "Price", min: 1, max: 9, step: 1, value: 2 }] },
    } as unknown as ArtifactContent);
    await t.db.insert(schema.blockStates).values({
      artifactId: block.id,
      version: 1,
      orgId: s.orgId,
      state: { price: 5 },
      changes: { price: { by: s.ownerId, at: "2026-01-02T03:04:05.000Z" } },
      rev: 1,
    });
    const form = new FormData();
    form.set("file", new File(["%PDF-1.7 not really"], `plan-${i}.pdf`, { type: "application/pdf" }));
    const uploaded = await t.app.request(`/api/app/organizations/${s.orgId}/artifacts/files`, {
      method: "POST",
      headers: { cookie: s.owner.cookie(), origin: "http://localhost:3000" },
      body: form,
    });
    const file = (await uploaded.json()) as { id: string; version: number; title: string };
    await t.db.update(schema.artifacts).set({ channelId: s.channelId }).where(eq(schema.artifacts.id, file.id));

    const root = await s.say(`request ${i}`, {
      artifacts: [{ id: file.id, version: file.version, title: file.title }],
    });
    const { runId } = await s.reply(root, `done ${i}`, { artifacts: [poll, choices, block] });
    const picked = await s.say("Now? Yes", { choiceReply: { others: ["on Friday"] } }, root);
    await t.db.insert(schema.choiceAnswers).values({
      artifactId: choices.id,
      orgId: s.orgId,
      userId: s.ownerId,
      picks: [2],
      messageId: picked,
    });
    const [approval] = await t.db
      .insert(schema.approvals)
      .values({
        orgId: s.orgId,
        agentId: s.agentId,
        channelId: s.channelId,
        threadRootId: root,
        runId,
        toolUseId: crypto.randomUUID(),
        tool: "github.merge",
        scope: "github:write",
        params: {},
        actionHash: crypto.randomUUID(),
        title: `Merge PR #${i}`,
        ownerUserId: s.ownerId,
        status: i === 0 ? "approved" : "pending",
        expiresAt: soon(),
      })
      .returning();
    await s.reply(picked, "May I merge?", { approvalId: approval?.id });
  }
  const page = await s.messagesOf(s.owner);
  const seen = await s.messagesOf(s.member);
  for (const cards of [page.cards, seen.cards]) {
    expect(Object.fromEntries(Object.entries(cards).map(([kind, list]) => [kind, list.length]))).toEqual({
      artifacts: 12,
      polls: 3,
      choices: 3,
      blocks: 3,
      approvals: 3,
    });
  }
  expect(page.issued.length).toBeLessThanOrEqual(12);
  expect(seen.issued.length).toBeLessThanOrEqual(12);
});
