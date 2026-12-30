import { afterEach, expect, test } from "bun:test";
import { createFakePushSender, createMemoryPresence, type RealtimeEvent, userTopic } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  addReaction,
  createJobHandlers,
  drainOutbox,
  listChannels,
  listMembers,
  listNotifications,
  liveActivityStartable,
  notify,
  notifyRunFailed,
  PUSH_ACTIVE_DELAY_MS,
  postPersonMessage,
  registerPushDevice,
  setChannelMuted,
  setNoticePref,
  setThreadFollow,
  snoozeNotification,
  wakeSnoozedNotifications,
} from "../src";
import { followThread } from "../src/follows";
import { addMember, type Fixture, setup } from "./fixtures";

/** A muted channel or thread alerts none of its person's devices (ADR 0071, amendment of 2026-12-29). */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });

/** Bia and Caio in #general, each with a phone and every kind on, and what reaches Bia's. */
async function people() {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const caio = await addMember(f.db, f.org.id, "member", "caio");
  await listMembers(f.db, f.org.id); // assigns their handles
  for (const [i, u] of [bia, caio].entries()) {
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: u.id });
    await registerPushDevice(f.db, u.id, { token: `b1a${i}`.repeat(16), platform: "ios", locale: "en" });
    for (const kind of ["threads", "reactions"] as const) await setNoticePref(f.db, f.org.id, u.id, kind, true);
  }
  const events: RealtimeEvent[] = [];
  f.pubsub.subscribe(userTopic(f.org.id, bia.id), (e) => events.push(e));
  /** The kinds told to this person's devices: what the open apps alert about, and what was queued for their phone. */
  const alerted = () => events.filter((e) => e.type === "notification.upserted" && e.alert === true).length;
  return { bia, caio, alerted };
}

const post = async (userId: string, body: string, threadId?: string) => {
  const m = await postPersonMessage(deps(), userId, f.org.id, f.general.id, { body, threadId });
  await drainOutbox(f.db, f.handlers);
  return m;
};

/** The kinds of this person's inbox whose push was queued. */
async function pushed(userId: string) {
  const jobs = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, "push.send"));
  const rows = await f.db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId));
  return jobs.flatMap((j) => rows.find((r) => r.id === j.payload.notificationId)?.kind ?? []);
}

const kinds = async (userId: string) =>
  (await listNotifications(deps(), userId, f.org.id, {})).items.map((n) => n.kind).sort();
const mute = (userId: string, muted = true) => setChannelMuted(f.db, userId, f.org.id, f.general.id, muted, f.pubsub);

test("a muted channel: a mention, a reply, a reaction and a routine's report wait in the inbox and alert nothing", async () => {
  const { bia, caio, alerted } = await people();
  const hers = await post(bia.id, "Release checklist");
  await mute(bia.id);
  await post(f.owner.id, "@bia @caio can you check?");
  await post(f.owner.id, "Build is green", hers.id);
  await addReaction(f.db, caio.id, f.org.id, hers.id, "🎉", f.pubsub);
  const said = (kind: "agent_reply" | "routine_finished" | "run_failed" | "mission_stopped") =>
    notify(deps(), {
      orgId: f.org.id,
      userIds: [bia.id],
      kind,
      groupKey: `${kind}:x`,
      actor: { type: "agent", id: f.agent.id },
      source: { channelId: f.general.id, messageId: hers.id },
      latest: { text: "Done" },
    });
  await said("agent_reply");
  await said("routine_finished");
  await said("run_failed");
  await said("mission_stopped");

  expect(await kinds(bia.id)).toEqual([
    "agent_reply",
    "mention",
    "mission_stopped",
    "reaction",
    "routine_finished",
    "run_failed",
    "thread_reply",
  ]);
  expect(alerted()).toBe(0);
  expect(await pushed(bia.id)).toEqual([]);
  // Caio didn't mute it.
  expect(await pushed(caio.id)).toEqual(["mention"]);
  // The mention still counts in red on the channel.
  const [general] = (await listChannels(f.db, bia.id, f.org.id)).filter((c) => c.id === f.general.id);
  expect(general).toMatchObject({ muted: true, mentionCount: 2 });

  // Unmuted, the next reply reaches her, though the thread's row was open already.
  await mute(bia.id, false);
  await post(f.owner.id, "Tagging it", hers.id);
  expect(alerted()).toBe(1);
  expect(await pushed(bia.id)).toEqual(["thread_reply"]);
});

test("what waits on her still alerts in a muted channel, and so do a call and its missed one", async () => {
  const { bia, alerted } = await people();
  await mute(bia.id);
  const waits = ["approval", "agent_question", "secret_request", "browser_handoff", "call_incoming"] as const;
  for (const kind of [...waits, "call_missed"] as const)
    await notify(deps(), {
      orgId: f.org.id,
      userIds: [bia.id],
      kind,
      groupKey: `${kind}:x`,
      waiting: kind !== "call_missed",
      actor: { type: "agent", id: f.agent.id },
      source: { channelId: f.general.id },
    });
  expect(alerted()).toBe(6);
  expect((await pushed(bia.id)).sort()).toEqual([...waits, "call_missed"].sort());
});

