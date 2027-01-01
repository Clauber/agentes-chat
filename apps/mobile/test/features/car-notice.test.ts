import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { disk } from "../disk";
import { ORG_ID } from "../render";

/**
 * What a message answered or heard in Android Auto does to the server, with no screen of the app up: where it goes, as
 * whom, and what is left when it can't go.
 */

const notices: { content: { title: string; data: Record<string, unknown> } }[] = [];
mock.module("expo-notifications", () => ({
  scheduleNotificationAsync: async (notice: (typeof notices)[number]) => void notices.push(notice),
}));
// Each place's own sign-in, told apart by where the phone keeps it.
const { createAuthClient } = await import("better-auth/react");
mock.module("@better-auth/expo/client", () => ({ expoClient: (o: { storagePrefix: string }) => o }));
mock.module("better-auth/react", () => ({
  createAuthClient: (o: { plugins: { storagePrefix: string }[] }) =>
    new Proxy(createAuthClient(o as never) as object, {
      get: (client, key) =>
        key === "getCookie" ? () => `session=${o.plugins[0]?.storagePrefix}` : Reflect.get(client, key),
    }),
}));

const { carNotice } = await import("../../src/features/car/notice");
const { outboxStoreFor } = await import("../../src/lib/outbox");
const { forgetAccount, markSignedIn, markSignedOut, prefixOf, rememberAccount } = await import("../../src/lib/server");

const WORK = "https://work.example.com";
/** The second account this phone has on that server. */
const SECOND = `${WORK}#second`;
const [CHANNEL, THREAD, MESSAGE, NOTICE] = [1, 2, 3, 4].map((n) => `0192f1a0-7c3e-7a11-9b2c-3d4e5f60000${n}`);
const push = (more: Record<string, unknown> = {}) =>
  JSON.stringify({
    kind: "agent_reply",
    server: WORK,
    user: "u-second",
    orgId: ORG_ID,
    channelId: CHANNEL,
    messageId: MESSAGE,
    notificationId: NOTICE,
    ...more,
  });
const said = { name: "Iris", words: "Pode mandar", clientId: "c-1" };

let asked: { to: string; cookie: string | null; body: unknown }[] = [];
let answers: (() => Response | Error | Promise<Response>)[] = [];
const refused = (status: number, code: string) => () => Response.json({ error: { code, message: code } }, { status });
const offline = () => new TypeError("Network request failed");
const org = `POST /api/app/organizations/${ORG_ID}`;
const HEARD = "POST /api/app/car/heard";
const to = () => asked.map((a) => a.to);
/** What waits in a place's outbox, as the app finds it when it opens there. */
const waiting = () => JSON.parse(outboxStoreFor(SECOND).read() ?? "[]");

const clock = Date.now;
beforeEach(() => {
  asked = [];
  answers = [];
  notices.length = 0;
  disk.clear();
  for (const [place, id] of [
    [WORK, "u-first"],
    [SECOND, "u-second"],
  ] as const) {
    markSignedIn(place);
    rememberAccount(place, { id, name: id, email: `${id}@example.com` });
  }
  globalThis.fetch = Object.assign(
    async (input: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      asked.push({
        to: `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`,
        cookie: headers.get("cookie"),
        body: JSON.parse(String(init?.body ?? "null")),
      });
      const answer = (await answers.shift()?.()) ?? Response.json({ id: MESSAGE });
      if (answer instanceof Error) throw answer;
      return answer;
    },
    { preconnect: () => undefined },
  ) as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  Date.now = clock;
  for (const place of [WORK, SECOND]) {
    markSignedOut(place);
    forgetAccount(place);
  }
});
/** Each wait between tries takes this long, none of it slept. */
const passes = (ms: number) => async () => {
  const now = Date.now();
  Date.now = () => now + ms;
};

test("an answer goes to its conversation as the account the message was for, to be answered aloud, and is read", async () => {
  await carNotice({ push: push({ dmId: CHANNEL }), ...said });
  expect(asked).toEqual([
    {
      to: `${org}/channels/${CHANNEL}/messages`,
      cookie: `session=${prefixOf(SECOND)}`,
      body: { body: "Pode mandar", clientId: "c-1", aloud: true },
    },
    {
      to: HEARD,
      cookie: `session=${prefixOf(SECOND)}`,
      body: { orgId: ORG_ID, notificationId: NOTICE, messageId: MESSAGE },
    },
  ]);
  expect(waiting()).toEqual([]);
  expect(notices).toEqual([]);
});

