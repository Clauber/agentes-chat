import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { systemText } from "@agenteschat/providers";
import {
  addChannelMember,
  appendSourceToWiki,
  createAgentRuns,
  createChannel,
  createPageFromSource,
  createWikiPage,
  createWikiToolSource,
  deleteMessage,
  drainOutbox,
  editMessage,
  getWikiPage,
  insertMessage,
  postPersonMessage,
  removeChannelMember,
  retrieveWikiForRun,
  setWikiPageAudience,
  setWikiPageReplaced,
  type ToolContext,
  updateWikiPage,
  type WikiActor,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/** Which source answers: the page in force, every source that disagrees, and none its reader may not open. */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const person = (userId: string): WikiActor => ({ type: "person", userId });
const deps = () => ({ db: f.db, pubsub: f.pubsub, search: f.context });
const code = (e: unknown) => (e as { code?: string }).code;
const QUESTION = "qual o prazo de entrega combinado?";

const page = (title: string, body: string) =>
  createWikiPage(deps(), person(f.owner.id), f.org.id, { title, body, folder: "Atas" });
const replace = (ref: string, by: string | null, part?: string) =>
  setWikiPageReplaced(deps(), person(f.owner.id), f.org.id, ref, { by, part });

async function asked(channelId: string, body = QUESTION, userId = f.owner.id): Promise<ToolContext> {
  const message = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId },
    body: `@dev ${body}`,
  });
  const [run] = await f.db.transaction((tx) => createAgentRuns(tx, message, [f.agent.id], "mention"));
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: run.agentId,
    runId: run.id,
    channelId: run.channelId,
    threadRootId: run.threadRootId,
    triggerMessageId: run.triggerMessageId,
  };
}

async function read(text = QUESTION, userId = f.owner.id, channelId: string | null = f.general.id) {
  // What was written is searched once its index job ran.
  await drainOutbox(f.db, f.handlers);
  const found = await retrieveWikiForRun(deps(), {
    orgId: f.org.id,
    text,
    reader: async () => ({ type: "agent", agentId: f.agent.id, requestedByUserId: userId, channelId }),
  });
  return found.text;
}

async function tool(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const tools = await createWikiToolSource({ pubsub: f.pubsub, search: f.context }).tools(ctx);
  const done = await tools.find((t) => t.name === name)?.execute(input, ctx);
  if (!done) throw new Error(`${name} missing`);
  return done;
}

async function twoMinutes() {
  f = await setup({ wikiTools: true });
  await page("Ata de 05/12", "O prazo de entrega combinado é de 15 dias.");
  await page("Ata de 12/12", "O prazo de entrega combinado é de 30 dias.");
}

