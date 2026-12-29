import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { ApiClient, Message, MessageChanges } from "../src/index";
import {
  cacheMessage,
  catchUpChannel,
  changeMessage,
  createHttpApi,
  createRequester,
  keys,
  messagesQuery,
  NetworkError,
  openConversation,
  READ_TIMEOUT_MS,
  removeMessage,
} from "../src/index";
import { LiveQueryClient } from "../src/lib/live-query-client";

/*
 * A conversation's caches stay true to the server: a read never hangs forever, a catch-up that fails leaves its lists
 * to the query client, and a conversation no screen listens to reads again when it is shown.
 */

const msg = (over: Partial<Message>): Message => ({
  id: "m",
  channelId: "c1",
  threadId: null,
  author: { type: "person", id: "u1" },
  body: "oi",
  mentionedAgentIds: [],
  agentRunId: null,
  meta: {},
  createdAt: "2026-11-08T21:00:00.000Z",
  ...over,
});

/** A fetch whose calls wait until answered; an aborted one rejects as a browser's does. */
function heldFetch() {
  const calls: { url: string; init: RequestInit; answer: (body: unknown) => void }[] = [];
  const fetch = (url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () =>
        reject(new DOMException("The operation was aborted.", "AbortError")),
      );
      calls.push({ url, init, answer: (body) => resolve(new Response(JSON.stringify(body), { status: 200 })) });
    });
  return { fetch, calls };
}

test("a read that never answers ends as a NetworkError once its deadline passes; a write waits", async () => {
  expect(READ_TIMEOUT_MS).toBe(30_000);
  const { fetch, calls } = heldFetch();
  const request = createRequester({ fetch, readTimeoutMs: 20 });
  const read = request("/api/app/x").catch((e: unknown) => e);
  const write = request("/api/app/y", { json: { a: 1 } });
  const error = await read;
  expect(error).toBeInstanceOf(NetworkError);
  expect(calls[1]?.init.signal).toBeUndefined();
  calls[1]?.answer({ ok: true });
  expect(await write).toEqual({ ok: true });
});

test("a read answered in time is untouched by its deadline", async () => {
  const { fetch, calls } = heldFetch();
  const request = createRequester({ fetch, readTimeoutMs: 1000 });
  const read = request("/api/app/x");
  calls[0]?.answer({ ok: 1 });
  expect(await read).toEqual({ ok: 1 });
});

test("a conversation shown while its last read hangs: the deadline ends it, the next try lands, the loading ends", async () => {
  const { fetch, calls } = heldFetch();
  const api = createHttpApi({ fetch, readTimeoutMs: 20 }) as ApiClient;
  const qc = new LiveQueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
  qc.setQueryData(keys.messages("o1", "c1"), [msg({ id: "old" })]);
  // A read of it on its way that will never answer (a dead connection), then the screen shows it and joins that read.
  void qc.prefetchQuery({ ...messagesQuery(api, "o1", "c1"), staleTime: 0 });
  const observer = new QueryObserver(qc, { ...messagesQuery(api, "o1", "c1"), refetchOnMount: "always" });
  const seen: string[][] = [];
  const off = observer.subscribe((r) => seen.push((r.data ?? []).map((m) => m.id)));
  for (let i = 0; i < 50 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  expect(calls).toHaveLength(2);
  calls[1]?.answer({ messages: [msg({ id: "old" }), msg({ id: "new", createdAt: "2026-11-08T21:05:00.000Z" })] });
  for (let i = 0; i < 50 && observer.getCurrentResult().fetchStatus !== "idle"; i++)
    await new Promise((r) => setTimeout(r, 10));
  expect(observer.getCurrentResult().fetchStatus).toBe("idle");
  expect(seen.at(-1)).toEqual(["old", "new"]);
  off();
});

test("a catch-up whose read fails leaves the conversation's open lists to the query client, which reads them again", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const server = [msg({ id: "root" }), msg({ id: "r-1", threadId: "root", createdAt: "2026-11-08T21:05:00.000Z" })];
  let failing = true;
  const reads: string[] = [];
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options?: { threadId?: string }) => {
        reads.push(options?.threadId ?? "channel");
        if (options?.threadId && failing) {
          failing = false;
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return server.filter((m) => (options?.threadId ? m.id === "root" || m.threadId === "root" : !m.threadId));
      },
    },
  } as unknown as ApiClient;
  const threadKey = keys.thread("o1", "c1", "root");
  qc.setQueryData(threadKey, [server[0]]);
  const observer = new QueryObserver(qc, {
    queryKey: threadKey,
    queryFn: () => api.chat.messages("o1", "c1", { threadId: "root" }),
    staleTime: 30_000,
  });
  const off = observer.subscribe(() => {});
  await catchUpChannel(api, qc, "o1", "c1");
  for (let i = 0; i < 20 && qc.getQueryState(threadKey)?.fetchStatus !== "idle"; i++)
    await new Promise((r) => setTimeout(r, 5));
  expect(qc.getQueryData<Message[]>(threadKey)?.map((m) => m.id)).toEqual(["root", "r-1"]);
  expect(reads).toEqual(["root", "root"]);
  off();
});

