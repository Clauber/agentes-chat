/**
 * A team's workspace on a server that goes away and comes back while other people go on writing, for what an app shows
 * after it (`scripts/reconnect-e2e.ts`). bia is the person whose app is watched; caio and duda never lose the server.
 */
import { eq, schema } from "@agenteschat/db";
import { insertMessage } from "@agenteschat/engine";
import type { SocketData } from "../src/realtime/ws";
import { type Browser, joinByInvitation } from "./harness";
import { workConversation } from "./work-conversation";

/** Messages the conversation has before anything happens: more than a page (100), so the first ones load on the way up. */
const HISTORY = 130;
/** A browser opens six connections to a server over HTTP/1.1: six reads held would keep the change itself from leaving. */
const HELD_READS = 4;

export type ReconnectWorkspace = Awaited<ReturnType<typeof reconnectWorkspace>>;

export async function reconnectWorkspace(origin: string, webDir?: string) {
  const f = await workConversation(origin, webDir);
  const { t, orgId, owner } = f;
  try {
    const caio = await joinByInvitation(t, owner, orgId, "caio@example.com", { origin });
    const duda = await joinByInvitation(t, owner, orgId, "duda@example.com", { origin });
    const people = await t.db
      .select({ id: schema.users.id, email: schema.users.email, handle: schema.organizationMembers.handle })
      .from(schema.users)
      .innerJoin(schema.organizationMembers, eq(schema.organizationMembers.userId, schema.users.id));
    const person = (name: string) => {
      const found = people.find((p) => p.email === `${name}@example.com`);
      if (!found?.handle) throw new Error(`no ${name}, or no handle to mention them by`);
      return found;
    };
    const ids = { bia: person("bia").id, caio: person("caio").id, duda: person("duda").id };

    const ask = async <T>(who: Browser, path: string, init: Parameters<Browser>[1]) => {
      const res = await who(`/api/app/organizations/${orgId}${path}`, init);
      if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
      return (res.status === 204 ? undefined : await res.json()) as T;
    };
    const post = (who: Browser, channelId: string, body: string, more: Record<string, unknown> = {}) =>
      ask<{ id: string }>(who, `/channels/${channelId}/messages`, { json: { body, ...more } });
    const channel = (name: string) =>
      ask<{ id: string }>(owner, "/channels", {
        json: { name, visibility: "public", members: [{ userId: ids.caio }, { userId: ids.duda }] },
      });
    const read = (id: string) => ask(owner, `/channels/${id}/read`, { json: {} });

    // No agent in either: nobody answers but the people here.
    const plans = (await channel("planos")).id;
    const trips = (await channel("viagens")).id;
    const dm = (await ask<{ channelId: string }>(duda, "/dms", { json: { userId: ids.bia } })).channelId;

    // Older than the minute a read of only what is new reaches back (`NEWER_READ_MARGIN_MS`), as most of a real one is.
    const from = Date.now() - (HISTORY + 5) * 120_000;
    const history: { id: string; body: string; by: Browser }[] = [];
    for (let i = 0; i < HISTORY; i++) {
      const by = i % 2 ? caio : duda;
      const body = `Item ${i + 1} da lista de compras`;
      const { id } = await insertMessage(t.db, {
        orgId,
        channelId: plans,
        author: { type: "person", userId: by === caio ? ids.caio : ids.duda },
        body,
        createdAt: new Date(from + i * 120_000),
      });
      history.push({ id, body, by });
    }
    const root = history[HISTORY - 3]?.id ?? "";
    await post(duda, plans, "Abri uma thread para o frete", { threadId: root, openThread: true });
    await post(duda, trips, "Reservei o ônibus");
    await post(duda, dm, "Oi, bia");
    await f.drain();
    for (const id of [plans, trips, dm]) await read(id);

    const sockets = new Set<Bun.ServerWebSocket<SocketData>>();
    /** `closedAt`: when the app's socket was last closed; `openedAt`: when its last one opened. */
    const link = { down: false, closedAt: 0, openedAt: 0 };
    /** What the app asked for, once the server took it. */
    const requests: { at: number; what: string }[] = [];
    const listening = () =>
      [...sockets].some((ws) => ws.data.kind === "browser" && ws.data.subscriptions.has(plans) && ws.readyState === 1);

    /**
     * The change being refused, and the conversation's reads around it. `sent`: it reached the server; `answer`: it may
     * be answered; `over`: its answer reached the app.
     */
    const refusal = (id: string) => ({
      id,
      sent: Promise.withResolvers<void>(),
      answer: Promise.withResolvers<void>(),
      over: Promise.withResolvers<void>(),
    });
    let refusing: ReturnType<typeof refusal> | null = null;
    /** The reads that wait for the change to be sent, the oldest let go past `HELD_READS`. */
    const held: (() => void)[] = [];

    const { websocket } = t.realtime;
    const server = Bun.serve<SocketData>({
      port: new URL(origin).port,
      hostname: "127.0.0.1",
      fetch(req, srv) {
        // The app's own files still come, as from a browser's cache or a CDN: one that fails has the app reload itself.
        const file = new URL(req.url).pathname.startsWith("/assets/");
        if (link.down && !file) return new Response("Restarting\n", { status: 503 });
        return t.realtime.fetch(req, srv, async (r) => {
          const { pathname, search } = new URL(r.url);
          if (pathname.startsWith("/api/")) requests.push({ at: Date.now(), what: `${r.method} ${pathname}${search}` });
          const change = refusing;
          if (change && r.method === "DELETE" && pathname.endsWith(`/messages/${change.id}`)) {
            change.sent.resolve();
            await change.answer.promise;
            setTimeout(change.over.resolve, 500);
            return Response.json({ error: { code: "forbidden", message: "Refused by the test" } }, { status: 403 });
          }
          if (change && r.method === "GET" && pathname.endsWith(`/channels/${plans}/messages`)) {
            const turn = Promise.withResolvers<void>();
            if (held.push(turn.resolve) > HELD_READS) held.shift()?.();
            await Promise.race([change.sent.promise, turn.promise]);
          }
          return t.app.fetch(r);
        });
      },
      websocket: {
        ...websocket,
        open(ws) {
          sockets.add(ws);
          if (ws.data.kind === "browser") link.openedAt = Date.now();
          return websocket.open(ws);
        },
        close(ws, code, reason) {
          sockets.delete(ws);
          return websocket.close(ws, code, reason);
        },
      },
    });

    return {
      ...f,
      ids,
      caio,
      duda,
      plans,
      trips,
      dm,
      root,
      history,
      mention: `@${person("bia").handle}`,
      ask,
      post,
      link,
      requests,
      listening,
      /**
       * The server goes: every socket closes as at a restart (`closeForRestart`), or is cut with no code, and nothing is
       * served until `back`.
       */
      away(how: "restart" | "cut") {
        link.down = true;
        link.closedAt = Date.now();
        if (how === "restart") t.realtime.closeForRestart(() => 0);
        else for (const ws of sockets) ws.terminate();
      },
      back() {
        link.down = false;
      },
      /** Many messages at once: over HTTP a person may send 30 in 10 seconds. */
      async pour(count: number, words: string) {
        const now = Date.now();
        const body = (i: number) => `${words} ${i + 1}`;
        // Pages are asked for by the millisecond (`before`): one that began between two of the same would lose one.
        const createdAt = (i: number) => new Date(now + 2 * i);
        await t.db.insert(schema.messages).values(
          Array.from({ length: count - 1 }, (_, i) => ({
            orgId,
            channelId: plans,
            authorType: "person" as const,
            authorUserId: i % 2 ? ids.caio : ids.duda,
            body: body(i),
            createdAt: createdAt(i),
          })),
        );
        return insertMessage(t.db, {
          orgId,
          channelId: plans,
          author: { type: "person", userId: ids.caio },
          body: body(count - 1),
          createdAt: createdAt(count - 1),
        });
      },
      /**
       * Refuses the app's next delete of message `id`, once `answer` is called. Until the change is on its way, the
       * conversation's reads wait.
       */
      refuse(id: string) {
        const change = refusal(id);
        refusing = change;
        return {
          over: change.over.promise,
          answer: () => change.answer.resolve(),
          /** Whatever happened, no read waits any longer. */
          end() {
            refusing = null;
            for (const held of [change.sent, change.answer, change.over]) held.resolve();
          },
        };
      },
      /** What the database and the server's lists say now, for bia. */
      async truth() {
        const rows = (await f.rows(plans))
          .filter((m) => !m.deletedAt)
          // By the millisecond, then the id, as the app orders them: the database keeps microseconds.
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
        const reactions = await t.db
          .select({ messageId: schema.messageReactions.messageId, reaction: schema.messageReactions.reaction })
          .from(schema.messageReactions)
          .where(eq(schema.messageReactions.orgId, orgId));
        const { channels } = await f.read<{
          channels: { id: string; isMember: boolean; muted?: boolean; unreadCount?: number; mentionCount?: number }[];
        }>("/channels");
        const { dms } = await f.read<{
          dms: {
            channelId: string;
            unread: number;
            with: { type: "person" | "agent"; id: string; name: string; handle: string | null };
          }[];
        }>("/dms");
        return {
          messages: rows.filter((m) => !m.threadId).map(({ id, body }) => ({ id, body })),
          thread: rows.filter((m) => m.id === root || m.threadId === root).map(({ id, body }) => ({ id, body })),
          reactions,
          channels,
          dms,
        };
      },
      async close() {
        void server.stop(true);
        await t.close();
      },
    };
  } catch (error) {
    await t.close();
    throw error;
  }
}