test("a muted thread is quiet alone: a mention in it waits in the inbox, the channel still alerts", async () => {
  const { bia, alerted } = await people();
  const root = await post(f.owner.id, "Release checklist");
  await setThreadFollow(deps(), bia.id, f.org.id, root.id, false);
  await post(f.owner.id, "@bia the build is green", root.id);
  expect(await kinds(bia.id)).toEqual(["mention"]);
  expect(alerted()).toBe(0);
  expect(await pushed(bia.id)).toEqual([]);

  await post(f.owner.id, "@bia and here?");
  expect(alerted()).toBe(1);
  expect(await pushed(bia.id)).toEqual(["mention"]);
});

test("in a muted channel only a thread she follows after muting alerts, never one followed before nor for her", async () => {
  const { bia, alerted } = await people();
  const before = await post(f.owner.id, "Followed before");
  await setThreadFollow(deps(), bia.id, f.org.id, before.id, true);
  await mute(bia.id);
  await post(f.owner.id, "one", before.id);
  // A card that waits on her puts her on its thread: no choice of hers.
  const card = await post(f.owner.id, "A card's thread");
  await followThread(f.db, f.org.id, f.general.id, card.id, [bia.id]);
  await post(f.owner.id, "two", card.id);
  expect(await kinds(bia.id)).toEqual(["thread_reply", "thread_reply"]);
  expect(alerted()).toBe(0);
  expect(await pushed(bia.id)).toEqual([]);

  const after = await post(f.owner.id, "Followed after");
  await setThreadFollow(deps(), bia.id, f.org.id, after.id, true);
  // Muting it again from another device changes nothing.
  await mute(bia.id);
  await post(f.owner.id, "three", after.id);
  expect(alerted()).toBe(1);
  expect(await pushed(bia.id)).toEqual(["thread_reply"]);
});

test("a push held while she has the app open is dropped when she mutes the channel meanwhile", async () => {
  const { bia } = await people();
  const push = createFakePushSender();
  const presence = createMemoryPresence();
  await presence.connect(f.org.id, bia.id, "tab-1");
  const handlers = createJobHandlers({ ...f.jobDeps, push, presence });
  await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body: "@bia now" });
  await drainOutbox(f.db, handlers);
  await mute(bia.id);
  await drainOutbox(f.db, handlers, { now: new Date(Date.now() + PUSH_ACTIVE_DELAY_MS + 1000) });
  expect(push.sent).toEqual([]);
});

test("what she snoozes in a muted channel comes back as she asked", async () => {
  const { bia, alerted } = await people();
  await mute(bia.id);
  await post(f.owner.id, "@bia later");
  const [n] = (await listNotifications(deps(), bia.id, f.org.id, {})).items;
  const until = new Date(Date.now() + 3600_000);
  await snoozeNotification(deps(), bia.id, f.org.id, n?.id ?? "", until);
  await wakeSnoozedNotifications({ ...deps(), now: () => new Date(until.getTime() + 1000) });
  expect(alerted()).toBe(1);
  expect(await pushed(bia.id)).toEqual(["mention"]);
});

test("a run that fails in a muted channel never hides one that fails where she hears", async () => {
  const { bia, alerted } = await people();
  await mute(bia.id);
  const [other] = await f.db
    .insert(schema.channels)
    .values({ orgId: f.org.id, name: "ops", createdByUserId: f.owner.id })
    .returning();
  if (!other) throw new Error("no channel");
  await addChannelMember(f.db, f.owner.id, f.org.id, other.id, { userId: bia.id });
  const fails = async (channelId: string) => {
    const message = await postPersonMessage(deps(), bia.id, f.org.id, channelId, { body: "go" });
    await notifyRunFailed(
      deps(),
      {
        orgId: f.org.id,
        agentId: f.agent.id,
        channelId,
        threadRootId: message.id,
        triggerMessageId: message.id,
        replyInThread: false,
      },
      bia.id,
      "signed_out",
    );
  };
  await fails(f.general.id);
  expect(alerted()).toBe(0);
  await fails(other.id);
  expect(alerted()).toBe(1);
  expect(await pushed(bia.id)).toEqual(["run_failed"]);
  // Quiet again, it joins the open one without a word.
  await fails(f.general.id);
  expect(alerted()).toBe(1);
  expect(await kinds(bia.id)).toEqual(["run_failed", "run_failed"]);
});

test("work in a muted conversation never starts the iPhone's activity", () => {
  const t = Date.now();
  const item = {
    kind: "working" as const,
    agentId: "a",
    agentName: "Iris",
    orgId: "o",
    where: "#general",
    channelId: "c",
    threadId: null,
    messageId: null,
    since: t - 120_000,
    step: { kind: "working" as const },
  };
  expect(liveActivityStartable({ items: [{ ...item, muted: true }] }, t, false)).toBeNull();
  expect(liveActivityStartable({ items: [{ ...item, muted: true }, item] }, t, false)).toBe(true);
});