test("in a channel it quotes what it answers, and in a thread it goes to the thread", async () => {
  await carNotice({ push: push(), ...said });
  expect(asked[0]?.body).toMatchObject({ replyTo: MESSAGE });

  asked = [];
  await carNotice({ push: push({ threadId: THREAD }), ...said });
  expect(asked[0]?.body).toEqual({ body: "Pode mandar", clientId: "c-1", aloud: true, threadId: THREAD });

  // That the agent couldn't finish names what the person asked, which is nothing to quote.
  asked = [];
  await carNotice({ push: push({ kind: "run_failed" }), ...said });
  expect(asked[0]?.body).toEqual({ body: "Pode mandar", clientId: "c-1", aloud: true });

  // The message it answers was deleted meanwhile: what they said still goes.
  asked = [];
  answers = [refused(400, "message.reply_not_found")];
  await carNotice({ push: push(), ...said });
  expect(asked.slice(0, 2).map((a) => a.body)).toEqual([
    { body: "Pode mandar", clientId: "c-1", aloud: true, replyTo: MESSAGE },
    { body: "Pode mandar", clientId: "c-1", aloud: true },
  ]);
});

test("a message heard and not answered is only read, by an older server too", async () => {
  await carNotice({ push: push({ dmId: CHANNEL }), name: "Iris" });
  expect(to()).toEqual([HEARD]);

  for (const [where, path] of [
    [{ dmId: CHANNEL }, `${org}/channels/${CHANNEL}/read`],
    [{ dmId: CHANNEL, threadId: THREAD }, `${org}/threads/${THREAD}/read`],
    [{}, `${org}/notifications/${NOTICE}/read`],
  ] as const) {
    asked = [];
    answers = [refused(404, "not_found")];
    await carNotice({ push: push(where), name: "Iris" });
    expect(to()).toEqual([HEARD, path]);
  }
});

test("in a tunnel it goes on trying, with one id, and nothing is left behind once it goes", async () => {
  answers = [offline, refused(500, "internal"), offline];
  await carNotice({ push: push({ dmId: CHANNEL }), ...said }, passes(3_000));
  const sent = asked.slice(0, 4);
  expect(sent.map((a) => (a.body as { clientId: string }).clientId)).toEqual(["c-1", "c-1", "c-1", "c-1"]);
  expect(waiting()).toEqual([]);
  expect(notices).toEqual([]);
});

test("one the server was slow to answer has gone, whatever the tries after it came to", async () => {
  jest.useFakeTimers();
  const slow = Promise.withResolvers<Response>();
  answers = [() => slow.promise, ...Array.from({ length: 99 }, () => offline)];
  const later = passes(20_000);
  const done = carNotice({ push: push({ dmId: CHANNEL }), ...said }, async () => {
    slow.resolve(Response.json({ id: MESSAGE }));
    await later();
  });
  // The first try waits on the clock by now: long enough, and it is asked again.
  for (let i = 0; i < 100; i++) await Promise.resolve();
  jest.advanceTimersByTime(60_000);
  await done;
  expect(waiting()).toEqual([]);
  expect(notices).toEqual([]);
});

test("an answer that can't go waits for the app to open there, and the phone says so", async () => {
  answers = Array.from({ length: 99 }, () => offline);
  await carNotice({ push: push({ dmId: CHANNEL }), ...said }, passes(20_000));
  expect(waiting()).toEqual([
    {
      orgId: ORG_ID,
      message: expect.objectContaining({
        channelId: CHANNEL,
        body: "Pode mandar",
        clientId: "c-1",
        author: { type: "person", id: "u-second" },
        meta: { aloud: true },
      }),
    },
  ]);
  // A tap on it opens the conversation, as on the message's own.
  expect(notices.map((n) => n.content.data)).toEqual([
    expect.objectContaining({ orgId: ORG_ID, channelId: CHANNEL, user: "u-second", server: WORK }),
  ]);
  expect(notices[0]?.content.title).toContain("Iris");
  // Nothing was read: it wasn't answered.
  expect(to()).not.toContain(HEARD);

  // Refused for good, it isn't asked again: the app says why once it sends it from there.
  asked = [];
  answers = [refused(403, "ai.sharing")];
  await carNotice({ push: push({ dmId: CHANNEL }), ...said, clientId: "c-2" }, passes(1));
  expect(asked).toHaveLength(1);
  expect(waiting()).toHaveLength(2);
});

test("a message of a server this phone left goes nowhere", async () => {
  await carNotice({ push: push({ server: "https://gone.example.com" }), ...said });
  await carNotice({ push: push({ user: "u-nobody" }), ...said });
  await carNotice({ push: "not a push", ...said });
  expect(asked).toEqual([]);
});
