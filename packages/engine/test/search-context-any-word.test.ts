import { afterEach, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  createContextToolSource,
  drainOutbox,
  insertContextItem,
  insertMessage,
  type ToolContext,
  thinTrigger,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/**
 * `asked`: the request's own words, in the index before the agent searches; it names nobody, so no run of its own
 * starts. `added`: what the person wrote while the run worked.
 */
async function search(query: string, asked?: string, added?: string) {
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId: f.owner.id },
    body: asked ?? "@dev o que ficou combinado?",
  });
  if (asked) await drainOutbox(f.db, f.handlers);
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  if (added) {
    const said = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "person", userId: f.owner.id },
      body: added,
      meta: { steeredRunIds: [run.id] },
    });
    expect(said.meta.steeredRunIds).toEqual([run.id]);
    await drainOutbox(f.db, f.handlers);
  }
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId: f.general.id,
    threadRootId: trigger.id,
    triggerMessageId: trigger.id,
  };
  const tool = (await createContextToolSource(f.context).tools(ctx)).find((t) => t.name === "search_context");
  if (!tool) throw new Error("no search_context");
  return (await tool.execute({ query }, ctx)).content;
}

test("search_context: nothing has every word, so any of them over the floor; one shared word alone finds nothing", async () => {
  f = await setup();
  await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId: f.owner.id },
    body: "a lista de público foi enviada pela conta de anúncios da vitrine",
  });
  await drainOutbox(f.db, f.handlers);
  // Every word: found as before.
  expect(await search("lista enviada conta anúncios")).toContain("pela conta de anúncios");
  // Another inflection ("enviadas", "listas") breaks the all-words match: the retry still finds it.
  expect(await search("listas enviadas conta anúncios")).toContain("pela conta de anúncios");
  // A single word in common is under the floor: still no results.
  expect(await search("conta bancária nova")).toBe("No results.");
});

test("search_context leaves out the request itself: asked again in the same words, it finds what was said before", async () => {
  f = await setup();
  await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId: f.owner.id },
    body: "O orçamento da Horizonte é de R$ 18.400, com 40% na assinatura e o resto no fim.",
  });
  const asked = "No projeto da Horizonte, qual é a data de entrega e o valor da assinatura?";
  const found = await search("Horizonte projeto entrega assinatura", asked);
  expect(found).toContain("R$ 18.400");
  expect(found).not.toContain("qual é a data de entrega");
  // Asked for in a message that came while it worked: that one is its request too.
  const later = await search("Horizonte orçamento valor total", asked, "e o valor total do orçamento da Horizonte?");
  expect(later).toContain("R$ 18.400");
  expect(later).not.toContain("e o valor total");
});

test("search_context's retry by any word: a memory kind's name (in every such item's title) doesn't pass alone", async () => {
  f = await setup();
  await f.db.transaction((tx) =>
    insertContextItem(tx, {
      orgId: f.org.id,
      kind: "decision",
      scopeType: "channel",
      scopeId: f.general.id,
      subject: "office lunch",
      title: "Office lunch",
      content: "Lunch is on Fridays.",
      channelIds: [f.general.id],
      trust: "high",
    }),
  );
  await drainOutbox(f.db, f.handlers);
  expect(await search("decision pricing launch")).toBe("No results.");
  // Words of its own still find it by any of them.
  expect(await search("decision lunch fridays tuesday")).toContain("Lunch is on Fridays.");
});

test("a thin trigger is counted in words in scripts without spaces too", () => {
  const person = (body: string) => thinTrigger({ body, authorType: "person" });
  expect(person("@dev and now?")).toBe(true);
  expect(
    person("@dev 来週のリリース計画について、マーケティングチームと話した内容をもう一度確認してもらえますか"),
  ).toBe(false);
  expect(person("@dev 这个呢")).toBe(true);
});
