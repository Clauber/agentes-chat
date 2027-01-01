import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

/** Android Auto over HTTP (ADR 0354): what a phone sends of a drive, with its own session and no `Origin`. */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const PHONE = { "x-agentes-client": "mobile", "x-agentes-sharing": "1" };
const { messages, notifications } = schema;

test("an answer given in the car is marked so, and once the agent's own is heard there it is read", async () => {
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  await owner("/api/app/me/ai-sharing", { method: "PUT", json: { on: true } });
  const phone = (path: string, json: Record<string, unknown>) => owner(path, { json, origin: null, headers: PHONE });
  const base = `/api/app/organizations/${orgId}`;
  const { channelId } = (await (await phone(`${base}/dms`, { agentId })).json()) as { channelId: string };

  const said = { body: "Como está o release?", clientId: crypto.randomUUID(), aloud: true };
  expect((await phone(`${base}/channels/${channelId}/messages`, said)).status).toBe(201);
  const [message] = await server.db.select().from(messages).where(eq(messages.body, said.body));
  expect(message?.meta.aloud).toBe(true);
  await server.drain();

  const answers = () => server.db.select().from(notifications).where(eq(notifications.kind, "agent_reply"));
  const [answer] = await answers();
  expect(answer?.doneAt).toBeNull();
  const heard = {
    orgId,
    notificationId: answer?.id,
    messageId: (answer?.source as { messageId?: string } | undefined)?.messageId,
  };
  const stranger = await browser(server)("/api/app/car/heard", { json: heard, origin: null, headers: PHONE });
  expect(stranger.status).toBe(401);
  expect((await phone("/api/app/car/heard", heard)).status).toBe(204);
  expect((await answers())[0]?.doneAt).not.toBeNull();
});
