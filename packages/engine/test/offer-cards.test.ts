import { afterEach, describe, expect, test } from "bun:test";
import { and, asc, eq, isNull, schema } from "@agenteschat/db";
import {
  cancelRun,
  createJobHandlers,
  createSetupToolSource,
  drainOutbox,
  executeToolForRun,
  listDms,
  listenForRunCancels,
  openPersonAgentDm,
  postPersonMessage,
  RIGHT_HAND,
  type ToolContext,
} from "../src";
import { proposeCalendarEvent } from "../src/calendar";
import { handedBackTo } from "../src/consultations";
import { heldOffers, OFFER_CARD_JOB } from "../src/held-offers";
import { insertReplyWithOffers, OFFER_HOLD_MS, postOffer } from "../src/offer-cards";
import { transitionRun } from "../src/runs";
import { answer, consultationHelpers, consultReply, lastText } from "./consultation-fixtures";
import { computerAgent, post, scriptedComputerBrain, statusOf } from "./engine-brains-fixtures";
import { type Fixture, setup } from "./fixtures";

// A card that only offers a step stands right under the reply that speaks of it (`offer-cards.ts`).

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const open = (page: string, why?: string) => ({ name: "offer_open_page", input: { page, ...(why ? { why } : {}) } });
type Turn = { chunks: string[]; toolUses?: ReturnType<typeof open>[] };

/** The right hand answers `turns`, one a model call, to one message in its DM with the owner. */
async function talk(turns: Turn[], say = "where do I change the sounds?") {
  let n = 0;
  f = await setup({
    rightHand: true,
    askUser: true,
    toolSources: [createSetupToolSource({})],
    reply: () => turns[n++] ?? { chunks: ["ok"] },
  });
  const [lodi] = await f.db.select().from(schema.agents).where(eq(schema.agents.builtin, RIGHT_HAND));
  if (!lodi) throw new Error("no right hand");
  await f.db
    .update(schema.agents)
    .set({ credentialId: f.credential.id, model: "claude-sonnet-5-5" })
    .where(eq(schema.agents.id, lodi.id));
  const dm = await openPersonAgentDm(f.db, f.org.id, f.owner.id, lodi.id);
  const heard: string[] = [];
  f.pubsub.subscribe(`channel:${dm.id}`, (e) => {
    const event = e as { type: string; message?: { body: string; author: { type: string } } };
    if (event.type === "message.created" && event.message?.author.type === "agent") heard.push(event.message.body);
  });
  const asked = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dm.id, { body: say });
  await drainOutbox(f.db, f.handlers);
  return { lodi, dm, asked, heard };
}

/** What the agents posted in a conversation, as people read it. */
const shown = async (channelId: string) =>
  (
    await f.db
      .select()
      .from(schema.messages)
      .where(and(eq(schema.messages.channelId, channelId), eq(schema.messages.authorType, "agent")))
      .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
  ).filter((m) => !m.meta.notice);

const kinds = (list: Awaited<ReturnType<typeof shown>>) =>
  list.map((m) => (m.meta.actionCard as { params?: { page?: string } } | undefined)?.params?.page ?? m.body);

/** @dev's run on the owner's message in #general, set to work by hand: what a tool call finds. */
async function working(status: "running" | "queued" = "running") {
  f = await setup();
  const asked = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@dev help me",
  });
  const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, asked.id));
  if (!run) throw new Error("no run");
  await f.db.delete(schema.outbox).where(eq(schema.outbox.orgId, f.org.id));
  if (status === "running") await transitionRun(f.db, run.id, "queued", "running");
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId: run.channelId,
    threadRootId: run.threadRootId,
    triggerMessageId: run.triggerMessageId,
  };
  const offer = (page: string) =>
    postOffer(
      { pubsub: f.pubsub },
      ctx,
      { channelId: f.general.id, threadId: null },
      {
        body: `Open ${page}`,
        meta: { actionCard: { kind: "open_page", forUserId: f.owner.id, params: { page, why: "" } } },
      },
    );
  const reply = (body: string, threadId: string | null = null, createdAt?: Date) =>
    f.db.transaction((tx) =>
      insertReplyWithOffers(tx, {
        orgId: f.org.id,
        channelId: f.general.id,
        threadId,
        author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1 },
        body,
        ...(createdAt ? { createdAt } : {}),
      }),
    );
  return { run, ctx, offer, reply };
}
const later = (ms: number) => drainOutbox(f.db, f.handlers, { now: new Date(Date.now() + ms) });

