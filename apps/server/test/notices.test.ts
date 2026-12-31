import { afterEach, describe, expect, test } from "bun:test";
import { listenResumedTopic } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  createOrganization,
  type NotifyInput,
  notify,
  publishPersonEvent,
  remindNotifications,
  setNoticePref,
  wakeSnoozedNotifications,
} from "@agenteschat/engine";
import { createLogger } from "../src/logger";
import { NOTICES_PATH } from "../src/realtime/notices";
import { createRealtime, type SocketData } from "../src/realtime/ws";
import { browser, createTestServer, joinByInvitation, signUp, type TestServer } from "./harness";

/** The desktop app's line to a server its window isn't on (`GET /api/notices`, ADR 0154). */

let t: TestServer;
let server: ReturnType<typeof Bun.serve<SocketData>>;
let realtime: ReturnType<typeof createRealtime>;
const lines: { close: () => void }[] = [];
afterEach(async () => {
  for (const line of lines.splice(0)) line.close();
  void server?.stop(true);
  await t?.close();
});

type Browser = ReturnType<typeof browser>;
interface Told {
  id: string;
  event: string;
  data: { user?: string; title?: string; body?: string; kind?: string; id?: string } & Record<string, unknown>;
}

/** What the app hears, as its native side asks. */
async function listen(b: Browser, more: Record<string, string> = {}) {
  const gone = new AbortController();
  const res = await fetch(`http://127.0.0.1:${server.port}${NOTICES_PATH}`, {
    headers: { cookie: b.cookie(), "x-agentes-client": "mobile", ...more },
    signal: gone.signal,
  });
  const heard: Told[] = [];
  let ended = false;
  void (async () => {
    let rest = "";
    const text = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      const events = (rest + text.decode(chunk, { stream: true })).split("\n\n");
      rest = events.pop() ?? "";
      for (const event of events) {
        const field = (name: string) => event.match(new RegExp(`^${name}: (.*)$`, "m"))?.[1] ?? "";
        heard.push({ id: field("id"), event: field("event"), data: JSON.parse(field("data")) });
      }
    }
  })()
    .catch(() => {})
    .finally(() => {
      ended = true;
    });
  const until = async <T>(get: () => T | undefined | false): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const found = get();
      if (found) return found;
      await Bun.sleep(20);
    }
    throw new Error(`not heard: ${JSON.stringify(heard)}`);
  };
  const line = {
    status: res.status,
    type: res.headers.get("content-type"),
    heard,
    notices: () => heard.filter((e) => e.event === "notice").map((e) => e.data),
    next: (event: string, n = 1) => until(() => heard.filter((e) => e.event === event)[n - 1]),
    end: () => until(() => ended),
    close: () => gone.abort(),
  };
  lines.push(line);
  return line;
}

/** Ana with one workspace, and Bia in it, each signed in on a browser of her own, neither with a device. */
async function setup() {
  t = await createTestServer();
  realtime = createRealtime({
    ...t,
    ...t.adapters,
    log: createLogger("error"),
    noticesBeatMs: 40,
    noticesCheckMs: 60,
    noticesCatchUpMs: 1,
  });
  server = Bun.serve<SocketData>({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    fetch: (req, srv) => realtime.fetch(req, srv, (r) => t.app.fetch(r)),
    websocket: realtime.websocket,
  });
  const ana = browser(t);
  const { user } = (await (await signUp(ana, "ana@example.com")).json()) as { user: { id: string } };
  const { organization } = await createOrganization(t.db, user.id, { name: "Northwind" });
  const bia = await joinByInvitation(t, ana, organization.id, "bia@example.com");
  const [biaRow] = await t.db.select().from(schema.users).where(eq(schema.users.email, "bia@example.com"));
  await t.db.update(schema.users).set({ locale: "en" });
  const orgId = organization.id;
  let group = 0;
  const tell = (userId: string, more: Partial<NotifyInput> = {}) =>
    notify(
      { db: t.db, pubsub: t.adapters.pubsub },
      {
        orgId,
        userIds: [userId],
        kind: "dm",
        groupKey: `dm:${++group}`,
        actor: { type: "user", id: userId === user.id ? (biaRow?.id ?? "") : user.id },
        source: {},
        latest: { text: "The report is ready." },
        ...more,
      },
    );
  return { ana, bia, anaId: user.id, biaId: biaRow?.id ?? "", orgId, tell };
}

