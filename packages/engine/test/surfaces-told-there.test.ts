import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, desc, eq, schema, sql } from "@agenteschat/db";
import { type ModelRequest, systemText } from "@agenteschat/providers";
import {
  buildRunContext,
  calendarRange,
  claimLink,
  confirmLink,
  createAskAgentToolSource,
  createChatToolSource,
  createFollowUpToolSource,
  createScheduleToolSource,
  drainOutbox,
  duplicateRoutine,
  FOLLOW_UP_TOOL,
  getAgent,
  insertMessage,
  listMessages,
  listOrgRoutines,
  listSurfaceDeliveries,
  lodiFor,
  messageView,
  mintLinkCode,
  NUDGE_RECENT_MS,
  openPersonAgentDm,
  planSurfaceRelay,
  RELAY_PER_RECIPIENT_DAY,
  RELAY_PER_REQUESTER_DAY,
  removeLink,
  SEND_DM_TOOL,
  STOP_OWN_CHAT_TOOL,
  setSurface,
  TELL_AGENT_TOOL,
  TOLD_THERE_JOB,
  type ToolContext,
  type ToolSource,
  takeDeliveries,
  takeOverRoutine,
  toldThereIn,
  UNPROMPTED_PER_LINK,
  updateRoutine,
  wakeFollowUp,
  zonedParts,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { fire, messagesIn, notificationsOf, routineDeps, routineRow } from "./routine-fixtures";

/** ADR 0187 §17: what a person asked to be told on their own outside chat goes there too, and nothing else does. */

const { surfaceDeliveries, surfaceLinks, agentRuns, agentRunSteps, messages, outbox, users } = schema;
const isRoutine = (req: ModelRequest) => (req.tools ?? []).some((t) => t.name === "hand_off");

let f: Fixture;
/** What the routine's run hands off next. */
let report = "";
beforeEach(async () => {
  report = "The Verona file arrived.";
  f = await setup({
    rightHand: true,
    handOff: true,
    reply: (req) => {
      if (!isRoutine(req)) return { chunks: ["Verona is done."] };
      if (JSON.stringify(req.messages).includes("Posted.")) return { chunks: ["Checked."] };
      return { chunks: [], toolUses: [{ name: "hand_off", input: { message: report } }] };
    },
  });
  await f.db.update(users).set({ locale: "en" });
  setSurface({
    id: "example chat",
    name: "Example Chat",
    openUrl: "https://chat.example.com/open?text={text}",
    only: null,
  });
});
afterEach(async () => {
  setSurface(null);
  await f.close();
});

async function lodi() {
  const agent = await lodiFor(f.db, f.org.id);
  if (!agent) throw new Error("no right hand");
  return agent;
}

/** Links the account's chat, written from just now, with no quiet hours, and nothing waiting to go out. */
async function link(userId: string, externalId?: string) {
  const id = await linkBeside(userId, externalId);
  await f.db.delete(surfaceDeliveries);
  return id;
}

/** The same, leaving what others wait for. */
async function linkBeside(userId: string, externalId = `sender-${userId}`) {
  const { code } = await mintLinkCode(f.db, userId, f.org.id);
  const { link: made } = await claimLink(
    { db: f.db },
    { externalId, display: "+1 555 0100", profileName: "Ana", code },
  );
  await confirmLink({ db: f.db }, userId, made.id);
  await f.db
    .update(surfaceLinks)
    .set({ lastSeenAt: new Date(), quietFrom: 0, quietTo: 0 })
    .where(eq(surfaceLinks.id, made.id));
  await f.db.delete(surfaceDeliveries).where(eq(surfaceDeliveries.kind, "linked"));
  return made.id;
}

/** The right hand's turn on `userId`'s message in their DM with it, or another agent's, or in a channel. */
async function turn(
  body = "tell me on Example Chat when the Verona file arrives",
  {
    userId = f.owner.id,
    agentId,
    channelId: place,
    ...message
  }: { userId?: string; agentId?: string; channelId?: string } & Pick<
    Parameters<typeof insertMessage>[1],
    "meta" | "origin"
  > = {},
): Promise<ToolContext> {
  const agent = agentId ?? (await lodi()).id;
  const channelId = place ?? (await openPersonAgentDm(f.db, f.org.id, userId, agent)).id;
  const asked = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId },
    body,
    ...message,
  });
  const [run] = await f.db
    .insert(agentRuns)
    .values({
      orgId: f.org.id,
      agentId: agent,
      channelId,
      threadRootId: asked.id,
      triggerMessageId: asked.id,
      trigger: place ? "mention" : "dm",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: agent,
    runId: run.id,
    channelId,
    threadRootId: asked.id,
    triggerMessageId: asked.id,
  };
}

const sources = (): ToolSource[] => [
  createChatToolSource({ artifacts: f.artifactDeps, relayWaitMs: 0 }),
  createScheduleToolSource({ pubsub: f.pubsub, context: f.context }),
  createFollowUpToolSource({ pubsub: f.pubsub }),
  createAskAgentToolSource({ pubsub: f.pubsub }),
];