describe("in a conversation", () => {
  test("the cards stand right under the reply, in the order they were offered, and people hear only the reply", async () => {
    const { dm, heard } = await talk([
      { chunks: [], toolUses: [open("appearance"), open("notifications")] },
      { chunks: ["Sounds are in Appearance, alerts in Notifications."] },
    ]);
    const list = await shown(dm.id);
    expect(kinds(list)).toEqual(["Sounds are in Appearance, alerts in Notifications.", "appearance", "notifications"]);
    expect(list.map((m) => m.meta.mediaAfter)).toEqual([undefined, list[0]?.id, list[0]?.id]);
    expect(heard).toEqual(list.map((m) => m.body));
    const [row] = await listDms(f.db, f.owner.id, f.org.id, dm.id);
    expect(row?.lastMessage?.body).toBe("Sounds are in Appearance, alerts in Notifications.");
    expect(row?.unread).toBe(1);
    const told = await f.db.select().from(schema.notifications).where(eq(schema.notifications.userId, f.owner.id));
    expect(told.map((n) => (n.latest as { text?: string }).text)).toEqual([
      "Sounds are in Appearance, alerts in Notifications.",
    ]);
  });

  test("the agent hears that the card goes under its next message", async () => {
    await talk([{ chunks: [], toolUses: [open("appearance")] }, { chunks: ["In Appearance."] }]);
    const results = JSON.stringify(f.provider.calls.at(-1)?.request.messages);
    expect(results).toContain("The card goes right under your next message");
  });

  test("a run that fails after offering still gives its card", async () => {
    const { dm } = await talk([
      { chunks: [], toolUses: [open("appearance")] },
      { chunks: [], failMidStream: { error: "bad request", retryable: false, inputTokens: null } } as Turn,
    ]);
    expect(kinds(await shown(dm.id))).not.toContain("appearance");
    await later(3000);
    expect(kinds(await shown(dm.id))).toContain("appearance");
  });

  test("a question it stops on comes last, under the card and the words that lead to it", async () => {
    const { dm } = await talk([
      { chunks: [], toolUses: [open("appearance")] },
      {
        chunks: ["Here is where sounds live."],
        toolUses: [
          {
            name: "ask_user",
            input: {
              question: "Which sound?",
              choices: ["Bell", "Pop"],
              why: "I set the sound you hear for new messages, so I need to know which one you like.",
            },
          },
        ],
      } as unknown as Turn,
    ]);
    const list = kinds(await shown(dm.id));
    expect(list.slice(0, 2)).toEqual(["Here is where sounds live.", "appearance"]);
    expect(list.at(-1)).toContain("Which sound?");
    expect(list).toHaveLength(3);
  });
});

