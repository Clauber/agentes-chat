import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  appPageLink,
  buildRunContext,
  correctAgentMessage,
  createArtifact,
  createArtifactToolSource,
  createChannel,
  createContextToolSource,
  createIssue,
  createIssueToolSource,
  createTeamStatusToolSource,
  createToolGateway,
  createWikiPage,
  createWikiToolSource,
  ensurePeriodSummary,
  ensureThreadSummary,
  getIssue,
  getWikiPage,
  indexSource,
  insertContextItem,
  insertMessage,
  insertOriginRange,
  learnRun,
  listChannels,
  listMessages,
  messageLink,
  openDm,
  openPersonAgentDm,
  postPersonMessage,
  RIGHT_HAND,
  type RoutineBrief,
  retrieveForRun,
  type ToolContext,
  updateOrgSettings,
} from "../src";
import { tellOpened } from "../src/asked-for";
import { openRoutineRoom } from "../src/routine-room";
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

type Written = Partial<
  Pick<Parameters<typeof insertMessage>[1], "author" | "channelId" | "meta" | "origin" | "threadId">
>;

/** A turn of the right hand on what `userId` wrote in their DM with it, unless `written` says otherwise. */
async function asked(userId: string, body: string, written: Written = {}) {
  const [lodi] = await f.db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.builtin, RIGHT_HAND)));
  if (!lodi) throw new Error("no right hand");
  const channelId = written.channelId ?? (await openPersonAgentDm(f.db, f.org.id, userId, lodi.id)).id;
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    author: person(userId),
    body,
    ...written,
    channelId,
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: lodi.id,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      background: written.meta?.background === true,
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
      createArtifactToolSource(f.artifactDeps),
      createWikiToolSource({ pubsub: f.pubsub, search: f.context }),
      createTeamStatusToolSource(),
    ],
  });
  const use = async (name: string, input: Record<string, unknown> = {}) => {
    const res = await gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input });
    if (res.type !== "result") throw new Error(`not a result: ${res.type}`);
    return res.output as { content: string; isError?: boolean };
  };
  /** What it answers, which ends the turn. */
  const answer = async (text: string) => {
    const message = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId,
      author: { type: "agent", agentId: lodi.id, runId: run.id, hop: 1 },
      body: text,
    });
    await f.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, run.id));
    return message;
  };
  return { ctx, run, lodi, use, answer };
}

