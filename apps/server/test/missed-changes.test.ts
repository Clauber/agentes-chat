import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHttpApi, type Message, type MessageChanges, messagesQuery, openConversation } from "@agenteschat/client";
import { LiveQueryClient } from "@agenteschat/client/lib/live-query-client";
import { schema } from "@agenteschat/db";
import { insertMessage } from "@agenteschat/engine";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer();
});
afterEach(() => t.close());

test("after a short gap, an open conversation's page says what was edited, deleted or brought back meanwhile, in the read of what is new", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId } = await seedOrg(owner);
  const { user } = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
  const from = Date.now() - 3_600_000;
  const ids: string[] = [];
  for (let i = 0; i < 30; i++) {
    const author = { type: "person" as const, userId: user.id };
    const createdAt = new Date(from + i * 100_000);
    ids.push((await insertMessage(t.db, { orgId, channelId, author, body: `Linha ${i}`, createdAt })).id);
  }
  const at = (i: number) => ids[i] as string;

  const asked: URLSearchParams[] = [];
  const api = createHttpApi({
    fetch: (url, init) => {
      const { pathname, searchParams, search } = new URL(String(url), "http://localhost");
      if (init?.method === "GET" && pathname.endsWith("/messages")) asked.push(searchParams);
      const { method, body, headers } = init ?? {};
      return owner(pathname + search, { method, body, headers: Object.fromEntries(new Headers(headers)) });
    },
  });
  const qc = new LiveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const query = messagesQuery(api, orgId, channelId);
  const read = () => qc.fetchQuery({ ...query, staleTime: 0 });
  const says = (list: Message[]) => list.map((m) => [m.id, m.body, Boolean(m.deleted)]);

  await api.chat.deleteMessage(orgId, at(9));
  // Its thread goes on: it keeps its place once deleted, edited before or not.
  await api.chat.editMessage(orgId, at(11), "Linha 11, corrigida");
  const reply = await api.chat.post(orgId, channelId, { body: "Uma resposta", threadId: at(11) });
  const close = openConversation(qc, orgId, channelId);
  await read();

  await api.chat.editMessage(orgId, at(5), "Linha 5, corrigida");
  await api.chat.deleteMessage(orgId, at(7));
  await api.chat.restoreMessage(orgId, at(9));
  await api.chat.deleteMessage(orgId, at(11));
  // Never one of this list, and not gone either.
  await api.chat.editMessage(orgId, reply.id, "Uma resposta, corrigida");
  asked.length = 0;
  const kept = await read();
  expect(asked.map((q) => q.has("after"))).toEqual([true]);
  expect(says(kept)).toEqual(says(await api.chat.messages(orgId, channelId, { limit: 100 })));
  expect(kept.find((m) => m.id === at(5))?.body).toBe("Linha 5, corrigida");
  close();

  const changed: MessageChanges[] = [];
  await api.chat.messages(orgId, channelId, { limit: 1, onChanges: (c) => changed.push(c) });
  expect(changed.map((c) => [c.messages.map((m) => m.id).sort(), c.gone])).toEqual([
    [[at(5), at(9), at(11)].sort(), [at(7)]],
  ]);
  // Older than any gap an app calls short: nothing is said of them.
  await t.db.update(schema.messageVersions).set({ createdAt: new Date(Date.now() - 180_000) });
  await api.chat.messages(orgId, channelId, { limit: 1, onChanges: (c) => changed.push(c) });
  expect(changed[1]).toEqual({ messages: [], gone: [] });
}, 30_000);