test("a read still on its way when a conversation's last screen closes is dropped: the next showing asks anew", async () => {
  const qc = new QueryClient();
  const key = keys.thread("o1", "c1", "root");
  qc.setQueryData(key, [msg({ id: "root" })]);
  const answers: ((list: Message[]) => void)[] = [];
  const queryFn = () => new Promise<Message[]>((resolve) => answers.push(resolve));
  const close = openConversation(qc, "o1", "c1");
  void qc.prefetchQuery({ queryKey: key, queryFn, staleTime: 0 });
  expect(qc.getQueryState(key)?.fetchStatus).toBe("fetching");
  close();
  expect(qc.getQueryState(key)?.fetchStatus).toBe("idle");
  expect(qc.getQueryData<Message[]>(key)?.map((m) => m.id)).toEqual(["root"]);
  // The old answer comes after all: nothing takes it.
  answers[0]?.([msg({ id: "root" })]);
  const observer = new QueryObserver(qc, { queryKey: key, queryFn, refetchOnMount: "always" });
  const off = observer.subscribe(() => {});
  expect(answers).toHaveLength(2);
  answers[1]?.([msg({ id: "root" }), msg({ id: "r-1", threadId: "root" })]);
  await new Promise((r) => setTimeout(r, 5));
  expect(qc.getQueryData<Message[]>(key)?.map((m) => m.id)).toEqual(["root", "r-1"]);
  off();
});

test("a conversation whose last screen closed reads again when shown; one still open beside it keeps it as it is", async () => {
  const qc = new QueryClient();
  const list = keys.messages("o1", "c1");
  const lines = keys.channelThreads("o1", "c1", "all");
  qc.setQueryData(list, [msg({ id: "m-1" })]);
  qc.setQueryData(lines, { threads: [], nextCursor: null });
  const channel = openConversation(qc, "o1", "c1");
  const thread = openConversation(qc, "o1", "c1");
  thread();
  expect(qc.getQueryState(list)?.isInvalidated).toBe(false);
  channel();
  channel();
  expect(qc.getQueryState(list)?.isInvalidated).toBe(true);
  expect(qc.getQueryState(lines)?.isInvalidated).toBe(true);
  // Marked, never read while nothing shows it.
  expect(qc.getQueryState(list)?.fetchStatus).toBe("idle");
  // Opened again, counted from one: its next close marks it again.
  qc.setQueryData(list, [msg({ id: "m-1" })]);
  const again = openConversation(qc, "o1", "c1");
  expect(qc.getQueryState(list)?.isInvalidated).toBe(false);
  again();
  expect(qc.getQueryState(list)?.isInvalidated).toBe(true);
});

test("a list a screen kept current reads only what came after its newest message; anything else reads the whole page", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const at = (min: number) => `2026-11-08T21:${String(min).padStart(2, "0")}:00.000Z`;
  let server = [msg({ id: "m-1", createdAt: at(0) }), msg({ id: "m-2", createdAt: at(10), body: "antes" })];
  const asked: (string | undefined)[] = [];
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options: { after?: string; limit?: number } = {}) => {
        asked.push(options.after);
        const after = options.after;
        const list = after ? server.filter((m) => m.createdAt > after) : server;
        return list.slice(0, options.limit);
      },
    },
  } as unknown as ApiClient;
  const key = keys.messages("o1", "c1");
  const read = () => qc.fetchQuery({ ...messagesQuery(api, "o1", "c1"), staleTime: 0 });
  const ids = () => qc.getQueryData<Message[]>(key)?.map((m) => m.id);

  // A saved copy (an earlier run) and no screen: the whole page.
  qc.setQueryData(key, [msg({ id: "m-1", createdAt: at(0) })]);
  await read();
  expect(asked).toEqual([undefined]);
  // Open, but its first read since opening is still the whole page: from then on it is kept current.
  const close = openConversation(qc, "o1", "c1");
  await read();
  expect(asked).toEqual([undefined, undefined]);
  server = [...server.slice(0, 1), { ...server[1], body: "depois" } as Message, msg({ id: "m-3", createdAt: at(20) })];
  await read();
  // Only the newer ones, from a minute before the newest kept: the edit inside that minute comes too.
  expect(asked[2]).toBe("2026-11-08T21:09:00.000Z");
  expect(ids()).toEqual(["m-1", "m-2", "m-3"]);
  expect(qc.getQueryData<Message[]>(key)?.[1]?.body).toBe("depois");

  // Marked out of date (a long time away): the whole page again.
  await qc.invalidateQueries({ queryKey: key, refetchType: "none" });
  await read();
  expect(asked[3]).toBeUndefined();

  // More came than a page holds: what it read reaches no further than a page, so the whole latest page is read.
  server = Array.from({ length: 120 }, (_, i) =>
    msg({
      id: `n-${i}`,
      createdAt: `2026-11-08T22:${String(i % 60).padStart(2, "0")}:${String(Math.floor(i / 60)).padStart(2, "0")}.000Z`,
    }),
  );
  server.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  await read();
  expect(asked.slice(4).map((a) => a !== undefined)).toEqual([true, false]);
  expect(qc.getQueryData<Message[]>(key)).toHaveLength(100);

  // Its screen closed: whatever happened meanwhile reached no one, so the next read is whole, even once it opens again.
  close();
  const again = openConversation(qc, "o1", "c1");
  await read();
  expect(asked.at(-1)).toBeUndefined();
  again();
});