/** What fires a routine the owner set up in their own words, which reports to their DM with the right hand. */
async function routineOfTheirs(): Promise<Written> {
  const { ctx, lodi } = await asked(f.owner.id, "crie uma rotina");
  const [routine] = await f.db
    .insert(schema.routines)
    .values({
      orgId: f.org.id,
      agentId: lodi.id,
      name: "Resumo",
      prompt: "Resuma o dia",
      target: { type: "dm" },
      triggerType: "schedule",
      createdByUserId: f.owner.id,
    })
    .returning();
  if (!routine) throw new Error("no routine");
  const routineBrief: RoutineBrief = {
    routineId: routine.id,
    routineRunId: crypto.randomUUID(),
    name: "Resumo",
    creatorUserId: f.owner.id,
    deliverTo: { channelId: ctx.channelId, threadId: null },
    access: "act",
    report: "always",
    trigger: "schedule",
    ownWords: true,
    dueAt: new Date().toISOString(),
  };
  const room = await openRoutineRoom(f.db, f.org.id, lodi.id, routineBrief.routineId);
  return { channelId: room.id, meta: { routineBrief, background: true } };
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
  return { bia, caio, channel, page, task, said };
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

describe("an administrator asks their right hand for it by name", () => {
  /** Whether it opens for what `userId` wrote. */
  const opens = async (userId: string, body: string, input: Record<string, unknown>, tool = "read_conversation") => {
    const { use } = await asked(userId, body);
    return (await use(tool, input)).content.includes("sigiloso");
  };

  test("a private channel opens by its name, id or a message's link, whichever tool reads it", async () => {
    f = await setup({ rightHand: true });
    const { channel, said } = await biasOwn();
    const link = messageLink(f.org.id, { id: said.id, channelId: channel.id });
    const folha = { channel: "folha" };
    expect(await opens(f.owner.id, "o que decidiram no #folha?", folha)).toBe(true);
    expect(await opens(f.owner.id, "Resuma o canal Folha, por favor", folha)).toBe(true);
    expect(await opens(f.owner.id, `veja ${channel.id}`, folha)).toBe(true);
    expect(await opens(f.owner.id, `do que se trata ${link}`, { message: link })).toBe(true);
    expect(await opens(f.owner.id, `do que se trata ${link}`, folha)).toBe(true);
    const search = { query: "orçamento", channel: "#folha" };
    expect(await opens(f.owner.id, "ache o orçamento no folha", search, "search_context")).toBe(true);
    expect(await opens(f.owner.id, "abra a mensagem do folha", { item_id: said.id }, "expand")).toBe(true);
  });

  test("a personal workspace's private conversation, whose name keeps its capitals, opens and is told of once", async () => {
    f = await setup({ rightHand: true });
    await updateOrgSettings(f.db, f.owner.id, f.org.id, { mode: "personal" });
    const { channel } = await biasOwn();
    await f.db.update(schema.channels).set({ name: "Folha da Casa" }).where(eq(schema.channels.id, channel.id));
    for (const ref of ["Folha da Casa", "#folha da casa"])
      expect(await opens(f.owner.id, `resuma o canal ${ref}`, { channel: ref })).toBe(true);

    const query = { query: "orçamento sigiloso" };
    const first = await asked(f.owner.id, "o que falaram do orçamento?");
    expect((await first.use("search_context", query)).content).toContain("#Folha da Casa,");
    await first.answer("Nada por aqui. O #Folha da Casa também tem algo: quer que eu olhe lá?");
    const second = await asked(f.owner.id, "e do orçamento do ano que vem?");
    expect((await second.use("search_context", query)).content).not.toContain("private and");
  });

  test("a call that carries only the id or the channel's link they wrote opens it, and no other channel", async () => {
    f = await setup({ rightHand: true });
    const { channel } = await biasOwn();
    const page = appPageLink(f.org.id, `/c/${channel.id}`);
    for (const ref of [channel.id, page]) {
      expect(await opens(f.owner.id, `resuma ${ref}`, { channel: ref })).toBe(true);
      const search = { query: "orçamento", channel: ref };
      expect(await opens(f.owner.id, `ache o orçamento em ${ref}`, search, "search_context")).toBe(true);
      expect(await opens(f.owner.id, "resuma aquele canal", { channel: ref })).toBe(false);
    }
    expect(await opens(f.owner.id, `resuma ${page}`, { message: page })).toBe(true);
    expect(await opens(f.owner.id, `resuma ${page}`, { channel: channel.id })).toBe(true);
    const general = appPageLink(f.org.id, `/c/${f.general.id}`);
    expect(await opens(f.owner.id, `resuma ${general}`, { channel: page })).toBe(false);
  });

  test("a page, a task or a file limited to others opens the same way", async () => {
    f = await setup({ rightHand: true });
    const { bia, channel, page, task } = await biasOwn();
    const file = await createArtifact(f.artifactDeps, person(bia.id), f.org.id, {
      title: "Quadro de salários.md",
      channelId: channel.id,
      content: { kind: "document", markdown: "sigiloso" },
    });
    const owner = f.owner.id;
    expect(await opens(owner, "leia a página orcamento reservado", { page: page.slug }, "read_wiki_page")).toBe(true);
    expect(await opens(owner, `como anda a tarefa ${task.number}?`, { issue: `#${task.number}` }, "list_issues")).toBe(
      true,
    );
    const title = { query: "Cortar orçamento sigiloso" };
    expect(await opens(owner, "e a tarefa cortar orçamento sigiloso?", title, "list_issues")).toBe(true);
    expect(await opens(owner, "abra o arquivo do #folha", { artifact_id: file.id }, "read_artifact")).toBe(true);
    const { use } = await asked(owner, "ache o quadro de salários");
    expect((await use("list_artifacts", { query: "quadro de salários" })).content).toContain(file.id);

    // Not named, none does, though the call names it.
    const other = "o que falaram do orçamento?";
    expect(await opens(owner, other, { page: page.slug }, "read_wiki_page")).toBe(false);
    expect(await opens(owner, `${other} são 1${task.number}0%`, { issue: `#${task.number}` }, "list_issues")).toBe(
      false,
    );
    expect(await opens(owner, other, title, "list_issues")).toBe(false);
    expect(await opens(owner, other, { artifact_id: file.id }, "read_artifact")).toBe(false);
    expect((await (await asked(owner, other)).use("list_artifacts", { query: "salários" })).content).not.toContain(
      file.id,
    );
  });

  test("never for a member, nor when only the call names it", async () => {
    f = await setup({ rightHand: true });
    const { caio } = await biasOwn();
    expect(await opens(caio.id, "o que decidiram no #folha?", { channel: "folha" })).toBe(false);
    expect(await opens(f.owner.id, "o que falaram do orçamento?", { channel: "folha" })).toBe(false);
    expect(await opens(f.owner.id, "e no #folha-2025?", { channel: "folha" })).toBe(false);
  });

  test("an ordinary search or list opens nothing, though the question names the channel", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const { use } = await asked(f.owner.id, "como está a folha?");
    for (const o of [await use("search_context", { query: "orçamento sigiloso" }), await use("list_issues")])
      expect(o.content).not.toContain("novembro");
  });

  test("the right is asked again at each read: the role goes, and so does the channel", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const admin = await addMember(f.db, f.org.id, "admin", "Davi");
    const { use } = await asked(admin.id, "o que decidiram no #folha?");
    expect((await use("read_conversation", { channel: "folha" })).content).toContain("sigiloso");
    await f.db.delete(schema.organizationMemberRoles).where(eq(schema.organizationMemberRoles.userId, admin.id));
    expect((await use("read_conversation", { channel: "folha" })).content).not.toContain("sigiloso");
  });

  test("never where others read the answer, nor for words that aren't theirs", async () => {
    f = await setup({ rightHand: true });
    const { caio, page } = await biasOwn();
    const said = "o que decidiram no #folha?";
    const closed = async (written: Written, body = said) =>
      (await (await asked(f.owner.id, body, written)).use("read_conversation", { channel: "folha" })).content;
    expect(await closed({})).toContain("sigiloso");
    expect(await closed({ channelId: f.general.id })).not.toContain("sigiloso");
    const readsPage = async (written: Written) =>
      (
        await (
          await asked(f.owner.id, `leia a página ${page.title}`, written)
        ).use("read_wiki_page", { page: page.slug })
      ).content;
    expect(await readsPage({})).toContain("sigiloso");
    expect(await readsPage({ channelId: f.general.id })).not.toContain("sigiloso");
    // Passed on inside the app, posted with a token, brought by a page.
    const forwarded = {
      messageId: crypto.randomUUID(),
      author: { type: "person", id: caio.id },
      authorName: "Caio",
      body: said,
      createdAt: new Date().toISOString(),
    };
    expect(await closed({ meta: { forwarded } }, "veja isto")).not.toContain("sigiloso");
    // Nor where their own words name it, beside what somebody else wrote.
    expect(await closed({ meta: { forwarded } })).not.toContain("sigiloso");
    expect(await closed({ origin: "mcp" })).not.toContain("sigiloso");
    const outsideContext = [{ kind: "quoted", author: "@stranger", text: said }];
    expect(await closed({ meta: { outsideContext } }, "o que acha?")).not.toContain("sigiloso");
    // A routine, though its creator wrote it, and what they said aloud in a call.
    expect(await closed(await routineOfTheirs())).not.toContain("sigiloso");
    const [lodi] = await f.db.select().from(schema.agents).where(eq(schema.agents.builtin, RIGHT_HAND));
    const refs = { personId: f.owner.id, callId: crypto.randomUUID(), words: said };
    const aloud = {
      author: { type: "agent" as const, agentId: lodi?.id ?? "", runId: null, hop: 0, stretchId: null },
      meta: { notice: { kind: "call_ask", text: said, refs } },
    };
    expect(await closed(aloud)).not.toContain("sigiloso");
  });

  test("never another agent, nor other people's direct messages", async () => {
    f = await setup({ rightHand: true });
    const { bia, caio, said } = await biasOwn();
    const { ctx } = await asked(f.owner.id, "o que decidiram no #folha?");
    const other = { ...ctx, agentId: f.agent.id };
    const [dev] = await f.db
      .insert(schema.agentRuns)
      .values({
        orgId: f.org.id,
        agentId: f.agent.id,
        channelId: ctx.channelId,
        threadRootId: ctx.triggerMessageId,
        triggerMessageId: ctx.triggerMessageId,
        trigger: "mention",
        hop: 1,
        status: "running",
      })
      .returning();
    const gateway = createToolGateway({ sources: [createContextToolSource(f.context)] });
    const read = await gateway.invoke(
      { ...other, runId: dev?.id ?? "" },
      { toolUseId: "tu_dev", name: "read_conversation", input: { message: said.id } },
    );
    expect(JSON.stringify(read)).not.toContain("sigiloso");

    const dm = await openDm(f.db, bia.id, f.org.id, { userId: caio.id });
    const theirs = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: dm.id,
      author: person(bia.id),
      body: "só entre nós: sigiloso",
    });
    const link = messageLink(f.org.id, { id: theirs.id, channelId: dm.id });
    expect(await opens(f.owner.id, `leia ${link}`, { message: theirs.id })).toBe(false);
    expect(await opens(f.owner.id, `leia ${dm.id}`, { thread_id: dm.id })).toBe(false);
    expect(await opens(f.owner.id, `leia ${link}`, { item_id: theirs.id }, "expand")).toBe(false);
  });

  test("a search says once that such a channel has something, to its administrator alone, and a yes opens it", async () => {
    f = await setup({ rightHand: true });
    const { bia, caio } = await biasOwn();
    const query = { query: "orçamento sigiloso" };
    const question = "o que falaram do orçamento?";
    const first = await asked(f.owner.id, question);
    const found = (await first.use("search_context", query)).content;
    expect(found).toContain("#folha");
    expect(found).not.toContain("novembro");
    // Told, not asked for: it stays closed in that turn.
    expect((await first.use("read_conversation", { channel: "folha" })).content).not.toContain("sigiloso");
    expect((await first.use("search_context", { query: "férias coletivas" })).content).not.toContain("folha");
    for (const id of [bia.id, caio.id])
      expect((await (await asked(id, question)).use("search_context", query)).content).not.toContain("private and");

    // Another channel whose name starts with this one's says nothing of it.
    await first.answer("Nada no #folha-2025.");
    const again = await asked(f.owner.id, question);
    expect((await again.use("search_context", query)).content).toContain("#folha,");
    await again.answer("Nada por aqui. O #folha também tem algo: quer que eu olhe lá?");
    const second = await asked(f.owner.id, "sim, olhe");
    expect((await second.use("search_context", query)).content).not.toContain("folha");
    expect((await second.use("read_conversation", { channel: "folha" })).content).toContain("sigiloso");
    await second.answer("Falaram de novembro.");

    // A question that goes on from that answer needs no name; after an answer that read none of it, it does.
    const third = await asked(f.owner.id, "e sobre o mês de outubro, disseram alguma coisa por lá?");
    expect((await third.use("read_conversation", { channel: "folha" })).content).toContain("sigiloso");
    const fourth = await asked(f.owner.id, "obrigado! agora me diga como estão as vendas deste mês");
    await fourth.answer("Vendas em alta.");
    const fifth = await asked(f.owner.id, "e no mês passado, como elas ficaram em comparação com este?");
    expect((await fifth.use("read_conversation", { channel: "folha" })).content).not.toContain("sigiloso");
  });

  test("the answer stays where they asked: no later search, routine or other conversation brings it up", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    await indexSource(f.context, { orgId: f.org.id, kind: "message", sourceId: told.id });
    const plain = await asked(f.owner.id, "quando são as férias?");
    const open = await plain.answer("As férias coletivas são em julho.");
    await indexSource(f.context, { orgId: f.org.id, kind: "message", sourceId: open.id });
    const summary = await insertContextItem(f.db, {
      orgId: f.org.id,
      kind: "thread_summary",
      scopeType: "thread",
      scopeId: told.id,
      title: "férias",
      content: "férias: cortes sigilosos",
      sourceIds: [open.id, told.id],
      channelIds: [first.ctx.channelId],
      trust: "high",
    });
    await indexSource(f.context, { orgId: f.org.id, kind: "context_item", sourceId: summary.id });

    const later = await asked(f.owner.id, "bom dia, alguma coisa sobre férias?");
    const found = (await later.use("search_context", { query: "férias" })).content;
    expect(found).toContain("julho");
    expect(found).not.toContain("sigilosos");
    // Read back in that conversation, it is there.
    expect((await later.use("read_conversation")).content).toContain("sigilosos");

    const routine = await asked(f.owner.id, "resuma o que há sobre férias", await routineOfTheirs());
    for (const o of [
      await routine.use("search_context", { query: "férias" }),
      await routine.use("read_conversation", { thread_id: first.ctx.channelId }),
    ]) {
      expect(o.content).toContain("julho");
      expect(o.content).not.toContain("sigilosos");
    }
    for (const id of [told.id, summary.id])
      expect((await routine.use("expand", { item_id: id })).content).not.toContain("sigilosos");
    const options = { maxMessages: 30, toolsAvailable: true, routine: true };
    const context = JSON.stringify(await buildRunContext(f.db, routine.run, routine.lodi, options));
    expect(context).toContain("julho");
    expect(context).not.toContain("sigilosos");
  });

  /** `n` later messages of the owner's in a conversation. */
  const chatter = (channelId: string, n: number, threadId: string | null = null) =>
    f.db.insert(schema.messages).values(
      Array.from({ length: n }, (_, i) => ({
        orgId: f.org.id,
        channelId,
        threadId,
        authorType: "person" as const,
        authorUserId: f.owner.id,
        body: `recado ${i}`,
        createdAt: new Date(Date.now() + i),
      })),
    );

  test("nor does a summary made from it, however many messages came after the answer", async () => {
    f = await setup({ rightHand: true, reply: () => ({ chunks: ["férias: cortes sigilosos"] }) });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    const root = first.ctx.triggerMessageId;
    await f.db.update(schema.messages).set({ threadId: root }).where(eq(schema.messages.id, told.id));
    await chatter(first.ctx.channelId, 210);
    await chatter(first.ctx.channelId, 210, root);
    const [now, day] = [Date.now(), 86_400_000];
    const week = { from: new Date(now - 7 * day), to: new Date(now + 1000) };
    const summaries = [
      await ensurePeriodSummary(f.context, f.org.id, first.ctx.channelId, week),
      await ensureThreadSummary(f.context, f.org.id, root, { force: true }),
    ];
    for (const s of summaries) {
      expect(s?.content).toContain("sigilosos");
      expect(s?.sourceIds).not.toContain(told.id);
      await indexSource(f.context, { orgId: f.org.id, kind: "context_item", sourceId: s?.id ?? "" });
    }
    const later = await asked(f.owner.id, "bom dia, alguma coisa sobre férias?");
    const routine = await asked(f.owner.id, "resuma o que há sobre férias", await routineOfTheirs());
    const inPublic = await asked(f.owner.id, "alguma coisa sobre férias?", { channelId: f.general.id });
    for (const { use } of [later, routine, inPublic])
      expect((await use("search_context", { query: "férias" })).content).not.toContain("sigilosos");
    for (const { use } of [routine, inPublic])
      for (const s of summaries) expect((await use("expand", { item_id: s?.id })).content).not.toContain("sigilosos");
    const memory = (channelId: string) =>
      retrieveForRun(f.context, { orgId: f.org.id, agentId: first.lodi.id, channelId, text: "férias" });
    expect((await memory(routine.ctx.channelId)).text).not.toContain("sigilosos");
    // Its own conversation keeps it.
    expect((await memory(first.ctx.channelId)).text).toContain("sigilosos");

    // The summary of a week that began after the answer comes back.
    const [w] = summaries;
    await f.db
      .update(schema.contextItems)
      .set({ createdAt: new Date(now + 9 * day) })
      .where(eq(schema.contextItems.id, w?.id ?? ""));
    expect((await later.use("search_context", { query: "férias" })).content).toContain("sigilosos");
  });

  test("nor does the memory of a correction that quotes it", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    const { item } = await correctAgentMessage(f.context, f.owner.id, f.org.id, told.id, "férias é com a Bia");
    expect(item.content).toContain("sigilosos");
    await indexSource(f.context, { orgId: f.org.id, kind: "context_item", sourceId: item.id });
    const routine = await asked(f.owner.id, "resuma o que há sobre férias", await routineOfTheirs());
    expect((await routine.use("search_context", { query: "férias" })).content).not.toContain("sigilosos");
    expect((await routine.use("expand", { item_id: item.id })).content).not.toContain("sigilosos");
    // Nor by its name, in the line of what else is in its memory.
    const memory = (channelId: string) =>
      retrieveForRun(f.context, { orgId: f.org.id, agentId: first.lodi.id, channelId, text: "", budgetChars: 9000 });
    expect((await memory(first.ctx.channelId)).text).toContain("sigilosos");
    expect((await memory(routine.ctx.channelId)).text).not.toContain("sigilosos");
  });

  test("nor a message that quotes a passage of it, nor one that quotes that message", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    const text = "cortes sigilosos nas férias";
    let quoted = told.id;
    for (const own of ["isso vale para todos?", "e para as férias de julho?"]) {
      const body = `> ${text}\n\n${own}`;
      const sent = await postPersonMessage(f, f.owner.id, f.org.id, first.ctx.channelId, {
        body,
        quotes: [{ text, messageId: quoted }],
      });
      quoted = sent.id;
      await indexSource(f.context, { orgId: f.org.id, kind: "message", sourceId: sent.id });
    }
    const later = await asked(f.owner.id, "bom dia, alguma coisa sobre férias?");
    const routine = await asked(f.owner.id, "resuma o que há sobre férias", await routineOfTheirs());
    for (const o of [
      await later.use("search_context", { query: "férias" }),
      await routine.use("search_context", { query: "férias" }),
      await routine.use("read_conversation", { thread_id: first.ctx.channelId }),
      await routine.use("expand", { item_id: quoted }),
    ])
      expect(o.content).not.toContain("sigilosos");
    expect((await later.use("read_conversation")).content).toContain("sigilosos");
    await later.answer("Nada de novo.");
    f.provider.calls.length = 0;
    await learnRun(f.context, { orgId: f.org.id, runId: later.run.id });
    expect(JSON.stringify(f.provider.calls)).toContain("Nada de novo.");
    expect(JSON.stringify(f.provider.calls)).not.toContain("sigilosos");
  });

  test("only the right hand's own runs are looked at, and whoever quotes its answer still tells it", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    // Another agent's run, with the same steps as the one that opened the channel.
    const { id: _, ...run } = first.run;
    const [other] = await f.db
      .insert(schema.agentRuns)
      .values({ ...run, agentId: f.agent.id, status: "done" })
      .returning();
    const runId = other?.id ?? "";
    const steps = await f.db.select().from(schema.agentRunSteps).where(eq(schema.agentRunSteps.runId, first.run.id));
    expect(JSON.stringify(steps)).toContain("opened");
    await f.db.insert(schema.agentRunSteps).values(steps.map(({ id: _, ...s }) => ({ ...s, runId })));
    const said = (meta: Record<string, unknown>) =>
      insertMessage(f.db, {
        orgId: f.org.id,
        channelId: f.general.id,
        author: { type: "agent", agentId: f.agent.id, runId, hop: 1 },
        body: "ok",
        meta,
      });
    const plain = await said({});
    const quoting = await said({ quotes: [{ text: "cortes", source: { kind: "message", messageId: told.id } }] });
    expect(await tellOpened(first.ctx, [told.id, plain.id, quoting.id])).toEqual(new Set([told.id, quoting.id]));
  });

  test("nor a coding session opened from that conversation, a reply to it or a quote of it included", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha?");
    await first.use("read_conversation", { channel: "folha" });
    const told = await first.answer("Falaram de cortes sigilosos nas férias.");
    const post = (body: string, input: Partial<Parameters<typeof postPersonMessage>[4]>) =>
      postPersonMessage(f, f.owner.id, f.org.id, first.ctx.channelId, { body, ...input });
    const reply = await post("põe isso no site", { replyTo: told.id });
    expect(JSON.stringify(reply.meta)).toContain("sigilosos");
    const passage = "cortes sigilosos";
    await post(`> ${passage}\n\nserá?`, { quotes: [{ text: passage, messageId: told.id }] });
    const plain = await asked(f.owner.id, "abra uma sessão para o site");
    const last = await plain.answer("Abri a sessão do site.");
    const [session] = await f.db
      .insert(schema.channels)
      .values({ orgId: f.org.id, name: "code-1", kind: "code", visibility: "private", createdByUserId: f.owner.id })
      .returning();
    const channelId = session?.id ?? "";
    await f.db.insert(schema.channelMembers).values([
      { orgId: f.org.id, channelId, userId: f.owner.id },
      { orgId: f.org.id, channelId, agentId: first.lodi.id },
    ]);
    const root = await insertMessage(f.db, { orgId: f.org.id, channelId, author: person(f.owner.id), body: "Site" });
    const from = { channelId: first.ctx.channelId, messageId: last.id, threadId: null };
    const range = { orgId: f.org.id, channelId, rootMessageId: root.id, createdBy: f.owner.id, from };
    expect(await insertOriginRange(f.db, range)).toBe(true);
    const work = await asked(f.owner.id, "mude o título", { channelId, threadId: root.id });
    const run = { ...work.run, threadRootId: root.id };
    const read = async () => {
      const context = JSON.stringify(
        await buildRunContext(f.db, run, work.lodi, { maxMessages: 30, toolsAvailable: true }),
      );
      expect(context).toContain("Abri a sessão do site.");
      expect(context).toContain("põe isso no site");
      expect(context).not.toContain("sigilosos");
    };
    await read();
    // Also when the answer is older than what the session starts with.
    await f.db
      .update(schema.threads)
      .set({ contextFirstAt: new Date(reply.createdAt) })
      .where(eq(schema.threads.rootMessageId, root.id));
    await read();
  });

  test("nothing is learned from it, and a later search doesn't show the step that read it", async () => {
    f = await setup({ rightHand: true });
    await biasOwn();
    const first = await asked(f.owner.id, "o que decidiram no #folha sobre dezembro?");
    await first.use("read_conversation", { channel: "folha" });
    await first.answer("Falaram do orçamento sigiloso.");
    f.provider.calls.length = 0;
    expect((await learnRun(f.context, { orgId: f.org.id, runId: first.run.id })).skipped).toBe("asked_for");

    const later = await asked(f.owner.id, "bom dia, quais tarefas eu tenho?");
    expect((await later.use("search_context", { query: "read_conversation folha" })).content).not.toContain(
      "your earlier step",
    );
    await later.answer("Nenhuma.");
    await learnRun(f.context, { orgId: f.org.id, runId: later.run.id });
    expect(JSON.stringify(f.provider.calls)).toContain("Nenhuma.");
    expect(JSON.stringify(f.provider.calls)).not.toContain("Falaram do orçamento");
  });
});