describe("the desktop app's line to a server it isn't on", () => {
  test("says who wrote what, named after the workspace, to someone with one workspace here and no device", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    expect(line.type).toBe("text/event-stream");
    expect((await line.next("ready")).data).toEqual({
      people: [{ id: biaId, current: true }],
      notices: [],
      missed: [],
    });
    const [row] = await tell(biaId);
    expect((await line.next("notice")).data).toEqual({
      user: biaId,
      orgId,
      id: row?.id,
      at: row?.updatedAt,
      kind: "dm",
      waiting: false,
      title: expect.stringMatching(/^Ana · Northwind$/i),
      body: "The report is ready.",
    });
    // Nobody is shown online for it, so no push waits for them to look.
    expect(await t.adapters.presence.online(orgId)).toEqual([]);
  });

  test("obeys what they chose there, and a group tells once", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    await setNoticePref(t.db, orgId, biaId, "directMessages", false);
    await tell(biaId);
    await setNoticePref(t.db, orgId, biaId, "directMessages", true);
    await tell(biaId, { quiet: true });
    // What the app shows of no workspace, whatever they chose.
    await tell(biaId, { kind: "machine_connected" });
    await setNoticePref(t.db, orgId, biaId, "threads", true);
    for (const text of ["one", "two"])
      await tell(biaId, { kind: "thread_reply", groupKey: "thread:1", latest: { text } });
    await tell(biaId, { latest: { text: "last" } });
    await line.next("notice", 2);
    expect(line.notices().map((n) => n.body)).toEqual(["one", "last"]);
  });

  test("everyone signed in on the app is on one line, each their own", async () => {
    const { ana, anaId, biaId, tell } = await setup();
    await ana("/api/auth/sign-in/email", { json: { email: "bia@example.com", password: "correct horse battery" } });
    const line = await listen(ana);
    expect((await line.next("ready")).data.people).toEqual([
      { id: biaId, current: true },
      { id: anaId, current: false },
    ]);
    await tell(anaId);
    await tell(biaId);
    await line.next("notice", 2);
    expect(line.notices().map((n) => n.user)).toEqual([anaId, biaId]);
    // One of them signs out: the other's go on.
    await ana("/api/app/device-accounts/sign-out", { json: { userId: anaId } });
    await Bun.sleep(200);
    await tell(anaId);
    await tell(biaId);
    await line.next("notice", 3);
    expect(line.notices().map((n) => n.user)).toEqual([anaId, biaId, biaId]);
  });

  test("back after a gap, says what came meanwhile and is still unread, once", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    await tell(biaId, { latest: { text: "before" } });
    const first = await listen(bia);
    // Someone who signs in hears none of what was there before.
    expect((await first.next("ready")).data).toMatchObject({ notices: [], missed: [] });
    await tell(biaId, { latest: { text: "heard" } });
    const { id: cursor } = await first.next("notice");
    first.close();
    await Bun.sleep(5);
    await tell(biaId, { latest: { text: "missed" } });
    const [read] = await tell(biaId, { latest: { text: "read" } });
    await bia(`/api/app/organizations/${orgId}/notifications/${read?.id}/read`, { json: { read: true } });
    const again = await listen(bia, { "last-event-id": cursor });
    const said = (await again.next("ready")).data.notices as { body: string }[];
    expect(said.map((n) => n.body)).toEqual(["missed"]);
  });

  test("what stayed in the inbox only is never told after a gap either", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    const since = new Date(Date.now() - 1).toISOString();
    await tell(biaId, { quiet: true, latest: { text: "inbox only" } });
    // In a live call, what isn't about it only waits in Activity.
    const [channel] = await t.db.select().from(schema.channels).where(eq(schema.channels.orgId, orgId));
    const [call] = await t.db
      .insert(schema.calls)
      .values({ orgId, channelId: channel?.id ?? "" })
      .returning();
    await t.db.insert(schema.callParticipants).values({
      orgId,
      callId: call?.id ?? "",
      kind: "person",
      userId: biaId,
      state: "in",
    });
    await tell(biaId, { latest: { text: "during the call" } });
    await t.db.update(schema.calls).set({ state: "ended" });
    await tell(biaId, { latest: { text: "after it" } });
    await line.next("notice");
    await t.adapters.pubsub.publish(listenResumedTopic, { type: listenResumedTopic });
    await Bun.sleep(150);
    expect(line.notices().map((n) => n.body)).toEqual(["after it"]);
    const again = await listen(bia, { "last-event-id": since });
    const said = (await again.next("ready")).data.notices as { body: string }[];
    expect(said.map((n) => n.body)).toEqual(["after it"]);
    // Nor in the number of a longer gap.
    for (let i = 0; i < 4; i++) await tell(biaId, { quiet: true });
    for (let i = 0; i < 3; i++) await tell(biaId);
    const night = await listen(bia, { "last-event-id": since });
    expect((await night.next("ready")).data.missed).toEqual([{ user: biaId, orgId, orgName: "Northwind", count: 4 }]);
  });

  test("what was told before a gap is told after it only if it was news again", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    await tell(biaId, { kind: "agent_question", waiting: true, groupKey: "question:1", latest: { text: "asked" } });
    const [later] = await tell(biaId, { latest: { text: "later" } });
    const reply = () => tell(biaId, { kind: "agent_reply", groupKey: "reply:1", latest: { text: "merged" } });
    await reply();
    await Bun.sleep(5);
    const since = new Date().toISOString();
    await Bun.sleep(5);
    await reply();
    await remindNotifications({ db: t.db }, orgId, "question:1", { reminder: true }, "day");
    const past = new Date(Date.now() - 1);
    await t.db
      .update(schema.notifications)
      .set({ snoozedUntil: past })
      .where(eq(schema.notifications.id, later?.id ?? ""));
    await Bun.sleep(2);
    await wakeSnoozedNotifications({ db: t.db });
    const line = await listen(bia, { "last-event-id": since });
    const said = (await line.next("ready")).data.notices as { body: string }[];
    expect(said.map((n) => n.body)).toEqual(["asked", "later"]);
  });

  test("of a workspace its people can't read now, not even how many", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const since = new Date(Date.now() - 1000).toISOString();
    for (let i = 0; i < 5; i++) await tell(biaId);
    await t.db.update(schema.organizations).set({ standing: "suspended" }).where(eq(schema.organizations.id, orgId));
    const line = await listen(bia, { "last-event-id": since });
    expect((await line.next("ready")).data).toMatchObject({ notices: [], missed: [] });
  });

  test("back after a night, says how many in each workspace, never one by one, and the call that rings now", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const since = new Date(Date.now() - 1000).toISOString();
    for (let i = 0; i < 5; i++) await tell(biaId);
    await tell(biaId, { kind: "call_incoming", waiting: true, groupKey: "call:1", latest: {} });
    const line = await listen(bia, { "last-event-id": since });
    const { notices, missed } = (await line.next("ready")).data as { notices: { kind: string }[]; missed: unknown };
    expect(missed).toEqual([{ user: biaId, orgId, orgName: "Northwind", count: 5 }]);
    expect(notices.map((n) => n.kind)).toEqual(["call_incoming"]);
  });

  test("a call rings, and says when it is over", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    const [ring] = await tell(biaId, { kind: "call_incoming", waiting: true, groupKey: "call:1", latest: {} });
    const { data } = await line.next("notice");
    expect(data).toMatchObject({ kind: "call_incoming", title: "ana is calling · Northwind", body: "Voice call" });
    const over = { type: "call.ring_over", ringId: ring?.id ?? "", callId: "c", orgId, reason: "answered" } as const;
    await publishPersonEvent(t.adapters.pubsub, biaId, over);
    expect((await line.next("ring_over")).data).toEqual({ user: biaId, id: ring?.id ?? "" });
  });

  test("a call over at once is still told after its own ring", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    const [ring] = await tell(biaId, { kind: "call_incoming", waiting: true, groupKey: "call:1", latest: {} });
    const over = { type: "call.ring_over", ringId: ring?.id ?? "", callId: "c", orgId, reason: "answered" } as const;
    await publishPersonEvent(t.adapters.pubsub, biaId, over);
    await line.next("ring_over");
    expect(line.heard.map((e) => e.event).filter((e) => e !== "beat")).toEqual(["ready", "notice", "ring_over"]);
  });

  test("ends with its last session, and hears a workspace joined meanwhile", async () => {
    const { bia, biaId, anaId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    const { organization } = await createOrganization(t.db, anaId, { name: "Acme" });
    await t.db.insert(schema.organizationMembers).values({ orgId: organization.id, userId: biaId, role: "member" });
    await Bun.sleep(200);
    await tell(biaId, { orgId: organization.id });
    expect((await line.next("notice")).data.title).toMatch(/Acme$/);
    await t.db.delete(schema.sessions).where(eq(schema.sessions.userId, biaId));
    await line.end();
    expect(realtime.sockets()).toBe(0);
  });

  test("what the server's own events lost is told once they are back, and nothing twice", async () => {
    const { bia, biaId, orgId, tell } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    await tell(biaId, { latest: { text: "heard" } });
    const reply = (text: string) => tell(biaId, { kind: "agent_reply", groupKey: "reply:1", latest: { text } });
    await reply("one");
    await line.next("notice", 2);
    // It merges into the one told.
    await reply("two");
    // Another process wrote this one while this one's LISTEN was deaf.
    const lost = {
      orgId,
      userIds: [biaId],
      kind: "dm",
      groupKey: "dm:lost",
      source: {},
      latest: { text: "lost" },
    } as const;
    await notify({ db: t.db }, lost);
    await t.adapters.pubsub.publish(listenResumedTopic, { type: listenResumedTopic });
    await line.next("notice", 3);
    await reply("three");
    await t.adapters.pubsub.publish(listenResumedTopic, { type: listenResumedTopic });
    await Bun.sleep(100);
    expect(line.notices().map((n) => n.body)).toEqual(["heard", "one", "lost"]);
  });

  test("a beat keeps it alive and moves on what it goes on from", async () => {
    const { bia } = await setup();
    const line = await listen(bia);
    const [ready, beat] = [await line.next("ready"), await line.next("beat", 3)];
    expect(beat.id > ready.id).toBe(true);
    expect(Date.parse(beat.id)).toBeLessThan(Date.now() - 4000);
  });

  test("only the app itself, signed in, and never a page", async () => {
    const { bia } = await setup();
    const origin = `http://127.0.0.1:${server.port}`;
    expect((await listen(bia, { "x-agentes-client": "web" })).status).toBe(403);
    expect((await listen(bia, { origin: "https://other.example.com" })).status).toBe(403);
    expect((await listen(bia, { origin })).status).toBe(403);
    expect((await listen(browser(t))).status).toBe(401);
  });

  test("a server that stops ends each line, and takes no new one", async () => {
    const { bia } = await setup();
    const line = await listen(bia);
    await line.next("ready");
    await realtime.leaveOneByOne(20);
    await line.end();
    expect((await listen(bia)).status).toBe(503);
  });
});