describe("a run at work", () => {
  test("a minute without a reply: the card comes by itself, once, as news; the reply after it stays below", async () => {
    const { offer, reply } = await working();
    expect((await offer("appearance")).messageId).toBeNull();
    await later(OFFER_HOLD_MS - 5000);
    expect(await shown(f.general.id)).toEqual([]);
    await later(OFFER_HOLD_MS + 1000);
    await later(OFFER_HOLD_MS + 5000);
    const list = await shown(f.general.id);
    expect(kinds(list)).toEqual(["appearance"]);
    expect(list[0]?.meta.mediaAfter).toBeUndefined();
    await reply("Here it is.");
    expect(kinds(await shown(f.general.id))).toEqual(["appearance", "Here it is."]);
  });

  test("stopped by a person: every card it offered comes, in order, once", async () => {
    const { run, offer } = await working();
    await offer("appearance");
    await offer("notifications");
    await cancelRun({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, run.id);
    await later(3000);
    await later(OFFER_HOLD_MS + 1000);
    expect(kinds((await shown(f.general.id)).filter((m) => m.meta.actionCard))).toEqual([
      "appearance",
      "notifications",
    ]);
    expect(await heldOffers(f.db, run.id)).toEqual([]);
  });

  test("the card follows a reply that went to a thread", async () => {
    const { ctx, offer, reply } = await working();
    await offer("appearance");
    await reply("In the thread.", ctx.triggerMessageId);
    expect((await shown(f.general.id)).map((m) => m.threadId)).toEqual([ctx.triggerMessageId, ctx.triggerMessageId]);
  });

  test("a reply placed before a message already there keeps its cards before it too", async () => {
    const { offer, reply } = await working();
    for (const page of ["appearance", "notifications", "usage"]) await offer(page);
    const next = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "And another thing.",
    });
    await reply("What I had.", null, new Date(Date.parse(next.createdAt) - 1));
    const list = await shown(f.general.id);
    expect(kinds(list)).toEqual(["What I had.", "appearance", "notifications", "usage"]);
    expect(list.every((m) => m.createdAt.getTime() < Date.parse(next.createdAt))).toBe(true);
  });

  test("a reply that isn't written leaves its card held", async () => {
    const { run, offer } = await working();
    await offer("appearance");
    await f.db
      .transaction(async (tx) => {
        await insertReplyWithOffers(tx, {
          orgId: f.org.id,
          channelId: f.general.id,
          author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1 },
          body: "Lost.",
        });
        throw new Error("rolled back");
      })
      .catch(() => {});
    expect(await heldOffers(f.db, run.id)).toHaveLength(1);
    expect(await shown(f.general.id)).toEqual([]);
  });

  test("an ended run's card, or one for another conversation than its reply's, is there at once", async () => {
    const { ctx, offer } = await working("queued");
    expect((await offer("appearance")).messageId).toBeString();
    await transitionRun(f.db, ctx.runId, "queued", "running");
    const dm = await openPersonAgentDm(f.db, f.org.id, f.owner.id, f.agent.id);
    const elsewhere = await postOffer({}, ctx, { channelId: dm.id, threadId: null }, { body: "Open x", meta: {} });
    expect(elsewhere.messageId).toBeString();
    const jobs = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, OFFER_CARD_JOB));
    expect(jobs).toEqual([]);
  });

  test("offered twice in one turn, the later proposal is the one to decide, and it waits in the inbox", async () => {
    const { ctx, reply } = await working();
    for (const why of ["First try.", "Second try."])
      await postOffer(
        { pubsub: f.pubsub },
        ctx,
        { channelId: f.general.id, threadId: null },
        {
          body: why,
          meta: {
            actionCard: { kind: "agent_proposal", state: "pending", params: { draft: { handle: "vera" }, why } },
          },
          waits: { what: "agent", forUserId: f.owner.id, why, of: { label: "Vera" } },
        },
      );
    await reply("Take a look.");
    await later(3000);
    const cards = (await shown(f.general.id)).filter((m) => m.meta.actionCard);
    expect(cards.map((m) => (m.meta.actionCard as { state: string }).state)).toEqual(["superseded", "pending"]);
    const waiting = await f.db.select().from(schema.notifications).where(isNull(schema.notifications.doneAt));
    expect(waiting.filter((n) => n.kind === "change_request").map((n) => n.source.messageId)).toEqual([cards[1]?.id]);
  });

  test("an event proposal decided before its card is up shows as decided", async () => {
    const { ctx, reply } = await working();
    const start = new Date(Date.now() + 86_400_000);
    const made = await proposeCalendarEvent({ db: f.db, pubsub: f.pubsub } as never, ctx, {
      title: "Rocket review",
      start: start.toISOString(),
      end: new Date(start.getTime() + 3_600_000).toISOString(),
      participants: [{ type: "person", id: f.owner.id }] as never,
    });
    const at = eq(schema.calendarProposals.id, made.id);
    await f.db.update(schema.calendarProposals).set({ status: "dismissed" }).where(at);
    await reply("A review tomorrow?");
    const card = (await shown(f.general.id)).at(-1);
    expect(card?.meta.calendarProposal).toMatchObject({ status: "dismissed" });
    expect((await f.db.select().from(schema.calendarProposals).where(at))[0]?.messageId).toBe(card?.id as string);
  });
});

