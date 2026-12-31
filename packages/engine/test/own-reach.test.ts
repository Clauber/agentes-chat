import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  buildRunContext,
  createChannel,
  createContextToolSource,
  createIssue,
  createIssueToolSource,
  createTeamStatusToolSource,
  createToolGateway,
  createWikiPage,
  createWikiToolSource,
  getIssue,
  getWikiPage,
  indexSource,
  insertMessage,
  listChannels,
  listMessages,
  openPersonAgentDm,
  RIGHT_HAND,
  type ToolContext,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * An agent answers a person with what they take part in, administrator or not (ADR 0151, addendum of 2026-12-28): what
 * an administrator opens in the app without being in it never comes out of an agent's answer.
 */

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (id: string) => ({ type: "person" as const, userId: id });

/** A turn of the right hand on what `userId` wrote in their DM with it. */
async function asked(userId: string, body: string) {
  const [lodi] = await f.db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.builtin, RIGHT_HAND)));
  if (!lodi) throw new Error("no right hand");
  const { id: channelId } = await openPersonAgentDm(f.db, f.org.id, userId, lodi.id);
  const trigger = await insertMessage(f.db, { orgId: f.org.id, channelId, author: person(userId), body });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: lodi.id,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: lodi.id,
    runId: run.id,
    channelId,
    threadRootId: trigger.id,
    triggerMessageId: trigger.id,
  };
  const gateway = createToolGateway({
    sources: [
      createContextToolSource(f.context),
      createIssueToolSource(f.artifactDeps),
      createWikiToolSource({ pubsub: f.pubsub, search: f.context }),
      createTeamStatusToolSource(),
    ],
  });
  const use = async (name: string, input: Record<string, unknown> = {}) => {
    const res = await gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input });
    if (res.type !== "result") throw new Error(`not a result: ${res.type}`);
    return res.output as { content: string; isError?: boolean };
  };
  return { ctx, run, lodi, use };
}

/** What Bia keeps from the owner's agents: a private channel, a page and a task limited to her and Caio. */
async function biasOwn() {
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  const caio = await addMember(f.db, f.org.id, "member", "Caio");
  const channel = await createChannel(f.db, bia.id, f.org.id, { name: "folha", visibility: "private" });
  const said = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: channel.id,
    author: person(bia.id),
    body: "orçamento sigiloso de novembro",
  });
  await indexSource(f.context, { orgId: f.org.id, kind: "message", sourceId: said.id });
  const deps = { db: f.db, pubsub: f.pubsub };
  const audience = { mode: "people" as const, userIds: [bia.id, caio.id] };
  const page = await createWikiPage(deps, person(bia.id), f.org.id, {
    title: "Orçamento reservado",
    body: "O orçamento sigiloso fecha em dezembro.",
    audience,
  });
  await indexSource(f.context, { orgId: f.org.id, kind: "wiki", sourceId: page.id });
  const task = await createIssue(deps, person(bia.id), f.org.id, { title: "Cortar orçamento sigiloso", audience });
  await indexSource(f.context, { orgId: f.org.id, kind: "issue", sourceId: task.id });
  return { bia, caio, channel, page, task };
}

describe("an administrator asks an agent", () => {
  test("what only others have never comes out: channel, page or task, by search, list or name", async () => {
    f = await setup({ rightHand: true });
    const { page, task } = await biasOwn();
    const { use } = await asked(f.owner.id, "o que falaram do orçamento?");
    const everything = [
      await use("search_context", { query: "orçamento sigiloso" }),
      await use("read_conversation", { channel: "folha" }),
      await use("search_wiki", { query: "orçamento" }),
      await use("list_wiki_pages"),
      await use("read_wiki_page", { page: page.slug }),
      await use("list_issues"),
    ].map((o) => o.content);
    for (const said of everything) {
      expect(said).not.toContain("sigiloso");
      expect(said).not.toContain("reservado");
    }
  });

  test("its turn doesn't name a private channel they aren't in, and names the ones they are", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    await createChannel(f.db, f.owner.id, f.org.id, { name: "socios", visibility: "private" });
    const { run, lodi } = await asked(f.owner.id, "quais canais existem?");
    const context = JSON.stringify(await buildRunContext(f.db, run, lodi, { maxMessages: 30, toolsAvailable: true }));
    expect(context).toContain("#socios");
    expect(context).not.toContain("folha");
  });

  test("they still open all of it in the app", async () => {
    f = await setup({ rightHand: true });
    const { channel, page, task } = await biasOwn();
    expect((await listMessages(f.db, f.owner.id, f.org.id, channel.id)).length).toBeGreaterThan(0);
    expect((await listChannels(f.db, f.owner.id, f.org.id)).find((c) => c.id === channel.id)?.seenAsAdmin).toBe(true);
    expect((await getWikiPage(f.db, person(f.owner.id), f.org.id, page.slug)).title).toBe("Orçamento reservado");
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id: task.id })).title).toBe(
      "Cortar orçamento sigiloso",
    );
  });

  test("what they made is theirs, though limiting it to others never lists them on it", async () => {
    f = await setup({ rightHand: true });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const deps = { db: f.db, pubsub: f.pubsub };
    const audience = { mode: "people" as const, userIds: [bia.id] };
    const page = await createWikiPage(deps, person(f.owner.id), f.org.id, {
      title: "Plano da Bia",
      body: "Oi",
      audience,
    });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Conversar com a Bia", audience });
    const { use } = await asked(f.owner.id, "minhas páginas e tarefas?");
    expect((await use("read_wiki_page", { page: page.slug })).isError).toBeFalsy();
    expect((await use("list_issues")).content).toContain("Conversar com a Bia");
  });
});

test("whoever takes part gets it from the same agent", async () => {
  f = await setup({ rightHand: true });
  const { bia, caio, page } = await biasOwn();
  const hers = await asked(bia.id, "o que falaram do orçamento?");
  expect((await hers.use("search_context", { query: "orçamento sigiloso" })).content).toContain("novembro");
  const his = await asked(caio.id, "e a página?");
  expect((await his.use("read_wiki_page", { page: page.slug })).content).toContain("dezembro");
  expect((await his.use("list_issues")).content).toContain("Cortar orçamento sigiloso");
  expect((await his.use("search_context", { query: "orçamento sigiloso" })).content).not.toContain("novembro");
});