describe("two pages that disagree", () => {
  test("once a person says which one holds, only that one answers, everywhere an agent reads", async () => {
    await twoMinutes();
    const both = await read();
    expect([both.includes("15 dias"), both.includes("30 dias")]).toEqual([true, true]);

    const ctx = await asked(f.general.id, "vale a ata de 12/12");
    const marked = await tool(ctx, "update_wiki_page", { page: "Ata de 05/12", mode: "replaced", by: "Ata de 12/12" });
    expect(marked.isError).toBeUndefined();

    const now = await read();
    expect(now).toContain("30 dias");
    expect(now).not.toContain("15 dias");
    expect(now).toContain("NOT IN FORCE");
    expect(now.indexOf("30 dias")).toBeLessThan(now.indexOf("NOT IN FORCE"));

    for (const [name, input] of [
      ["search_wiki", { query: "prazo de entrega" }],
      ["read_wiki_page", { page: "Ata de 05/12" }],
    ] as const) {
      const said = String((await tool(ctx, name, input)).content);
      expect(said).toMatch(/NOT IN FORCE.+slug ata-de-12-12/);
    }
  });

  test("naming the old page still opens it, with the note and the page that holds", async () => {
    await twoMinutes();
    await replace("Ata de 05/12", "Ata de 12/12");
    const named = await read("o que dizia a [[Ata de 05/12]]?");
    expect(named).toContain("15 dias");
    expect(named).toContain("NOT IN FORCE");
    expect(named).toContain("30 dias");
  });

  test("a page some of its readers can't open never holds over it, so its title isn't told to them", async () => {
    await twoMinutes();
    const only = (ref: string) =>
      setWikiPageAudience(deps(), f.owner.id, f.org.id, ref, { roleIds: [], userIds: [f.owner.id] });
    await only("Ata de 12/12");
    expect(await replace("Ata de 05/12", "Ata de 12/12").then(() => null, code)).toBe("wiki.replaced_by_limited");
    const said = await getWikiPage(f.db, person(f.owner.id), f.org.id, "Ata de 05/12");
    expect(said.body).not.toContain("[!replaced]");
    // The same people on both: nobody is told of what they can't open.
    await only("Ata de 05/12");
    expect((await replace("Ata de 05/12", "Ata de 12/12")).body).toContain("[!replaced]");
  });

  test("the other way round, and back in force: never two pages that replaced each other", async () => {
    await twoMinutes();
    await replace("Ata de 05/12", "Ata de 12/12");
    await replace("Ata de 12/12", "Ata de 05/12");
    const flipped = await read();
    expect([flipped.includes("15 dias"), flipped.includes("30 dias")]).toEqual([true, false]);
    await replace("Ata de 12/12", null);
    const open = await read();
    expect([open.includes("15 dias"), open.includes("30 dias"), open.includes("NOT IN FORCE")]).toEqual([
      true,
      true,
      false,
    ]);
    expect(
      await replace("Ata de 05/12", "Ata de 05/12").then(
        () => null,
        (e) => code(e),
      ),
    ).toBe("wiki.replaced_by_itself");
  });

  test("one part only: the rest of the page still answers", async () => {
    f = await setup({ wikiTools: true });
    await page("Contrato", "# Contrato\n\n## Prazo de entrega\nSão 15 dias.\n\n## Multa\nA multa é de 2%.");
    await page("Ata de 12/12", "O prazo de entrega passou a 30 dias.");
    await replace("Contrato", "Ata de 12/12", "Prazo de entrega");
    const { body } = await getWikiPage(f.db, person(f.owner.id), f.org.id, "contrato");
    expect(body.indexOf("[!replaced] Prazo de entrega")).toBeGreaterThan(body.indexOf("## Prazo de entrega"));
    expect(body.indexOf("[!replaced] Prazo de entrega")).toBeLessThan(body.indexOf("São 15 dias"));
    const found = await read("qual a multa do contrato?");
    expect(found).toContain("A multa é de 2%.");
    expect(found).toMatch(/Prazo de entrega.+no longer in force/);
    expect(found).toContain("30 dias");
  });

  test("a page replaced twice leads to the last one", async () => {
    await twoMinutes();
    await page("Ata de 19/12", "Fechamos em 45 dias.");
    await replace("Ata de 05/12", "Ata de 12/12");
    await replace("Ata de 12/12", "Ata de 19/12");
    const ctx = await asked(f.general.id);
    expect(String((await tool(ctx, "read_wiki_page", { page: "Ata de 05/12" })).content)).toContain(
      "(slug ata-de-19-12) replaced",
    );
    expect(await read()).toContain("45 dias");
  });

  test("the page that holds is never named to someone who can't see it", async () => {
    await twoMinutes();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await replace("Ata de 05/12", "Ata de 12/12");
    const { id } = await getWikiPage(f.db, person(f.owner.id), f.org.id, "ata-de-12-12");
    await setWikiPageAudience(deps(), f.owner.id, f.org.id, id, { roleIds: [], userIds: [f.owner.id] });
    const found = await read(QUESTION, bia.id);
    expect(found).toContain("another page, which can't be read here");
    expect(found).not.toContain("30 dias");
  });
});