describe("a turn on a computer", () => {
  const WORDS = "Your tasks and your notes come from these two apps.";
  type Turn = Parameters<Parameters<typeof scriptedComputerBrain>[0]>[1];
  /** @dev, thinking on a computer, offers two apps through the bridge, then does `then`. Everything said in #general. */
  async function offering(
    then: (turn: Turn, call: (name: string, input: object) => Promise<unknown>) => Promise<string>,
  ) {
    f = await setup({ askUser: true, toolSources: [createSetupToolSource({})] });
    const machineId = await computerAgent(f);
    const { brain } = scriptedComputerBrain(async function* (k, turn) {
      if (k > 0) {
        yield { type: "done", text: "On to that." };
        return;
      }
      const id = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId, machineId };
      let n = 0;
      const call = (name: string, input: object) =>
        executeToolForRun(f.jobDeps, id, { id: `call-${n++}`, name, input: input as Record<string, unknown> });
      for (const app of ["linear", "notion"]) {
        const input = { app, why: "Needed." };
        yield {
          type: "tool_call",
          id: app,
          name: "offer_connect_app",
          input,
          executed: await call("offer_connect_app", input),
        };
      }
      const text = await then(turn, call);
      if (text) yield { type: "text_delta", text };
      yield { type: "done", text };
    });
    const handlers = createJobHandlers({
      ...f.jobDeps,
      brains: { claude_code: () => brain },
      machines: { status: async (id) => statusOf(id) },
    });
    await post(f, "@dev where do my tasks and notes come from?");
    await drainOutbox(f.db, handlers);
    await drainOutbox(f.db, handlers, { now: new Date(Date.now() + 3000) });
    return (
      await f.db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.channelId, f.general.id))
        .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
    ).slice(1);
  }
  const bodies = (list: Awaited<ReturnType<typeof offering>>) => list.map((m) => m.body);
  const CARDS = ["Connect Linear: Needed.", "Connect Notion: Needed."];
  const question = {
    question: "Which one first?",
    why: "I need a person's answer before I go on: this decides which one I read first.",
  };

  for (const text of [WORDS, ""])
    test(`that stops on a question: the cards stand above it, ${text ? "under the words before it, which people hear" : "with no words to go under"}`, async () => {
      const list = await offering(async (_, call) => {
        await call("ask_user", question);
        return text;
      });
      expect(bodies(list)).toEqual([...(text ? [text] : []), ...CARDS, question.question]);
      const under = text ? list[0]?.id : undefined;
      expect(list.slice(text ? 1 : 0, -1).map((m) => m.meta.mediaAfter)).toEqual([under, under]);
      const told = await f.db.select().from(schema.notifications).where(eq(schema.notifications.kind, "agent_reply"));
      if (text) expect(told.map((n) => (n.latest as { text?: string }).text)).toEqual([text]);
    });

  for (const text of [WORDS, ""])
    test(`stopped to read another message: its cards${text ? " and the words over them" : ""} stay above that message`, async () => {
      let off = () => {};
      const list = await offering(async (turn) => {
        off = listenForRunCancels(f.pubsub);
        const deps = { db: f.db, pubsub: f.pubsub };
        const next = await postPersonMessage(deps, f.owner.id, f.org.id, f.general.id, {
          body: "@dev and the calendar?",
        });
        await cancelRun(deps, f.owner.id, f.org.id, turn.runId, { sendMessageId: next.id });
        return text;
      });
      off();
      expect(bodies(list)).toEqual([...(text ? [text] : []), ...CARDS, "@dev and the calendar?", "On to that."]);
    });
});

describe("an agent another one asked", () => {
  const { post: say, addInfra, consultations } = consultationHelpers(() => f);

  test("its card stands under the message that passes its answer on, not under the one that says it asked", async () => {
    f = await setup({
      askAgent: true,
      toolSources: [createSetupToolSource({})],
      reply: consultReply((req) =>
        lastText(req).includes("tool_result")
          ? answer("Linear isn't connected yet.")
          : {
              chunks: [],
              toolUses: [{ name: "offer_connect_app", input: { app: "linear", why: "To read the tasks." } }],
            },
      ),
    });
    await addInfra();
    await say("@dev how do we deploy to staging?");
    await drainOutbox(f.db, f.handlers);
    const list = await shown(f.general.id);
    expect(list.map((m) => m.body)).toEqual([
      "Asked @infra how staging is deployed; I'll tell you when it answers.",
      "Relaying: Linear isn't connected yet.",
      "Connect Linear: To read the tasks.",
    ]);
    expect(list[2]?.meta.mediaAfter).toBe(list[1]?.id as string);
    // The same when the answer came while the agent that asked was still at work.
    const [asked] = await consultations();
    const all = await f.db.select().from(schema.messages).where(eq(schema.messages.channelId, f.general.id));
    const read = all.filter((m) => m.meta.notice).map((m) => m.id);
    expect((await handedBackTo(f.db, f.org.id, null, read)).answers).toEqual([asked?.id as string]);
  });
});