test("what the read of what is new says changed further up takes its place, never over what came live since it was asked for", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const at = (min: number) => `2026-11-08T21:${String(min).padStart(2, "0")}:00.000Z`;
  const line = (n: number, over: Partial<Message> = {}) =>
    msg({ id: `m-${n}`, body: `${n}`, createdAt: at(n), ...over });
  const edited = (n: number, body: string, min: number) => line(n, { body, editedAt: at(min) });
  const page = [1, 2, 3, 4, 5, 6, 7, 8, 50].map((n) => line(n));
  let changes: MessageChanges = { messages: [], gone: [] };
  let meanwhile = () => {};
  const asked: ("new" | "whole")[] = [];
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options: Parameters<ApiClient["chat"]["messages"]>[2] = {}) => {
        asked.push(options.after ? "new" : "whole");
        if (!options.after) return page;
        await Promise.resolve();
        meanwhile();
        options.onChanges?.(changes);
        return page.slice(-1);
      },
    },
  } as unknown as ApiClient;
  const key = keys.messages("o1", "c1");
  const read = async () => {
    const list = await qc.fetchQuery({ ...messagesQuery(api, "o1", "c1"), staleTime: 0 });
    return list.map((m) => `${m.id} ${m.body}`);
  };
  const close = openConversation(qc, "o1", "c1");
  page.splice(5, 1);
  await read();
  // m-6 is brought back; live, as the read is on its way: m-3 deleted, m-4 edited again, m-5 edited.
  changes = {
    messages: [edited(2, "dois", 51), edited(3, "três", 51), edited(4, "quatro", 51), line(6)],
    gone: ["m-5", "m-7"],
  };
  meanwhile = () =>
    qc.setQueryData<Message[]>(key, (list) =>
      list?.flatMap((m) => {
        if (m.id === "m-3") return [];
        if (m.id === "m-4") return [edited(4, "4, ao vivo", 52)];
        return [m.id === "m-5" ? edited(5, "5, ao vivo", 52) : m];
      }),
    );
  expect(await read()).toEqual(["m-1 1", "m-2 dois", "m-4 4, ao vivo", "m-5 5, ao vivo", "m-6 6", "m-8 8", "m-50 50"]);
  expect(asked).toEqual(["whole", "new"]);
  // Before the first of a short list, only the whole page says what stands there.
  meanwhile = () => {};
  changes = { messages: [line(0)], gone: [] };
  page.unshift(line(0));
  expect((await read())[0]).toBe("m-0 0");
  expect(asked).toEqual(["whole", "new", "new", "whole"]);
  close();
});

test("over the read of what is new: a message deleted live meanwhile stays gone, an edited one keeps the place its delete left", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const at = (min: number) => `2026-11-08T21:${String(min).padStart(2, "0")}:00.000Z`;
  const line = (n: number, over: Partial<Message> = {}) =>
    msg({ id: `m-${n}`, body: `${n}`, createdAt: at(n), ...over });
  let page = [line(1), line(2, { body: "dois", editedAt: at(9) }), line(3), line(49), line(50)];
  let changes: MessageChanges = { messages: [], gone: [] };
  let meanwhile = () => {};
  const asked: ("new" | "whole")[] = [];
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options: Parameters<ApiClient["chat"]["messages"]>[2] = {}) => {
        asked.push(options.after ? "new" : "whole");
        const answer = options.after ? page.slice(-2) : page;
        await Promise.resolve();
        meanwhile();
        options.onChanges?.(changes);
        return answer;
      },
    },
  } as unknown as ApiClient;
  const read = () => qc.fetchQuery({ ...messagesQuery(api, "o1", "c1"), staleTime: 0 });
  const close = openConversation(qc, "o1", "c1");
  await read();

  changes = { messages: [line(2, { body: "", editedAt: null, deleted: true })], gone: [] };
  meanwhile = () =>
    qc.setQueryData<Message[]>(keys.messages("o1", "c1"), (list) => list?.filter((m) => m.id !== "m-49"));
  const list = await read();
  expect(list.map((m) => m.id)).toEqual(["m-1", "m-2", "m-3", "m-50"]);
  expect(list[1]).toMatchObject({ body: "", deleted: true });

  // The first one gone: where the page starts now, only the whole page says.
  meanwhile = () => {};
  changes = { messages: [], gone: ["m-1"] };
  page = [line(0), ...page.slice(1)];
  expect((await read())[0]?.id).toBe("m-0");
  expect(asked).toEqual(["whole", "new", "new", "whole"]);
  close();
});

