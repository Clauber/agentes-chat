import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  addChannelMember,
  agentSearchChannels,
  createAgentRuns,
  createChannel,
  createWikiToolSource,
  getWikiPage,
  insertMessage,
  setWikiFolderAudience,
  type ToolContext,
  type WikiActor,
} from "../src";
import type { RoutineBrief } from "../src/routine-brief";
import { openRoutineRoom } from "../src/routine-room";
import { addMember, type Fixture, setup } from "./fixtures";

/** Who sees a page an agent wrote: never more people than read the conversation, or the routine's report, it came from. */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const person = (userId: string): WikiActor => ({ type: "person", userId });

async function write(ctx: ToolContext, title: string, folder?: string) {
  const tools = await createWikiToolSource({ pubsub: f.pubsub, search: f.context }).tools(ctx);
  const create = tools.find((t) => t.name === "create_wiki_page");
  const done = await create?.execute({ title, body: "Combinado na reunião.", ...(folder ? { folder } : {}) }, ctx);
  expect(done?.isError).toBeUndefined();
}

const contextOf = (run: typeof schema.agentRuns.$inferSelect): ToolContext => ({
  db: f.db,
  orgId: f.org.id,
  agentId: run.agentId,
  runId: run.id,
  channelId: run.channelId,
  threadRootId: run.threadRootId,
  triggerMessageId: run.triggerMessageId,
});

const sees = async (userId: string, slug: string) =>
  getWikiPage(f.db, person(userId), f.org.id, slug).then(
    () => true,
    () => false,
  );

async function asked(channelId: string) {
  const message = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId: f.owner.id },
    body: "@dev salva na wiki o que combinamos",
  });
  const [run] = await f.db.transaction((tx) => createAgentRuns(tx, message, [f.agent.id], "mention"));
  if (!run) throw new Error("no run");
  return contextOf(run);
}

async function fired(reportsTo: string) {
  const [routine] = await f.db
    .insert(schema.routines)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      name: "Ata da semana",
      prompt: "Resuma o canal numa página da wiki.",
      target: { type: "channel", channelId: reportsTo },
      triggerType: "schedule",
      createdByUserId: f.owner.id,
    })
    .returning();
  if (!routine) throw new Error("no routine");
  const room = await openRoutineRoom(f.db, f.org.id, f.agent.id, routine.id);
  const [firing] = await f.db
    .insert(schema.routineRuns)
    .values({ orgId: f.org.id, routineId: routine.id, at: new Date(), trigger: "schedule", status: "started" })
    .returning();
  if (!firing) throw new Error("no firing");
  const routineBrief: RoutineBrief = {
    routineId: routine.id,
    routineRunId: firing.id,
    name: routine.name,
    creatorUserId: f.owner.id,
    deliverTo: { channelId: reportsTo, threadId: null },
    access: "act",
    report: "when_new",
    trigger: "schedule",
    dueAt: new Date().toISOString(),
  };
  const message = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: room.id,
    author: { type: "person", userId: f.owner.id },
    body: routine.prompt,
    meta: { routineBrief, background: true },
  });
  const [run] = await f.db.transaction((tx) =>
    createAgentRuns(tx, message, [f.agent.id], "mention", { background: true }),
  );
  if (!run) throw new Error("no run");
  return contextOf(run);
}

async function rooms() {
  f = await setup({ wikiTools: true });
  const ana = await addMember(f.db, f.org.id, "member", "ana");
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const board = await createChannel(f.db, f.owner.id, f.org.id, { name: "socios", visibility: "private" });
  await addChannelMember(f.db, f.owner.id, f.org.id, board.id, { agentId: f.agent.id });
  await addChannelMember(f.db, f.owner.id, f.org.id, board.id, { userId: ana.id });
  return { ana, bia, board };
}

describe("who sees a page an agent wrote", () => {
  test("asked for in an open channel, everyone; in a private one, the people there", async () => {
    const { ana, bia, board } = await rooms();
    await write(await asked(f.general.id), "Aberta");
    await write(await asked(board.id), "Fechada");
    expect([await sees(ana.id, "aberta"), await sees(bia.id, "aberta")]).toEqual([true, true]);
    expect([await sees(ana.id, "fechada"), await sees(bia.id, "fechada")]).toEqual([true, false]);
  });

  test("in a limited folder, only who is in it, wherever it was asked for", async () => {
    const { ana, bia } = await rooms();
    const deps = { db: f.db, pubsub: f.pubsub, search: f.context };
    const partners = { roleIds: [], userIds: [f.owner.id, ana.id] };
    await setWikiFolderAudience(deps, f.owner.id, f.org.id, "Financeiro", partners, null);
    await write(await asked(f.general.id), "Margens", "Financeiro");
    expect([await sees(ana.id, "margens"), await sees(bia.id, "margens")]).toEqual([true, false]);
  });

  test("written by a routine that reports to a private channel, the people there; to an open one, everyone", async () => {
    const { ana, bia, board } = await rooms();
    const ctx = await fired(board.id);
    expect(await agentSearchChannels(f.db, f.org.id, f.agent.id, ctx.channelId, ctx.runId)).toContain(board.id);
    await write(ctx, "Ata");
    expect([await sees(ana.id, "ata"), await sees(bia.id, "ata")]).toEqual([true, false]);
    await write(await fired(f.general.id), "Notas");
    expect(await sees(bia.id, "notas")).toBe(true);
  });
});