describe("a page and a channel that disagree", () => {
  const prompt = () => systemText(f.provider.calls.at(-1)?.request.system ?? "");
  const say = (channelId: string, body: string, userId = f.owner.id) =>
    postPersonMessage({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, channelId, { body });

  test("the agent reads both, each with its source, and never a private channel's message elsewhere", async () => {
    f = await setup({ wikiTools: true, contextTools: true });
    const board = await createChannel(f.db, f.owner.id, f.org.id, { name: "socios", visibility: "private" });
    await addChannelMember(f.db, f.owner.id, f.org.id, board.id, { agentId: f.agent.id });
    const sales = await createChannel(f.db, f.owner.id, f.org.id, { name: "vendas" });
    await addChannelMember(f.db, f.owner.id, f.org.id, sales.id, { agentId: f.agent.id });
    await page("Entregas", "O prazo de entrega combinado é de 15 dias.");
    const open = await say(sales.id, "O prazo de entrega combinado com o cliente agora é de 30 dias");
    await say(board.id, "O prazo de entrega combinado de verdade é de 90 dias");
    await drainOutbox(f.db, f.handlers);

    await say(f.general.id, `@dev ${QUESTION}`);
    await drainOutbox(f.db, f.handlers);
    const here = prompt();
    expect(here).toContain("[[Entregas]]");
    expect(here).toContain("15 dias");
    expect(here).toContain("agora é de 30 dias");
    expect(here).toContain(open.id);
    expect(here).toContain("vendas");
    expect(here).not.toContain("90 dias");
  });

  test("a message edited since is read as it says now, and a deleted one is no source any more", async () => {
    f = await setup({ wikiTools: true, contextTools: true });
    const sales = await createChannel(f.db, f.owner.id, f.org.id, { name: "vendas" });
    await addChannelMember(f.db, f.owner.id, f.org.id, sales.id, { agentId: f.agent.id });
    await page("Entregas", "O prazo de entrega combinado é de 15 dias.");
    const said = await say(sales.id, "O prazo de entrega combinado com o cliente agora é de 30 dias");
    const saved = await createPageFromSource(deps(), f.owner.id, f.org.id, {
      source: { kind: "message", channelId: sales.id, messageId: said.id },
      title: "Prazo do cliente",
    });
    await drainOutbox(f.db, f.handlers);
    const ask = async () => {
      await say(f.general.id, `@dev ${QUESTION}`);
      await drainOutbox(f.db, f.handlers);
      const [, block = ""] = prompt().split("## Said in channels about this");
      return block;
    };
    const change = { db: f.db, pubsub: f.pubsub };
    await editMessage(change, f.owner.id, f.org.id, said.id, {
      body: "O prazo de entrega combinado com o cliente é de 45 dias",
    });
    const edited = await ask();
    expect(edited).toContain("45 dias");
    expect(edited).not.toContain("agora é de 30 dias");

    await deleteMessage(change, f.owner.id, f.org.id, said.id);
    expect(await ask()).not.toContain("45 dias");
    // What was saved to the wiki is the page's own text by then: only editing the page changes it.
    expect((await getWikiPage(f.db, person(f.owner.id), f.org.id, saved.slug)).body).toContain("30 dias");
  });
});

describe("what a private channel says, in the wiki", () => {
  async function board() {
    f = await setup({ wikiTools: true });
    const ana = await addMember(f.db, f.org.id, "member", "ana");
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await f.db.update(schema.agents).set({ ownerUserId: ana.id }).where(eq(schema.agents.id, f.agent.id));
    const room = await createChannel(f.db, ana.id, f.org.id, { name: "socios", visibility: "private" });
    await addChannelMember(f.db, ana.id, f.org.id, room.id, { agentId: f.agent.id });
    const caio = await addMember(f.db, f.org.id, "member", "caio");
    await addChannelMember(f.db, ana.id, f.org.id, room.id, { userId: caio.id });
    const message = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: room.id,
      author: { type: "person", userId: ana.id },
      body: "O prazo de entrega combinado com o cliente é de 90 dias.",
    });
    return { ana, bia, caio, room, source: { kind: "message", channelId: room.id, messageId: message.id } as const };
  }
  const sees = (userId: string, slug: string) =>
    getWikiPage(f.db, person(userId), f.org.id, slug).then(
      () => true,
      () => false,
    );

  test("a page saved from it is for the people there, and stops being for who leaves", async () => {
    const { ana, bia, caio, room, source } = await board();
    const saved = await createPageFromSource(deps(), ana.id, f.org.id, { source, title: "Prazo do cliente" });
    expect([await sees(ana.id, saved.slug), await sees(caio.id, saved.slug), await sees(bia.id, saved.slug)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(await read(QUESTION, bia.id, null)).not.toContain("90 dias");
    expect(await read(QUESTION, caio.id, null)).toContain("90 dias");
    // Nor aloud where others read, whoever asks.
    expect(await read(QUESTION, caio.id, f.general.id)).not.toContain("90 dias");

    await removeChannelMember(f.db, ana.id, f.org.id, room.id, { userId: caio.id }, { pubsub: f.pubsub });
    expect(await sees(caio.id, saved.slug)).toBe(false);
    expect(await read(QUESTION, caio.id, null)).not.toContain("90 dias");
    expect((await getWikiPage(f.db, person(ana.id), f.org.id, saved.slug)).audience?.userIds).toEqual([ana.id]);
  });

  test("into a page others read, only after a yes: by a person and by an agent", async () => {
    const { ana, bia, room, source } = await board();
    const open = await page("Entregas", "Prazos de entrega.");
    const append = (wider?: boolean) => appendSourceToWiki(deps(), ana.id, f.org.id, open.slug, { source, wider });
    expect(await append().then(() => null, code)).toBe("wiki.wider_audience");
    const ctx = await asked(room.id, "salva isso na página de entregas", ana.id);
    const input = { page: open.slug, mode: "append", content: "São 90 dias." };
    expect((await tool(ctx, "update_wiki_page", input)).isError).toBe(true);
    expect((await getWikiPage(f.db, person(bia.id), f.org.id, open.slug)).body).not.toContain("90 dias");
    expect((await tool(ctx, "update_wiki_page", { ...input, wider_ok: true })).isError).toBeUndefined();
    await append(true);
    expect((await getWikiPage(f.db, person(bia.id), f.org.id, open.slug)).body).toContain("90 dias");

    // From an open channel, nothing to ask.
    const there = await asked(f.general.id, "anota na página de entregas");
    expect((await tool(there, "update_wiki_page", { ...input, content: "Sem multa." })).isError).toBeUndefined();
  });

  test("who sees it, chosen by a person, is what holds from then on", async () => {
    const { ana, bia, source } = await board();
    const saved = await createPageFromSource(deps(), ana.id, f.org.id, { source, title: "Prazo do cliente" });
    await setWikiPageAudience(deps(), ana.id, f.org.id, saved.id, { roleIds: [], userIds: [ana.id, bia.id] });
    expect(await sees(bia.id, saved.slug)).toBe(true);
    await updateWikiPage(deps(), person(bia.id), f.org.id, saved.slug, {
      baseVersion: saved.version,
      body: "120 dias.",
    });
    expect(await sees(bia.id, saved.slug)).toBe(true);
  });
});