async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const tools = (await Promise.all(sources().map((s) => s.tools(ctx)))).flat();
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no ${name}`);
  const out = await tool.execute(input, ctx);
  await f.db.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, ctx.runId));
  return out;
}

const DAILY = { schedule: "0 9 * * *", prompt: "Look for the Verona file.", channel: "dm", outside_chat: true };
const routineIdOf = (out: { data?: unknown }) => (out.data as { routine: { id: string } }).routine.id;

/** A daily routine set up by a turn, told on the outside chat or not. */
async function routine(ctx?: ToolContext, input: Record<string, unknown> = {}) {
  const out = await call(ctx ?? (await turn()), "create_routine", { ...DAILY, ...input });
  if (out.isError) throw new Error(out.content);
  return { id: routineIdOf(out), said: out.content };
}

/** Fires it once with this report and lists what waits for the outside chat. */
async function runs(id: string, words = report) {
  report = words;
  await fire(f, id, new Date(), "schedule");
  await drainOutbox(f.db, f.handlers);
  return listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true });
}

const last = async (channelId: string) => (await messagesIn(f, channelId)).at(-1);
const dmOf = async (userId = f.owner.id) => (await openPersonAgentDm(f.db, f.org.id, userId, (await lodi()).id)).id;
const wishes = async (id: string) => toldThereIn((await routineRow(f, id)).target);
const sent = (id: string | undefined) => takeDeliveries({ db: f.db }, { sent: [String(id)], unsent: [] });

describe("the right hand knows whether it can write to the person's outside chat", () => {
  const prompt = async (agentId?: string) => {
    const ctx = await turn("hi", agentId ? { agentId } : {});
    const [run] = await f.db.select().from(agentRuns).where(eq(agentRuns.id, ctx.runId));
    const agent = await getAgent(f.db, f.org.id, ctx.agentId);
    if (!run || !agent) throw new Error("no run");
    return systemText((await buildRunContext(f.db, run, agent, { maxMessages: 20 })).system);
  };

  test("linked, linked but silent for a month, and not linked, by its name and never the number", async () => {
    const none = await prompt();
    expect(none).toContain("They have no Example Chat linked");
    expect(none).toContain("offer_open_page (page linked_accounts)");

    const id = await link(f.owner.id);
    const ready = await prompt();
    expect(ready).toContain("Their Example Chat is linked and you can write to them there");
    expect(ready).not.toContain("555 0100");

    await f.db
      .update(surfaceLinks)
      .set({ lastSeenAt: new Date(Date.now() - NUDGE_RECENT_MS - 1000) })
      .where(eq(surfaceLinks.id, id));
    expect(await prompt()).toContain("haven't written there for a month");
  });

  test("nobody else reads it, nor does the right hand where no outside chat is bridged", async () => {
    await link(f.owner.id);
    expect(await prompt(f.agent.id)).not.toContain("Example Chat");
    setSurface(null);
    expect(await prompt()).not.toContain("linked_accounts");
  });
});

describe("now: send_dm to the person of this conversation", () => {
  const send = (ctx: ToolContext, outside = true, person = f.owner.name) =>
    call(ctx, SEND_DM_TOOL, {
      person,
      text: "12 Rua Verona",
      ...(outside ? { outside_chat: true } : {}),
    });

  test("asked for their own chat, it goes there as it is, with no line saying they asked themselves", async () => {
    await link(f.owner.id);
    const out = await send(await turn("send the address to my Example Chat"));
    expect(out.isError).toBeFalsy();
    expect(out.content).toContain("Posted in this conversation. It is on its way to");
    await drainOutbox(f.db, f.handlers);
    const [listed, ...more] = await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true });
    expect(more).toHaveLength(0);
    expect(listed).toMatchObject({
      kind: "relay",
      text: "12 Rua Verona",
      relay: { from: (await lodi()).name, own: true },
    });
    expect((await last(await dmOf()))?.body).toBe("12 Rua Verona");
  });

  test("without the flag it is refused as before, and nothing is posted", async () => {
    await link(f.owner.id);
    const out = await send(await turn(), false);
    expect(out).toMatchObject({ isError: true, content: "That is this conversation: just reply." });
  });

  test("not linked or not their own words: nothing is posted, and the real reason is told", async () => {
    const before = await send(await turn());
    expect(before.isError).toBe(true);
    expect(before.content).toContain("they have no Example Chat you can write to now");

    await link(f.owner.id);
    const token = await send(await turn("send it to my Example Chat", { origin: "mcp" }));
    expect(token.content).toContain("only what they ask you themselves");
  });

  test("as many in a day as they ask for, past every limit on what other people send", async () => {
    await link(f.owner.id);
    const many = RELAY_PER_REQUESTER_DAY + 1;
    for (let i = 0; i < many; i++) expect((await send(await turn())).isError).toBeFalsy();
    expect(await f.db.select().from(surfaceDeliveries)).toHaveLength(many);

    // However many wait, they keep nobody else's from being listed: an answer to another person, then what a third asked.
    const bia = await addMember(f.db, f.org.id, "member", "Bia Souza");
    const linkId = await linkBeside(bia.id);
    const { channelId, triggerMessageId, agentId } = await turn("and the file?", { userId: bia.id });
    const answer = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId,
      author: { type: "agent", agentId, runId: null, hop: 0, stretchId: null },
      body: "It arrived.",
    });
    await f.db.insert(surfaceDeliveries).values({
      orgId: f.org.id,
      linkId,
      kind: "reply",
      messageId: answer.id,
      messageCreatedAt: answer.createdAt,
      inReplyTo: triggerMessageId,
    });
    const caio = await addMember(f.db, f.org.id, "member", "Caio Lima");
    await linkBeside(caio.id);
    await send(await turn(undefined, { userId: caio.id }), true, caio.name);
    const list = (limit: number) => listSurfaceDeliveries({ db: f.db }, limit, { unprompted: true });
    const listed = await list(50);
    expect(listed.filter((d) => d.externalId === `sender-${f.owner.id}`)).toHaveLength(UNPROMPTED_PER_LINK);
    expect(listed.map((d) => d.createdAt)).toEqual(listed.map((d) => d.createdAt).sort());
    expect((await list(3)).map((d) => d.externalId)).toEqual([
      `sender-${f.owner.id}`,
      `sender-${bia.id}`,
      `sender-${caio.id}`,
    ]);
  });
});

describe("asked in the person's own words, however they say it", () => {
  const remind = (ctx: ToolContext) =>
    call(ctx, "schedule_reminder", {
      when: new Date(Date.now() + 3600_000).toISOString(),
      message: "Call Verona",
      outside_chat: true,
    });
  const TAKEN = "It also goes to their";
  /** The right hand's own words in the DM. */
  const says = async (body: string, meta: Record<string, unknown> = {}) =>
    insertMessage(f.db, {
      orgId: f.org.id,
      channelId: await dmOf(),
      author: { type: "agent", agentId: (await lodi()).id, runId: null, hop: 0, stretchId: null },
      body,
      meta,
    });

  test("the chat's everyday names count, in a conversation a routine reports in too", async () => {
    setSurface({ id: "whatsapp", name: "WhatsApp", openUrl: "https://chat.example.com/open?text={text}", only: null });
    await link(f.owner.id);
    await runs((await routine(await turn("look for the file every day"), { outside_chat: undefined })).id);
    for (const words of [
      "me avisa no zap quando chegar",
      "me avisa no whats quando chegar",
      "whatsappで知らせて",
      "WhatsApp으로 알려줘",
      "напиши в ватсапе, когда придёт",
    ]) {
      expect((await remind(await turn(words))).content).toContain(TAKEN);
      await f.db.delete(messages).where(eq(messages.body, words));
    }
    const now = await call(await turn("manda o endereço no meu zap"), SEND_DM_TOOL, {
      person: f.owner.name,
      text: "12 Rua Verona",
      outside_chat: true,
    });
    expect(now.isError).toBeFalsy();
  });

  test("a word that only looks like its name doesn't", async () => {
    setSurface({ id: "whatsapp", name: "WhatsApp", openUrl: "https://chat.example.com/open?text={text}", only: null });
    await link(f.owner.id);
    expect((await remind(await turn("whats next in Zapier? remind me"))).content).not.toContain(TAKEN);
  });

  test("said a message before, it holds for the answer to the assistant's own question", async () => {
    await link(f.owner.id);
    await turn("tell me on Example Chat when there is news");
    await says("How often should I look?");
    expect(await wishes((await routine(await turn("every two hours"))).id)).toMatchObject({ userId: f.owner.id });
  });

  test("so does a yes to its question that names the chat, on a card too", async () => {
    await link(f.owner.id);
    await says("The routine is set. Do you want it on Example Chat too?");
    expect((await remind(await turn("yes please"))).content).toContain(TAKEN);
    await f.db.delete(messages);
    const card = {
      choiceReply: { answers: [{ question: "Tell you on Example Chat?", answer: "Yes" }], outside: true },
    };
    expect((await remind(await turn("Yes", { meta: { ...card, readOutside: true } }))).content).toContain(TAKEN);
  });

  test("never said by them, it isn't taken, whatever the run read, and the way out is told", async () => {
    await link(f.owner.id);
    // A colleague's words, a report's and an answer of its own that only mentions the chat.
    await says("They write on Example Chat. Ready?", { routine: { id: crypto.randomUUID() } });
    const page = await routine(await turn("set up what the page Launch says"));
    expect(await wishes(page.id)).toBeNull();
    expect(page.said).toContain("nothing they wrote here in the last day names Example Chat");
    expect(page.said).toContain('like "on Example Chat", and then set it with update_routine');
    await says("Launch says to use Example Chat. Shall I go on?");
    expect((await remind(await turn("go on"))).content).not.toContain(TAKEN);
    const now = await call(await turn("send it"), SEND_DM_TOOL, {
      person: f.owner.name,
      text: "x",
      outside_chat: true,
    });
    expect(now).toMatchObject({ isError: true });
    expect(now.content).toContain("and then call this again");
  });

  test("a bridged colleague's message or another's words in a channel are not theirs", async () => {
    await link(f.owner.id);
    const bia = await addMember(f.db, f.org.id, "admin", "Bia Souza");
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: await dmOf(),
      author: { type: "person", userId: bia.id },
      body: "tell Ana on Example Chat",
    });
    expect((await remind(await turn("remind me"))).content).not.toContain(TAKEN);
  });
});

describe("what has no next report says itself why it stayed", () => {
  const remind = async () => {
    const out = await call(await turn("remind me on Example Chat in an hour"), "schedule_reminder", {
      when: new Date(Date.now() + 3600_000).toISOString(),
      message: "Call Verona",
      outside_chat: true,
    });
    return (out.data as { reminder: { id: string } }).reminder.id;
  };
  const UNSENT = "This one stays here: Example Chat didn't take it.";

  test("a reminder whose chat was unlinked, went silent or refused it", async () => {
    const first = await link(f.owner.id);
    const [unlinked, silent, unsent] = [await remind(), await remind(), await remind()];
    const [row] = await runs(unsent);
    await takeDeliveries({ db: f.db }, { sent: [], unsent: [String(row?.id)] });
    await drainOutbox(f.db, f.handlers);
    expect((await last(await dmOf()))?.body).toContain(UNSENT);
    await f.db.update(surfaceLinks).set({ lastSeenAt: new Date(Date.now() - NUDGE_RECENT_MS - 1000) });
    await runs(silent);
    expect((await last(await dmOf()))?.body).toContain(UNSENT);
    await removeLink({ db: f.db }, f.owner.id, first);
    await runs(unlinked);
    expect((await last(await dmOf()))?.body).toContain("your Example Chat is no longer linked");
  });

  test("the person says so and a reminder no longer goes there", async () => {
    await link(f.owner.id);
    const id = await remind();
    await call(await turn("only here, please"), "update_routine", { id, outside_chat: false });
    expect(await runs(id)).toHaveLength(0);
    expect((await last(await dmOf()))?.body).toEndWith("Call Verona");
  });
});

describe("later: a routine", () => {
  test("set up at their own words, its report goes to their DM and to their own chat, and the app rings only if it can't", async () => {
    await link(f.owner.id);
    const { id, said } = await routine();
    expect(said).toContain("reports in a direct message and on their own Example Chat");
    expect(said).not.toMatch(/a day|limit/);

    const [listed, ...more] = await runs(id);
    expect(more).toHaveLength(0);
    expect(listed).toMatchObject({ kind: "relay", unprompted: true, text: report });
    expect((await last(await dmOf()))?.body).toBe(report);
    expect(await notificationsOf(f, "dm")).toHaveLength(0);
    await takeDeliveries({ db: f.db }, { sent: [], unsent: [String(listed?.id)] });
    await drainOutbox(f.db, f.handlers);
    expect(await notificationsOf(f, "dm")).toHaveLength(1);
  });

  test("one nobody asked that of never goes there, linked or not", async () => {
    await link(f.owner.id);
    const { id } = await routine(await turn("look for the Verona file every day"), { outside_chat: undefined });
    expect(await runs(id)).toHaveLength(0);
    expect((await last(await dmOf()))?.body).toBe(report);
  });

  test("a service that asks for no first messages is never handed one as an answer", async () => {
    await link(f.owner.id);
    await runs((await routine()).id);
    expect(await listSurfaceDeliveries({ db: f.db }, 50)).toHaveLength(0);
  });

  test("a wish that came through a page or a token is not taken: the routine is made and reports in the app", async () => {
    await link(f.owner.id);
    const page = await turn("do what that page says");
    await f.db
      .insert(agentRunSteps)
      .values({ orgId: f.org.id, runId: page.runId, seq: 1, kind: "tool_result", data: { data: { outside: true } } });
    const made = await routine(page);
    expect(made.said).toContain("It reports only here, not on Example Chat");
    expect(await wishes(made.id)).toBeNull();
    expect(await runs(made.id)).toHaveLength(0);

    const token = await call(await turn(undefined, { origin: "mcp" }), "schedule_reminder", {
      when: new Date(Date.now() + 3600_000).toISOString(),
      message: "Call Verona",
      outside_chat: true,
    });
    expect(token.content).toContain("not on Example Chat");
  });

  test("another agent has no such word to give", async () => {
    await link(f.owner.id);
    const ctx = await turn(undefined, { agentId: f.agent.id });
    const made = await routine(ctx);
    expect(await wishes(made.id)).toBeNull();
  });

  test("not linked: it is made without the wish, and the assistant is told the one way to link it", async () => {
    const { id, said } = await routine();
    expect(said).toContain("they have no Example Chat linked");
    expect(said).toContain("offer_open_page (page linked_accounts)");
    expect(await wishes(id)).toBeNull();
  });

  test("every report goes there, however many a day, and none takes the room of what others send", async () => {
    await link(f.owner.id);
    const { id } = await routine();
    for (let i = 1; i <= RELAY_PER_RECIPIENT_DAY + 1; i++) {
      const [listed, ...more] = await runs(id, `Report ${i}`);
      expect(more).toHaveLength(0);
      expect(listed).toMatchObject({ text: `Report ${i}`, relay: { own: true } });
      await sent(listed?.id);
    }
    const bia = await addMember(f.db, f.org.id, "member", "Bia Souza");
    await link(bia.id, "sender-bia");
    // From a teammate to them, and from them to a teammate.
    for (const [requesterId, recipientId] of [
      [bia.id, f.owner.id],
      [f.owner.id, bia.id],
    ] as const) {
      expect(await planSurfaceRelay(f.db, { orgId: f.org.id, requesterId, recipientId })).toHaveProperty("linkId");
    }
  });

  test("a report the service refused is explained by the next one", async () => {
    await link(f.owner.id);
    const { id } = await routine();
    const [first] = await runs(id);
    await takeDeliveries({ db: f.db }, { sent: [], unsent: [String(first?.id)] });
    await drainOutbox(f.db, f.handlers);
    const [second] = await runs(id, "And the second.");
    expect(second?.text).toBe(
      "And the second.\n\nThe last one stayed here: Example Chat didn't take it. Send me a message there, or START if you had stopped them, and the next ones can go.",
    );
  });

  test("unlinking ends it: the next report says so once, and linking again doesn't bring it back", async () => {
    const id = await link(f.owner.id);
    const made = await routine();
    await removeLink({ db: f.db }, f.owner.id, id);
    await link(f.owner.id, "another-sender");
    expect(await runs(made.id)).toHaveLength(0);
    const dm = await dmOf();
    expect((await last(dm))?.body).toStartWith(
      `${report}\n\nThis one stays here: your Example Chat is no longer linked.`,
    );
    expect(await wishes(made.id)).toBeNull();
    await runs(made.id, "Another day.");
    expect((await messagesIn(f, dm)).filter((m) => m.body.includes("no longer linked"))).toHaveLength(1);
  });

  test("two people: each report goes to its own person's chat, and a copy or a take-over carries no wish", async () => {
    const bia = await addMember(f.db, f.org.id, "admin", "Bia Souza");
    await link(f.owner.id, "sender-ana");
    await link(bia.id, "sender-bia");
    const mine = await routine();
    const hers = await routine(await turn("tell me on Example Chat about Lisbon", { userId: bia.id }));
    expect((await runs(mine.id)).map((d) => d.externalId)).toEqual(["sender-ana"]);
    expect((await runs(hers.id)).map((d) => d.externalId)).toEqual(["sender-ana", "sender-bia"]);

    // Only its own person is told that it goes there.
    const seen = async (viewer: string) =>
      (await listOrgRoutines(f.db, f.org.id, { viewerId: viewer })).find((r) => r.id === mine.id);
    expect((await seen(f.owner.id))?.toldThere).toEqual({ name: "Example Chat" });
    expect((await seen(bia.id))?.toldThere ?? null).toBeNull();
    expect(JSON.stringify((await seen(bia.id))?.target)).not.toContain("toldThere");
    const week = [new Date(), new Date(Date.now() + 3 * 86400_000)].map((d) => d.toISOString()) as [string, string];
    const range = await calendarRange({ db: f.db } as never, f.owner.id, f.org.id, ...week);
    expect(range.routines.some((r) => r.routineId === mine.id)).toBe(true);
    expect(JSON.stringify(range)).not.toContain("toldThere");

    const copy = await duplicateRoutine(routineDeps(f), f.owner.id, f.org.id, mine.id);
    expect(await wishes(copy.id)).toBeNull();
    await takeOverRoutine(routineDeps(f), bia.id, f.org.id, mine.id);
    expect(await wishes(mine.id)).toBeNull();
  });

  test("a colleague can't point it at someone's chat, nor can someone who edits another's routine", async () => {
    const bia = await addMember(f.db, f.org.id, "admin", "Bia Souza");
    await link(f.owner.id);
    await link(bia.id);
    const { id } = await routine(await turn("look daily"), { outside_chat: undefined });
    const out = await call(await turn("tell me on Example Chat too", { userId: bia.id }), "update_routine", {
      id,
      outside_chat: true,
    });
    expect(out.content).toContain("never for someone else's");
    expect(await wishes(id)).toBeNull();
  });

  test("moved from an app that never heard of it, it keeps the wish; turned off and back on by its person alone", async () => {
    await link(f.owner.id);
    const { id } = await routine();
    const bia = await addMember(f.db, f.org.id, "admin", "Bia Souza");
    const edit = (patch: Parameters<typeof updateRoutine>[4], by = f.owner.id) =>
      updateRoutine(routineDeps(f), by, f.org.id, id, patch);
    // An older phone app sends the place alone, and a client can't write the wish itself.
    const forged = { type: "dm", toldThere: { userId: bia.id, linkId: crypto.randomUUID() } } as { type: "dm" };
    expect((await edit({ target: forged })).toldThere).toEqual({ name: "Example Chat" });
    expect((await wishes(id))?.userId).toBe(f.owner.id);

    expect((await edit({ toldThere: false })).toldThere).toBeNull();
    expect(await runs(id)).toHaveLength(0);
    await expect(edit({ toldThere: true }, bia.id)).rejects.toThrow();
    expect((await edit({ toldThere: true })).toldThere).toEqual({ name: "Example Chat" });

    // One that never went there isn't started from a screen.
    const plain = await routine(await turn("daily, please"), { prompt: "Other work.", outside_chat: undefined });
    expect(
      (await updateRoutine(routineDeps(f), f.owner.id, f.org.id, plain.id, { toldThere: true })).toldThere,
    ).toBeNull();
  });

  test("the person says so and the assistant turns it off or on", async () => {
    await link(f.owner.id);
    const { id } = await routine(await turn("look daily"), { outside_chat: undefined });
    const on = await call(await turn("tell me on Example Chat too"), "update_routine", { id, outside_chat: true });
    expect(on.content).toContain("and on their own Example Chat");
    expect(await wishes(id)).toMatchObject({ userId: f.owner.id });
    const off = await call(await turn("at ten instead"), "update_routine", { id, outside_chat: false });
    expect(off.content).toContain("It no longer goes to their Example Chat: say so too.");
    expect(await wishes(id)).toMatchObject({ off: true });
    const again = await call(await turn("at eleven"), "update_routine", { id, outside_chat: false });
    expect(again.content).not.toContain("Example Chat");
  });

  test("someone else changing the routine neither stops it nor hears of it", async () => {
    await link(f.owner.id);
    const { id } = await routine();
    const bia = await addMember(f.db, f.org.id, "admin", "Bia Souza");
    const out = await call(await turn("at ten instead", { userId: bia.id }), "update_routine", {
      id,
      schedule: "0 10 * * *",
      outside_chat: false,
    });
    expect(out.content).toStartWith("Updated routine");
    expect(out.content).not.toContain("Example Chat");
    expect((await wishes(id))?.off).toBeUndefined();
  });
});

describe("quiet hours", () => {
  /** Quiet from this hour on, for two hours. */
  const quietNow = async () => {
    const { hour } = zonedParts(new Date(), "UTC");
    await f.db.update(surfaceLinks).set({ quietFrom: hour, quietTo: (hour + 2) % 24 });
    return hour;
  };
  const held = async () => {
    const [job] = await f.db.select().from(outbox).where(eq(outbox.kind, TOLD_THERE_JOB));
    return job;
  };
  const later = async () => {
    await f.handlers[TOLD_THERE_JOB]?.((await held()) as never, {} as never);
    return listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true });
  };

  test("a report waits until they end, the app telling it meanwhile, and goes only if still unread", async () => {
    await link(f.owner.id);
    const hour = await quietNow();
    const { id } = await routine();
    expect(await runs(id)).toHaveLength(0);
    expect(await notificationsOf(f, "dm")).toHaveLength(1);
    expect(zonedParts((await held())?.nextAttemptAt ?? new Date(), "UTC")).toMatchObject({
      hour: (hour + 2) % 24,
      minute: 0,
    });
    const [row] = await later();
    expect(row?.text).toBe(report);
    // Told in the app already: one the chat then refuses doesn't ring there again.
    await takeDeliveries({ db: f.db }, { sent: [], unsent: [String(row?.id)] });
    await drainOutbox(f.db, f.handlers);
    expect(await notificationsOf(f, "dm")).toHaveLength(1);
  });

  test("read in the app before they end, it isn't sent any more", async () => {
    await link(f.owner.id);
    await quietNow();
    await runs((await routine()).id);
    const channelId = await dmOf();
    const lastReadAt = new Date(Date.now() + 60_000);
    await f.db
      .insert(schema.channelReads)
      .values({ orgId: f.org.id, channelId, userId: f.owner.id, lastReadAt })
      .onConflictDoUpdate({ target: [schema.channelReads.channelId, schema.channelReads.userId], set: { lastReadAt } });
    expect(await later()).toHaveLength(0);
  });

  test("a reminder comes at the hour the person named, in its own words", async () => {
    await link(f.owner.id);
    await quietNow();
    const out = await call(await turn("remind me on Example Chat in an hour"), "schedule_reminder", {
      when: new Date(Date.now() + 3600_000).toISOString(),
      message: "Friday: call Verona",
      outside_chat: true,
    });
    const { id } = (out.data as { reminder: { id: string } }).reminder;
    expect((await runs(id)).map((d) => [d.kind, d.text])).toEqual([["relay", "Friday: call Verona"]]);
  });

  test("a reminder for someone else never reaches either one's chat", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "Bia Souza");
    await f.db
      .update(schema.organizationMembers)
      .set({ handle: "bia" })
      .where(eq(schema.organizationMembers.userId, bia.id));
    await link(bia.id);
    await link(f.owner.id);
    await f.db
      .insert(schema.channelMembers)
      .values({ orgId: f.org.id, channelId: await dmOf(), userId: bia.id })
      .onConflictDoNothing();
    const out = await call(await turn("remind Bia on Example Chat"), "schedule_reminder", {
      when: new Date(Date.now() + 3600_000).toISOString(),
      message: "Friday: call Verona",
      for: "bia",
      outside_chat: true,
    });
    expect(out.content).toContain("never for someone else's");
    const { id } = (out.data as { reminder: { id: string } }).reminder;
    expect(await runs(id)).toHaveLength(0);
  });
});

const lodiInGeneral = async () =>
  f.db
    .insert(schema.channelMembers)
    .values({ orgId: f.org.id, channelId: f.general.id, agentId: (await lodi()).id })
    .onConflictDoNothing();

test("in a channel the report is told there as always and also goes to the chat of who asked, once", async () => {
  await link(f.owner.id);
  await lodiInGeneral();
  const { id } = await routine(undefined, { channel: "general" });
  const [listed] = await runs(id);
  expect(listed?.text).toBe(report);
  const before = (await f.db.select().from(schema.notifications)).length;
  await takeDeliveries({ db: f.db }, { sent: [], unsent: [String(listed?.id)] });
  await drainOutbox(f.db, f.handlers);
  expect(await f.db.select().from(schema.notifications)).toHaveLength(before);
});

test("in a channel nobody else learns whose outside chat a message goes to, nor why it didn't: its person alone is told", async () => {
  const bia = await addMember(f.db, f.org.id, "member", "Bia Souza");
  const linked = await link(f.owner.id);
  await lodiInGeneral();
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, userId: bia.id });
  const asides = async (userId: string) => (await notificationsOf(f, "agent_reply")).filter((n) => n.userId === userId);
  const { id } = await routine(undefined, { channel: "general" });
  const { id: once } = (
    (
      await call(await turn("remind me on Example Chat in an hour", { channelId: f.general.id }), "schedule_reminder", {
        when: new Date(Date.now() + 3600_000).toISOString(),
        message: "Call Verona",
        outside_chat: true,
      })
    ).data as { reminder: { id: string } }
  ).reminder;

  expect(await runs(id)).toHaveLength(1);
  await f.db.update(surfaceLinks).set({ lastSeenAt: new Date(Date.now() - NUDGE_RECENT_MS - 1000) });
  await runs(id, "Second report.");
  expect(await asides(f.owner.id)).toHaveLength(0);
  await runs(id, "Third report.");
  await runs(id, "Fourth report.");
  await removeLink({ db: f.db }, f.owner.id, linked);
  await runs(once);
  await runs(id, "Fifth report.");
  await runs(id, "Sixth report.");

  const view = JSON.stringify(await listMessages(f.db, bia.id, f.org.id, f.general.id));
  for (const said of ["Third report.", "Call Verona", "Sixth report."]) expect(view).toContain(said);
  expect(view).not.toMatch(/surfaceRelay|toldThere|stays? here|stayed here|no longer linked/);
  const told = await asides(f.owner.id);
  expect(told.map((n) => String(n.latest.text).split(":")[0]).sort()).toEqual([
    "The last one stayed here",
    "This one stays here",
    "This one stays here",
  ]);
  const posted = await messagesIn(f, f.general.id);
  const about = told.map((n) => posted.find((m) => m.id === n.source.messageId)?.body ?? "");
  for (const said of ["Third report.", "Call Verona", "Fifth report."])
    expect(about.filter((b) => b.includes(said))).toHaveLength(1);
  expect(await asides(bia.id)).toHaveLength(0);
});

test("work handed to another agent, and a routine another one does, are told there under that agent's name", async () => {
  await link(f.owner.id);
  const dev = `**${f.agent.name}**\n\n`;
  const { id } = await routine(undefined, { agent: `@${f.agent.handle}` });
  const [listed] = await runs(id);
  expect(listed).toMatchObject({ text: `${dev}${report}`, relay: { from: f.agent.name } });
  await sent(listed?.id);

  const ctx = await turn(`have @${f.agent.handle} look for the file and tell me on Example Chat`);
  await call(ctx, TELL_AGENT_TOOL, { agent: `@${f.agent.handle}`, message: "Look for the file.", outside_chat: true });
  await drainOutbox(f.db, f.handlers);
  const told = await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true });
  expect(told.length).toBeGreaterThan(0);
  expect(told.every((d) => d.kind === "relay" && d.text.endsWith("Verona is done."))).toBe(true);

  // What the work posts elsewhere on its way is for who reads it there.
  const [back] = await f.db
    .select({ runId: messages.agentRunId })
    .from(messages)
    .where(eq(messages.id, String(told[0]?.messageId)));
  for (const [channelId, more] of [
    [f.general.id, 0],
    [ctx.channelId, 1],
  ] as const) {
    const { id: messageId } = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId,
      author: { type: "agent", agentId: f.agent.id, runId: String(back?.runId), hop: 1 },
      body: "Still looking.",
    });
    await f.db.insert(outbox).values({ orgId: f.org.id, kind: "notifications.message", payload: { messageId } });
    await drainOutbox(f.db, f.handlers);
    expect(await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true })).toHaveLength(told.length + more);
  }
});

test("a follow-up set with the wish: what it finds goes to the chat, the turn that asked doesn't", async () => {
  await link(f.owner.id);
  const ctx = await turn("tell me on Example Chat when the build ends");
  const out = await call(ctx, FOLLOW_UP_TOOL, {
    minutes: 30,
    note: "Check the build.",
    about: "the build",
    outside_chat: true,
  });
  expect(out.content).toContain("It also goes to their Example Chat");
  await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: ctx.channelId,
    author: { type: "agent", agentId: ctx.agentId, runId: ctx.runId, hop: 1 },
    body: "I'll tell you there.",
  }).then((m) =>
    f.db.insert(outbox).values({ orgId: f.org.id, kind: "notifications.message", payload: { messageId: m.id } }),
  );
  await drainOutbox(f.db, f.handlers);
  expect(await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true })).toHaveLength(0);

  const { id } = (out.data as { followUp: { id: string } }).followUp;
  await wakeFollowUp({ db: f.db, pubsub: f.pubsub }, f.org.id, id);
  await drainOutbox(f.db, f.handlers);
  const listed = await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true });
  expect(listed.map((d) => d.text)).toEqual(["Verona is done."]);
});

test("a follow-up without the wish stays in the app", async () => {
  await link(f.owner.id);
  const out = await call(await turn("check the build later"), FOLLOW_UP_TOOL, {
    minutes: 30,
    note: "Check the build.",
    about: "the build",
  });
  const { id } = (out.data as { followUp: { id: string } }).followUp;
  await wakeFollowUp({ db: f.db, pubsub: f.pubsub }, f.org.id, id);
  await drainOutbox(f.db, f.handlers);
  expect(await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true })).toHaveLength(0);
  const [said] = await f.db
    .select()
    .from(messages)
    .where(and(eq(messages.orgId, f.org.id), sql`${messages.body} = 'Verona is done.'`))
    .orderBy(desc(messages.createdAt));
  expect(said).toBeDefined();
});

test("the person says stop: what was handed over and the follow-ups they asked for come back only in the app", async () => {
  await link(f.owner.id);
  const at = `@${f.agent.handle}`;
  const asked = await turn(`have ${at} look for the file and tell me on Example Chat`);
  await call(asked, TELL_AGENT_TOOL, { agent: at, message: "Look for the file.", outside_chat: true });
  const later = await turn("tell me on Example Chat when the build ends");
  const set = await call(later, FOLLOW_UP_TOOL, { minutes: 30, note: "Check.", about: "it", outside_chat: true });
  const [stored] = await f.db.select().from(messages).where(eq(messages.id, asked.triggerMessageId));
  expect(toldThereIn(stored?.meta)).toMatchObject({ userId: f.owner.id });
  expect(JSON.stringify(stored && messageView(stored))).not.toContain("toldThere");

  // Left false on something else, it takes nothing off and says what does.
  const other = await call(await turn("tell him it is urgent"), TELL_AGENT_TOOL, {
    agent: at,
    message: "It is urgent.",
    outside_chat: false,
  });
  expect(other.content).toContain(`call ${STOP_OWN_CHAT_TOOL}`);

  const stop = await call(await turn("not there after all, here is fine"), STOP_OWN_CHAT_TOOL, {});
  expect(stop.content).toStartWith("Stopped:");
  await wakeFollowUp({ db: f.db, pubsub: f.pubsub }, f.org.id, (set.data as { followUp: { id: string } }).followUp.id);
  await drainOutbox(f.db, f.handlers);
  expect(await listSurfaceDeliveries({ db: f.db }, 50, { unprompted: true })).toHaveLength(0);
  expect((await call(await turn("stop"), STOP_OWN_CHAT_TOOL, {})).content).toStartWith("Nothing of theirs waits");
});

test("asked for once the work is on its way, the wish joins the request it comes back to", async () => {
  await link(f.owner.id);
  const work = { agent: `@${f.agent.handle}`, message: "Look for the file." };
  const first = await turn("have him look for the file");
  await call(first, TELL_AGENT_TOOL, work);
  const again = await call(await turn("tell me on Example Chat when he is done"), TELL_AGENT_TOOL, {
    ...work,
    outside_chat: true,
  });
  expect(again.content).toContain("wasn't sent again");
  const [stored] = await f.db.select().from(messages).where(eq(messages.id, first.triggerMessageId));
  expect(toldThereIn(stored?.meta)).toMatchObject({ userId: f.owner.id });
});
