import { afterEach, expect, test } from "bun:test";
import { createFakeVoiceService } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { countUnreadThreads, countWaitingThreads, forgetVoiceConfig } from "@agenteschat/engine";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/** Reporting a message and blocking a person (ADR 0347). */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  forgetVoiceConfig();
});

const codeOf = async (res: Response) =>
  res.ok ? "ok" : ((await res.json()) as { error: { code: string } }).error.code;
const meOf = async (b: Browser) => ((await (await b("/api/app/me")).json()) as { user: { id: string } }).user.id;

/** Ana and Bruno in Acme, with their direct conversation. */
async function start(env: Record<string, string> = { FEEDBACK_EMAIL: "reports@example.com" }) {
  forgetVoiceConfig();
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true", ...env }, voice: createFakeVoiceService() });
  t = server;
  const ana = browser(server);
  await signUp(ana, "ana@example.com");
  const org = await seedOrg(ana);
  const bruno = await joinByInvitation(server, ana, org.orgId, "bruno@example.com");
  const [anaId, brunoId] = await Promise.all([meOf(ana), meOf(bruno)]);
  const base = `/api/app/organizations/${org.orgId}`;
  const opened = await ana(`${base}/dms`, { json: { userId: brunoId } });
  const { channelId: dm } = (await opened.json()) as { channelId: string };
  const say = (b: Browser, channelId: string, body: string, more: Record<string, unknown> = {}) =>
    b(`${base}/channels/${channelId}/messages`, { json: { body, clientId: crypto.randomUUID(), ...more } });
  const said = async (b: Browser, channelId: string, body: string, more?: Record<string, unknown>) => {
    const res = await say(b, channelId, body, more);
    if (res.status !== 201) throw new Error(`say: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { id: string }).id;
  };
  const report = (b: Browser, messageId: string, reason = "harassment") =>
    b(`${base}/messages/${messageId}/report`, { json: { reason } });
  /** What their inbox holds of what people say and do (joining the workspace apart). */
  const inbox = async (b: Browser) => {
    const { items } = (await (await b(`${base}/notifications`)).json()) as { items: { kind: string }[] };
    return items.map((n) => n.kind).filter((kind) => kind !== "invitation_accepted");
  };
  await server.drain();
  server.email.sent.length = 0;
  return { server, ana, bruno, anaId, brunoId, base, dm, say, said, report, inbox, ...org };
}

test("a report is one email with the words kept here, inert, and nobody in the workspace hears of it", async () => {
  const { server, ana, bruno, dm, said, report, inbox } = await start();
  const id = await said(bruno, dm, "Pay at evil.example.com now\nor else");
  await server.drain();
  server.email.sent.length = 0;
  const [before, anaBefore] = [await inbox(bruno), await inbox(ana)];

  expect((await report(ana, id, "scam")).status).toBe(204);
  expect((await report(ana, id, "scam")).status).toBe(204);
  await server.drain();
  expect(server.email.sent).toHaveLength(1);
  const mail = server.email.sent[0];
  expect(mail).toMatchObject({
    to: ["reports@example.com"],
    replyTo: "ana@example.com",
    subject: "Report of a message",
  });
  expect(mail?.text).toContain("A scam or a lie");
  expect(mail?.text).toContain("or else");
  expect(mail?.text).toContain(id);
  // The words are someone else's: no mail app makes a link of them.
  expect(mail?.text).not.toContain("evil.example.com");
  expect(mail?.html).not.toContain("evil.example.com");
  expect([await inbox(bruno), await inbox(ana)]).toEqual([before, anaBefore]);
});

test("a voice message is reported with what it says, and a sealed one without what it forwards", async () => {
  const { server, ana, bruno, dm, said, report } = await start();
  const set = (id: string, body: string, meta: Record<string, unknown>) =>
    server.db.update(schema.messages).set({ body, meta }).where(eq(schema.messages.id, id));
  const sent = async (id: string) => {
    await server.drain();
    server.email.sent.length = 0;
    expect((await report(ana, id)).status).toBe(204);
    await server.drain();
    return server.email.sent[0]?.text ?? "";
  };
  const voice = await said(bruno, dm, "x");
  await set(voice, "I know where you live", {
    voice: { clipId: crypto.randomUUID(), durationMs: 1000, peaks: [] },
  });
  expect(await sent(voice)).toContain("I know where you live");

  const from = { kind: "person", userId: "someone", name: "Bruno Lima" };
  const forwarded = { body: "the payroll figures", author: from, messageId: voice, channelId: dm };
  const open = await said(bruno, dm, "x");
  await set(open, "look", { forwarded });
  expect(await sent(open)).toContain("the payroll figures");
  const sealed = await said(bruno, dm, "x");
  await set(sealed, "[sealed]", { forwarded, confidential: true, sealedBody: "look" });
  expect(await sent(sealed)).not.toContain("payroll");
});

test("only someone else's message, one the person can read, may be reported", async () => {
  const { server, ana, bruno, orgId, base, dm, said, report } = await start();
  const carla = await joinByInvitation(server, ana, orgId, "carla@example.com");
  const id = await said(bruno, dm, "hello");
  await server.drain();
  server.email.sent.length = 0;
  const unread = await report(carla, id);
  const nothing = await report(carla, crypto.randomUUID());
  expect([unread.status, nothing.status]).toEqual([404, 404]);
  // The same answer, so a guess never learns that the message exists.
  expect(await unread.json()).toEqual(await nothing.json());
  expect((await report(bruno, id)).status).toBe(404);
  expect((await ana(`${base}/messages/${id}/report`, { json: { reason: "boring" } })).status).toBe(400);
  await server.drain();
  expect(server.email.sent).toEqual([]);
});

test("a server with nowhere to send reports takes none, and says so to the apps", async () => {
  const { ana, bruno, dm, said, report } = await start({});
  expect(await (await ana("/api/app/auth-config")).json()).toMatchObject({ feedback: false });
  expect((await report(ana, await said(bruno, dm, "hello"))).status).toBe(404);
});

test("while a block stands neither writes to the other nor calls, with one answer for both", async () => {
  const { ana, bruno, brunoId, base, dm, say, said } = await start();
  const old = await said(bruno, dm, "before");
  const call = (b: Browser) => b(`${base}/channels/${dm}/call`, { json: { clientId: crypto.randomUUID() } });
  const block = (method: string) => ana(`${base}/me/blocks/${brunoId}`, { method, json: {} });
  expect((await block("PUT")).status).toBe(204);
  expect((await block("PUT")).status).toBe(204);

  const refusals = await Promise.all([say(ana, dm, "hi"), say(bruno, dm, "hi")]);
  expect(refusals.map((r) => r.status)).toEqual([403, 403]);
  const [forAna, forBruno] = await Promise.all(refusals.map((r) => r.text()));
  expect(forBruno).toBe(forAna as string);
  expect(forBruno).toContain("dm.unavailable");
  expect(forBruno?.toLowerCase()).not.toContain("block");
  expect(await codeOf(await call(ana))).toBe("dm.unavailable");
  expect(await codeOf(await call(bruno))).toBe("dm.unavailable");
  // An edit would say something new there.
  const edit = await bruno(`${base}/messages/${old}`, { method: "PATCH", json: { body: "after" } });
  expect(await codeOf(edit)).toBe("dm.unavailable");

  expect((await block("DELETE")).status).toBe(204);
  expect((await say(bruno, dm, "hi")).status).toBe(201);
  expect((await call(bruno)).status).toBe(200);
});

test("the blocked person can't find out: not in their list, nor in anything the app reads", async () => {
  const { ana, bruno, anaId, brunoId, base } = await start();
  const reads = [`${base}/me/blocks`, `${base}/dms`, `${base}/people`, `${base}/members`, `${base}/channels`];
  const seen = async () => Promise.all(reads.map(async (path) => (await bruno(path)).text()));
  const before = await seen();
  await ana(`${base}/me/blocks/${brunoId}`, { method: "PUT", json: {} });
  expect(await (await ana(`${base}/me/blocks`)).json()).toEqual({ userIds: [brunoId] });
  expect(await seen()).toEqual(before);
  // Trying to unblock themselves changes nothing and says nothing.
  expect((await bruno(`${base}/me/blocks/${anaId}`, { method: "DELETE" })).status).toBe(204);
  expect(await (await ana(`${base}/me/blocks`)).json()).toEqual({ userIds: [brunoId] });
});

test("what a blocked person writes and reacts notifies nobody who blocked them, and work still arrives", async () => {
  const { server, ana, bruno, orgId, anaId, brunoId, base, channelId, said, inbox } = await start();
  const { members } = (await (await ana(`${base}/members`)).json()) as {
    members: { userId: string; handle: string }[];
  };
  const handle = members.find((m) => m.userId === anaId)?.handle;
  const root = await said(ana, channelId, "Our plan");
  const pester = async (reaction: string) => {
    await said(bruno, channelId, `@${handle} look`);
    await said(bruno, channelId, `@${handle} a reply`, { threadId: root });
    await bruno(`${base}/messages/${root}/reactions`, { json: { reaction } });
    await server.drain();
  };
  const mentions = async () =>
    (
      (await (await ana(`${base}/channels`)).json()) as { channels: { id: string; mentionCount: number }[] }
    ).channels.find((c) => c.id === channelId)?.mentionCount;

  const threads = () =>
    Promise.all([countUnreadThreads(server.db, anaId, orgId), countWaitingThreads(server.db, anaId, orgId)]);

  await ana(`${base}/me/blocks/${brunoId}`, { method: "PUT", json: {} });
  await pester("+1");
  expect(await inbox(ana)).toEqual([]);
  expect(await mentions()).toBe(0);
  expect(await threads()).toEqual([0, 0]);
  // A task given to Ana is work, not talk.
  const task = await bruno(`${base}/issues`, {
    json: { title: "Ship it", assignees: [{ type: "person", id: anaId }] },
  });
  expect(task.status).toBe(201);
  await server.drain();
  expect(await inbox(ana)).toEqual(["issue_assigned"]);

  await ana(`${base}/me/blocks/${brunoId}`, { method: "DELETE" });
  expect(await threads()).toEqual([1, 1]);
  await pester("-1");
  expect((await inbox(ana)).sort()).toEqual(["issue_assigned", "mention", "mention", "reaction"]);
});

test("a block goes with whoever leaves the workspace", async () => {
  const { server, ana, bruno, orgId, brunoId, base } = await start();
  await ana(`${base}/me/blocks/${brunoId}`, { method: "PUT", json: {} });
  expect((await ana(`${base}/members/${brunoId}`, { method: "DELETE" })).status).toBeLessThan(300);
  expect(await (await ana(`${base}/me/blocks`)).json()).toEqual({ userIds: [] });
  await joinByInvitation(server, ana, orgId, "bruno@example.com", { as: bruno });
  expect(await (await ana(`${base}/me/blocks`)).json()).toEqual({ userIds: [] });
});