test("over the read of what is new: what was deleted live while it was out doesn't come back with its answer", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const at = (min: number) => `2026-11-08T21:${String(min).padStart(2, "0")}:00.000Z`;
  const line = (n: number, over: Partial<Message> = {}) =>
    msg({ id: `m-${n}`, body: `${n}`, createdAt: at(n), ...over });
  const quoting = (n: number, of: number) =>
    line(n, {
      meta: {
        replyTo: {
          messageId: `m-${of}`,
          threadId: null,
          author: { type: "person", id: "u1" },
          authorName: "Ada",
          excerpt: `${of}`,
        },
      },
    });
  let answer = [line(1), line(3)];
  let changes: MessageChanges = { messages: [], gone: [] };
  let meanwhile = () => {};
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options: Parameters<ApiClient["chat"]["messages"]>[2] = {}) => {
        const read = answer;
        await Promise.resolve();
        meanwhile();
        options.onChanges?.(changes);
        return read;
      },
    },
  } as unknown as ApiClient;
  const read = () => qc.fetchQuery({ ...messagesQuery(api, "o1", "c1"), staleTime: 0 });
  const close = openConversation(qc, "o1", "c1");
  await read();

  // The server answers before the deletes: m-2 brought back a moment ago, m-4, m-5 and what quotes them.
  answer = [line(3), line(4), line(5), quoting(6, 5), quoting(7, 3)];
  changes = { messages: [line(2)], gone: [] };
  const remove = (n: number) => removeMessage(qc, "o1", { channelId: "c1", threadId: null, messageId: `m-${n}` });
  meanwhile = () => {
    // m-4 is posted and deleted live; m-5 and m-2 are deleted without the list having had them.
    cacheMessage(qc, "o1", line(4));
    remove(4);
    remove(5);
    remove(2);
    // Deleted and brought back: it stays.
    remove(3);
    changeMessage(qc, "o1", line(3));
  };
  const list = await read();
  expect(list.map((m) => m.id)).toEqual(["m-1", "m-3", "m-6", "m-7"]);
  expect(list[2]?.meta?.replyTo).toMatchObject({ deleted: true, excerpt: "" });
  expect(list[3]?.meta?.replyTo).toMatchObject({ excerpt: "3" });
  close();
});

test("closing one conversation only invalidates that channel's threads, never another channel's prefetched threads", () => {
  const qc = new QueryClient();
  const c1Threads = keys.channelThreads("o1", "c1", "all");
  const c2Threads = keys.channelThreads("o1", "c2", "all");
  qc.setQueryData(c1Threads, { threads: [], nextCursor: null });
  qc.setQueryData(c2Threads, { threads: [], nextCursor: null });
  const close = openConversation(qc, "o1", "c1");
  close();
  expect(qc.getQueryState(c1Threads)?.isInvalidated).toBe(true);
  expect(qc.getQueryState(c2Threads)?.isInvalidated).toBe(false);
});

test("catchUpChannel with recent skips a duplicate read when a fresh messages fetch is already in flight", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls: { limit?: number }[] = [];
  const first = msg({ id: "m-1", createdAt: "2026-11-08T21:10:00.000Z" });
  let release!: (rows: Message[]) => void;
  const api = {
    chat: {
      messages: async (_o: string, _c: string, options: { limit?: number } = {}) => {
        calls.push({ limit: options.limit });
        if (calls.length === 1) {
          return new Promise<Message[]>((resolve) => {
            release = resolve;
          });
        }
        return [first];
      },
    },
  } as unknown as ApiClient;
  const key = keys.messages("o1", "c1");
  const observer = new QueryObserver(qc, {
    queryKey: key,
    queryFn: () => api.chat.messages("o1", "c1", { limit: 50 }),
    staleTime: 30_000,
  });
  const off = observer.subscribe(() => {});
  const pending = catchUpChannel(api, qc, "o1", "c1", { recent: 20 });
  release([first]);
  await pending;
  expect(calls).toHaveLength(1);
  expect(qc.getQueryData<Message[]>(key)?.map((m) => m.id)).toEqual(["m-1"]);
  off();
});
