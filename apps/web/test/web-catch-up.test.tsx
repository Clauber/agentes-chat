import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type ApiClient, keys, type Message, messagesQuery, openConversation } from "@agenteschat/client";
import { focusManager, InfiniteQueryObserver, QueryClient, QueryObserver } from "@tanstack/react-query";
import { act, cleanup } from "@testing-library/react";
import { STALE_MS } from "@/app/query-client";
import * as catchUps from "@/realtime/catch-up";
import { ADA_ID, ATLAS_ID, ENG_ID, GENERAL_ID, ORG_ID } from "./fake-api";
import { renderApp, screen, settle } from "./render";
import { watchedApi } from "./watched-api";

/*
 * The socket back after a gap: each query on screen is read as it always was, but in order and a few at a time: first
 * what the person sees and what waits on them, the rest later, almost nothing in a hidden tab.
 */

const { createCatchUp, FIRST_AT_ONCE, REST_AFTER_MS, REST_AT_ONCE } = catchUps;
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

function tab(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  Object.defineProperty(document, "hidden", { value: state === "hidden", configurable: true });
  // As in a browser: the document's own listeners first, then the window's.
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
  focusManager.setFocused(undefined);
});

describe("the whole app", () => {
  /** The rest waits this long here, long enough to tell it from the first reads. */
  const REST_MS = 1_200;
  let real: { mockRestore(): void };
  beforeEach(() => {
    real = spyOn(catchUps, "createCatchUp").mockImplementation((qc, orgId) =>
      createCatchUp(qc, orgId, { restAfterMs: [REST_MS, REST_MS] }),
    );
  });
  afterEach(() => real.mockRestore());

  /** #eng open with `panel`, after #general and a DM the pool keeps. */
  async function open(panel: { agent?: string; thread?: string } = { agent: ADA_ID }) {
    const watched = watchedApi();
    const { services, router, sockets } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: watched.api });
    const qc = services.queryClient;
    // The app's own (`createQueryClient`).
    qc.setDefaultOptions({ queries: { retry: false, staleTime: STALE_MS, refetchOnWindowFocus: false } });
    await act(async () => sockets.last().open());
    const go = async (to: string, params: object, search: object = {}) => {
      await act(() => router.navigate({ to, params: { orgId: ORG_ID, ...params }, search } as never));
      await settle(8);
    };
    const confirm = () => act(async () => sockets.last().push({ type: "subscribed", channelId: ENG_ID }));
    await go("/org/$orgId/dm/agent/$agentId", { agentId: ATLAS_ID });
    await go("/org/$orgId/c/$channelId", { channelId: ENG_ID }, panel);
    await confirm();
    await pause(700);
    /** The socket closes with `code` and is back, its channel confirmed; forgets what was asked before. */
    const reconnect = async (code: number, meanwhile = () => {}) => {
      await act(async () => sockets.last().drop(code));
      meanwhile();
      await pause(650);
      watched.asked.length = 0;
      watched.calls.length = 0;
      await act(async () => sockets.last().open());
      await confirm();
    };
    const messageReads = () =>
      watched.calls
        .filter((c) => c.name === "chat.messages")
        .map(({ args }) => {
          const { threadId, limit, after } = args[2] as { threadId?: string; limit: number; after?: string };
          const what = after ? "new" : limit;
          return `${args[1] === ENG_ID ? "eng" : String(args[1])}${threadId ? "/thread" : ""}:${what}`;
        });
    return { ...watched, qc, go, sockets, reconnect, messageReads };
  }

  const SOON = [
    "calls.ringing",
    "notifications.waiting",
    "notifications.list",
    "notifications.talkAsks",
    "missions.list",
    "browser.agentHandoff",
    "agents.activeRuns",
    "chat.channels",
    "dms.list",
    "approvals.list",
  ];
  const LATE = ["agents.detail", "agents.brain", "wiki.tree", "machines.list", "orgs.overview"];

  for (const [name, code] of [
    ["a short gap", 1001],
    ["a long one", 1012],
  ] as const)
    test(`${name}: what is seen and what waits on me read first, the rest later, each once`, async () => {
      const app = await open();
      await app.reconnect(code);
      await pause(900);
      const soon = [...app.asked];
      expect(soon).toEqual(expect.arrayContaining(SOON));
      expect(app.messageReads()).toEqual(expect.arrayContaining(["eng:20", "eng:100"]));
      // Neither the agent's page in the panel nor the lists around.
      for (const late of LATE) expect(soon).not.toContain(late);
      // The conversation goes ahead of what waits on me, and that ahead of the sidebar's lists.
      const order = ["chat.messages", "notifications.waiting", "chat.channels"].map((c) => soon.indexOf(c));
      expect(order).toEqual(order.toSorted((x, y) => x - y));
      await pause(1_200);
      console.info(`${name}: ${soon.length} requests in the first second, ${app.asked.length} in all`);
      expect(app.asked).toEqual(expect.arrayContaining(LATE));
      // One conversation, whichever the pool keeps: its news, then its page.
      expect(app.messageReads().sort()).toEqual(["eng:100", "eng:20"]);
      const asks = app.calls.filter((c) => c.name !== "chat.messages").map((c) => c.name + JSON.stringify(c.args));
      expect(asks.filter((a, i) => asks.indexOf(a) !== i)).toEqual([]);
    }, 15_000);

  test("a conversation kept in the background reads when it is shown, with what was said meanwhile", async () => {
    const app = await open({});
    await app.reconnect(1001, () => {
      app.state.messages.push({
        ...(app.state.messages[0] as Message),
        id: "m-gap",
        channelId: GENERAL_ID,
        threadId: null,
        body: "Enviado durante a queda",
        createdAt: new Date().toISOString(),
      });
    });
    await pause(200);
    expect(app.messageReads().every((r) => r.startsWith("eng:"))).toBe(true);
    await app.go("/org/$orgId/c/$channelId", { channelId: GENERAL_ID });
    expect(app.messageReads()).toContain(`${GENERAL_ID}:100`);
    expect(screen().getAllByText("Enviado durante a queda").length).toBeGreaterThan(0);
  }, 15_000);

  for (const code of [1001, 1012])
    test(`a hidden tab (${code}) reads what its title counts, and the rest once it shows, each once`, async () => {
      const app = await open();
      const before = document.title;
      await act(async () => tab("hidden"));
      await app.reconnect(code, () => {
        const dm = app.state.dms[0];
        if (!dm) throw new Error("the seed's DM");
        app.state.dms[0] = { ...dm, unread: 3 };
      });
      await pause(300);
      // Only the call that may ring, which is over before anyone looks.
      expect(app.asked).toEqual(["calls.ringing"]);
      expect(document.title).toBe(before);
      await pause(1_300);
      expect(app.asked.slice(1).sort()).toEqual(["chat.channels", "dms.list", "notifications.count"]);
      const total = (title: string) => Number(/^\((\d+)\)/.exec(title)?.[1] ?? 0);
      expect(total(document.title)).toBe(3);
      app.asked.length = 0;
      app.calls.length = 0;
      await act(async () => tab("visible"));
      await pause(300);
      console.info(`hidden (${code}), once shown: ${app.asked.length} requests`);
      expect(app.asked).toEqual(expect.arrayContaining([...LATE, "agents.activeRuns"]));
      // The person came back at a moment of their own: the page behind them doesn't wait, only for what goes first.
      expect(app.asked.indexOf("agents.detail")).toBeGreaterThan(app.asked.indexOf("notifications.waiting"));
      expect(app.messageReads()).toEqual(expect.arrayContaining(["eng:20", "eng:100"]));
      // Read meanwhile, and nothing hid since.
      expect(app.asked).not.toContain("chat.channels");
    }, 15_000);

  test("a hidden tab's conversation has no hole once it shows, however many came live after the gap", async () => {
    const app = await open({});
    // Read whole while open: from here on the page asks only for what is new.
    await app.reconnect(1001);
    await pause(200);
    await act(async () => tab("hidden"));
    const said = (id: string, body: string, ago: number) =>
      ({
        ...(app.state.messages[0] as Message),
        id,
        channelId: ENG_ID,
        threadId: null,
        mentionedAgentIds: [],
        body,
        createdAt: new Date(Date.now() - ago).toISOString(),
      }) as Message;
    await app.reconnect(1001, () => app.state.messages.push(said("m-gap", "Enviado durante a queda", 300_000)));
    await pause(200);
    // More than its news reach back: what came live says nothing of what came before.
    for (let i = 0; i < 120; i++) {
      const live = said(`m-live-${i}`, "Enviado depois", (120 - i) * 2_000);
      app.state.messages.push(live);
      const event = { type: "message.created", channelId: ENG_ID, messageId: live.id, message: live };
      await act(async () => app.sockets.last().push({ type: "event", channelId: ENG_ID, event }));
    }
    expect(app.asked).not.toContain("chat.messages");
    await act(async () => tab("visible"));
    await pause(300);
    // Older pages are asked for from the oldest message held: one missing after it would never be read.
    const there = app.state.messages.filter((m) => m.channelId === ENG_ID && !m.threadId).map((m) => m.id);
    const held = (app.qc.getQueryData<Message[]>(keys.messages(ORG_ID, ENG_ID)) ?? []).map((m) => m.id);
    expect(held).toEqual(there.slice(-held.length));
  }, 15_000);
});

describe("the rest", () => {
  const msg = (id: string, over: Partial<Message> = {}) =>
    ({ id, channelId: "c1", body: id, createdAt: "2026-01-01T00:00:00.000Z", reactions: [], ...over }) as Message;

  /** A client that shows these keys, each read noted, held (`hold`) until its turn in `waiting`, failing while `server.down`. */
  function shows(...shown: (readonly unknown[])[]) {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: STALE_MS } },
    });
    const server = { down: false };
    const reads: string[] = [];
    const waiting: (() => void)[] = [];
    const lists = new Map<string, unknown>();
    let held = false;
    const show = (queryKey: readonly unknown[]) => {
      const name = queryKey.slice(2).join("/");
      return new QueryObserver(qc, {
        queryKey,
        queryFn: async () => {
          reads.push(name);
          if (server.down) throw new Error("no answer");
          const answer = lists.get(name) ?? [];
          if (held) await new Promise<void>((r) => waiting.push(r));
          return answer;
        },
      }).subscribe(() => {});
    };
    for (const key of shown) qc.setQueryData(key, []);
    const offs = shown.map(show);
    return {
      qc,
      reads,
      lists,
      show,
      hold: (on = true) => (held = on),
      server,
      waiting,
      close: () => {
        for (const off of offs) off();
      },
    };
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const REST = 60;
  const soon = { restAfterMs: [REST, REST] as const, hidden: () => false };
  const agentPages = (n: number) => Array.from({ length: n }, (_, i) => keys.agentDetail("o1", `a${i}`));
  const page = keys.agentDetail("o1", "a1");
  const marked = (s: ReturnType<typeof shows>, key: readonly unknown[]) => s.qc.getQueryState(key)?.isInvalidated;

  test("first the conversation, then what waits on someone, the sidebar's lists and me, a few at a time", async () => {
    const order = [
      [keys.messages("o1", "c1"), keys.thread("o1", "c1", "m1")],
      [
        // The conversation's news wait for its reads under way: left for later, a second gap could fall among them.
        keys.channelMembers("o1", "c1"),
        keys.consultations("o1", "c1"),
        keys.followUps("o1", "c1"),
        keys.channelThreads("o1", "c1", "all"),
        keys.poll("o1", "p1"),
        keys.approval("o1", "ap1"),
      ],
      [
        keys.issueActivity("o1", "i1"),
        keys.waiting("o1"),
        keys.notificationList("o1", "all"),
        keys.missionPart("o1", "ms1", "decisions"),
        keys.talkAsks("o1", "c1"),
        keys.agentBrowserHandoff("o1", "a1"),
        keys.joinRequests("o1"),
        ["org", "o1", "calls", "live"],
        keys.computerSetup("o1"),
      ],
      [keys.channels("o1"), keys.approvals("o1"), keys.sidebarView("o1")],
      [keys.me],
    ];
    const s = shows(keys.missionPart("o1", "ms1", "files"), ...order.toReversed().flat());
    const catchUp = createCatchUp(s.qc, "o1", soon);
    s.hold();
    catchUp.run(true);
    await wait(5);
    expect(s.reads).toHaveLength(FIRST_AT_ONCE);
    s.hold(false);
    for (const go of s.waiting.splice(0)) go();
    await wait(20);
    const name = (k: readonly unknown[]) => k.slice(2).join("/");
    for (const group of order) expect(s.reads.splice(0, group.length).sort()).toEqual(group.map(name).sort());
    expect(s.reads).toEqual([]);
    catchUp.stop();
    s.close();
  });

  test("the rest waits 5 to 30 seconds, and goes three at a time", async () => {
    expect(REST_AFTER_MS).toEqual([5_000, 30_000]);
    const s = shows(...agentPages(8));
    const catchUp = createCatchUp(s.qc, "o1", soon);
    s.hold();
    catchUp.run(true);
    await wait(20);
    expect(s.reads).toEqual([]);
    await wait(REST);
    expect(s.reads).toHaveLength(REST_AT_ONCE);
    // One the person opens before its turn.
    s.hold(false);
    await s.qc.refetchQueries({ queryKey: keys.agentDetail("o1", "a3") });
    s.hold();
    for (const go of s.waiting.splice(0)) go();
    await wait(10);
    expect(s.reads).toHaveLength(1 + 2 * REST_AT_ONCE);
    expect(new Set(s.reads).size).toBe(1 + 2 * REST_AT_ONCE);
    catchUp.stop();
    s.close();
  });

  test("a read with no answer holds nobody back", async () => {
    const s = shows(...agentPages(8));
    const catchUp = createCatchUp(s.qc, "o1", { ...soon, slowMs: 30 });
    s.hold();
    catchUp.run(true);
    await wait(REST + 150);
    expect(new Set(s.reads).size).toBe(8);
    expect(s.reads).toHaveLength(8);
    catchUp.stop();
    s.close();
  });

  test("read as before: one that left before the gap is replaced by one that leaves now", async () => {
    const s = shows(keys.waiting("o1"));
    const catchUp = createCatchUp(s.qc, "o1", soon);
    s.hold();
    void s.qc.refetchQueries({ queryKey: keys.waiting("o1") });
    await wait(5);
    s.lists.set("notifications/waiting", ["new"]);
    s.hold(false);
    catchUp.run(true);
    for (const go of s.waiting.splice(0)) go();
    await wait(REST + 30);
    expect(s.qc.getQueryData<unknown>(keys.waiting("o1"))).toEqual(["new"]);
    expect(s.reads).toHaveLength(2);
    catchUp.stop();
    s.close();
  });

  test("what an event or a tap changed is still read, one read meanwhile isn't", async () => {
    const s = shows(keys.issues("o1"), keys.wikiTree("o1"), page);
    const catchUp = createCatchUp(s.qc, "o1", soon);
    catchUp.run(false);
    s.qc.setQueryData(keys.issues("o1"), [{ id: "from an event" }]);
    // The person opens a page that shows the Wiki too, and an event asks for the agent, still out at its turn.
    const again = s.show(keys.wikiTree("o1"));
    await wait(10);
    s.hold();
    void s.qc.invalidateQueries({ queryKey: page });
    await wait(5);
    expect(s.reads).toEqual(["wiki/tree", "agent/a1/detail"]);
    s.hold(false);
    await wait(REST + 20);
    expect(s.reads).toEqual(["wiki/tree", "agent/a1/detail", "issues"]);
    again();
    catchUp.stop();
    s.close();
  });

  /** A change shown at once, as the app's hooks do it; the server refuses it when `refuse` is called. */
  function tap(qc: QueryClient, key: readonly unknown[]) {
    let refuse = () => {};
    const answer = new Promise<void>((_, no) => (refuse = () => no(new Error("refused"))));
    const done = qc
      .getMutationCache()
      .build(qc, {
        mutationFn: () => answer,
        onMutate: async () => {
          await qc.cancelQueries({ queryKey: key });
          const before = qc.getQueryData(key);
          qc.setQueryData(key, ["mine"]);
          return before;
        },
        onError: (_error, _vars, before) => qc.setQueryData(key, before),
      })
      .execute(undefined)
      .catch(() => {});
    return () => {
      refuse();
      return done;
    };
  }

  const refusals = {
    "a read landed meanwhile": async (s: ReturnType<typeof shows>) => {
      const refuse = tap(s.qc, page);
      await wait(1);
      await s.qc.refetchQueries({ queryKey: page });
      return refuse;
    },
    "it stopped the read": async (s: ReturnType<typeof shows>) => {
      s.hold();
      await wait(REST + 10);
      expect(s.reads).toHaveLength(1);
      s.hold(false);
      return tap(s.qc, page);
    },
    "it stopped the read of more than it changes": async (s: ReturnType<typeof shows>) => {
      s.hold();
      await wait(REST + 10);
      s.hold(false);
      return tap(s.qc, page.slice(0, 2));
    },
    "its turn came meanwhile": async (s: ReturnType<typeof shows>) => {
      const refuse = tap(s.qc, page);
      await wait(REST + 10);
      // The answer could be older than the change, and take it off the screen.
      expect(s.reads).toEqual([]);
      expect(s.qc.getQueryData<unknown>(page)).toEqual(["mine"]);
      return refuse;
    },
  };
  for (const [when, change] of Object.entries(refusals))
    test(`a refused change leaves what the server says, not what was there before the gap: ${when}`, async () => {
      const s = shows(page);
      s.lists.set("agent/a1/detail", ["now"]);
      const catchUp = createCatchUp(s.qc, "o1", soon);
      catchUp.run(false);
      const refuse = await change(s);
      await refuse();
      await wait(5);
      expect(s.qc.getQueryData<unknown>(page)).toEqual(["now"]);
      const asked = s.reads.length;
      await wait(REST + 10);
      expect(s.reads).toHaveLength(asked);
      catchUp.stop();
      s.close();
    });

  test("a change refused after a short gap has the open conversation's page read whole, not only what is new", async () => {
    const asked: string[] = [];
    const api = {
      chat: {
        messages: async (_org: string, _channel: string, { after }: { after?: string }) => {
          asked.push(after ? "new" : "whole");
          return [msg("m-1")];
        },
      },
    } as unknown as ApiClient;
    const qc = new QueryClient();
    const close = openConversation(qc, "o1", "c1");
    const off = new QueryObserver(qc, messagesQuery(api, "o1", "c1")).subscribe(() => {});
    await wait(5);
    const catchUp = createCatchUp(qc, "o1", soon);
    catchUp.run(false);
    const refuse = tap(qc, keys.messages("o1", "c1"));
    await wait(5);
    expect(asked).toEqual(["whole", "new"]);
    await refuse();
    await wait(5);
    expect(asked).toEqual(["whole", "new", "whole"]);
    off();
    close();
    catchUp.stop();
  });

  test("one the server refused isn't asked again each time the tab shows", async () => {
    const s = shows(keys.waiting("o1"));
    const catchUp = createCatchUp(s.qc, "o1", soon);
    s.server.down = true;
    catchUp.run(true);
    await wait(10);
    catchUp.shown();
    await wait(20);
    expect(s.reads).toEqual(["notifications/waiting"]);
    expect(marked(s, keys.waiting("o1"))).toBe(true);
    catchUp.stop();
    s.close();
  });

  test("a list's next page isn't a read of the list", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: STALE_MS } } });
    const reads: number[] = [];
    const list = new InfiniteQueryObserver(qc, {
      queryKey: keys.audit("o1", {}),
      queryFn: async ({ pageParam }) => reads.push(pageParam),
      initialPageParam: 0,
      getNextPageParam: () => 1,
    });
    const off = list.subscribe(() => {});
    await wait(5);
    const catchUp = createCatchUp(qc, "o1", soon);
    catchUp.run(false);
    await list.fetchNextPage();
    expect(reads).toEqual([0, 1]);
    await wait(REST + 20);
    expect(reads).toEqual([0, 1, 0, 1]);
    off();
    catchUp.stop();
  });

  test("one no longer on screen at its turn is marked, not read", async () => {
    const s = shows(keys.wikiTree("o1"));
    const messages = keys.messages("o1", "c1");
    s.qc.setQueryData(page, {});
    s.qc.setQueryData(messages, []);
    const closes = [s.show(page), s.show(messages)];
    let away = true;
    const catchUp = createCatchUp(s.qc, "o1", { ...soon, hidden: () => away });
    catchUp.run(false);
    for (const close of closes) close();
    s.qc.setQueryData(page, { name: "from an event" });
    away = false;
    catchUp.shown();
    await wait(20);
    expect(s.reads).toEqual(["wiki/tree"]);
    expect([page, messages].map((k) => marked(s, k))).toEqual([true, true]);
    // An event after its turn doesn't make it fresh: shown again, it reads.
    s.qc.setQueryData(page, { name: "from a later event" });
    closes.push(s.show(page));
    await wait(5);
    expect(s.reads).toEqual(["wiki/tree", "agent/a1/detail"]);
    catchUp.stop();
    s.close();
  });

  test("a short gap marks only what is on screen, a conversation's page only in a hidden tab; a long one all", async () => {
    const messages = keys.messages("o1", "c1");
    const s = shows(messages, page);
    s.qc.setQueryData(keys.wikiTree("o1"), []);
    s.qc.setQueryData(keys.agentDetail("o2", "a1"), {});
    let away = false;
    const catchUp = createCatchUp(s.qc, "o1", { ...soon, hidden: () => away });
    catchUp.run(false);
    expect([messages, page, keys.wikiTree("o1")].map((k) => marked(s, k))).toEqual([false, true, false]);
    away = true;
    catchUp.run(false);
    expect([messages, page, keys.wikiTree("o1")].map((k) => marked(s, k))).toEqual([true, true, false]);
    catchUp.run(true);
    expect([messages, page, keys.wikiTree("o1")].map((k) => marked(s, k))).toEqual([true, true, true]);
    expect(marked(s, keys.agentDetail("o2", "a1"))).toBe(false);
    catchUp.stop();
    s.close();
  });

  test("a long gap drops the reactions heard live, a short one keeps them", async () => {
    const s = shows();
    const liked = keys.reactions("o1", "m1");
    s.qc.setQueryData(liked, []);
    const catchUp = createCatchUp(s.qc, "o1", soon);
    catchUp.run(false);
    expect(s.qc.getQueryData<unknown>(liked)).toEqual([]);
    catchUp.run(true);
    expect(s.qc.getQueryData(liked)).toBeUndefined();
    catchUp.stop();
  });

  test("an open conversation's page asks only for what is new after a short gap, whole while a long one is owed", async () => {
    const asked: string[] = [];
    const api = {
      chat: {
        messages: async (_org: string, _channel: string, { after }: { after?: string }) => {
          asked.push(after ? "new" : "whole");
          return [msg("m-1")];
        },
      },
    } as unknown as ApiClient;
    const qc = new QueryClient();
    const close = openConversation(qc, "o1", "c1");
    const off = new QueryObserver(qc, messagesQuery(api, "o1", "c1")).subscribe(() => {});
    await wait(5);
    let away = false;
    const catchUp = createCatchUp(qc, "o1", { ...soon, hidden: () => away });
    catchUp.run(false);
    await wait(10);
    expect(asked).toEqual(["whole", "new"]);
    away = true;
    catchUp.run(true);
    // A short gap follows, and a message heard live takes the page's mark away.
    catchUp.run(false);
    qc.setQueryData<Message[]>(keys.messages("o1", "c1"), (list) => [...(list ?? []), msg("m-2")]);
    away = false;
    catchUp.shown();
    await wait(10);
    expect(asked).toEqual(["whole", "new", "whole"]);
    off();
    close();
    catchUp.stop();
  });

  test("a hidden tab reads the three lists it counts, late; the rest once shown, with no wait", async () => {
    const counted = [keys.channels("o1"), keys.dms("o1"), keys.notificationCount("o1")];
    const s = shows(...counted, keys.agents("o1"), keys.waiting("o1"), page);
    let away = true;
    const catchUp = createCatchUp(s.qc, "o1", { restAfterMs: [REST, REST], hidden: () => away });
    catchUp.run(true);
    await wait(20);
    expect(s.reads).toEqual([]);
    await wait(REST);
    expect(s.reads.sort()).toEqual(["channels", "dms", "notifications/count"]);
    s.reads.length = 0;
    s.hold();
    away = false;
    catchUp.shown();
    await wait(10);
    expect(s.reads).toEqual(["notifications/waiting", "agents"]);
    for (const go of s.waiting.splice(0)) go();
    await wait(20);
    expect(s.reads).toEqual(["notifications/waiting", "agents", "agent/a1/detail"]);
    catchUp.stop();
    s.close();
  });

  test("a tab hidden while the rest waits reads it once it shows again", async () => {
    const s = shows(page);
    let away = false;
    const catchUp = createCatchUp(s.qc, "o1", { ...soon, hidden: () => away });
    catchUp.run(false);
    away = true;
    await wait(REST + 20);
    expect(s.reads).toEqual([]);
    away = false;
    catchUp.shown();
    await wait(20);
    expect(s.reads).toEqual(["agent/a1/detail"]);
    catchUp.stop();
    s.close();
  });

  test("shown just before its socket is back, the tab doesn't wait for the rest either", async () => {
    const s = shows(page);
    const catchUp = createCatchUp(s.qc, "o1", { restAfterMs: [5_000, 5_000], hidden: () => false });
    catchUp.shown();
    catchUp.run(true);
    await wait(20);
    expect(s.reads).toEqual(["agent/a1/detail"]);
    catchUp.stop();
    s.close();
  });

  test("a second gap starts over with everything on screen, also what was read or is being read", async () => {
    const s = shows(keys.waiting("o1"), ...agentPages(5));
    const catchUp = createCatchUp(s.qc, "o1", soon);
    catchUp.run(true);
    await wait(10);
    s.hold();
    await wait(REST);
    expect(s.reads).toHaveLength(1 + REST_AT_ONCE);
    s.hold(false);
    s.reads.length = 0;
    catchUp.run(false);
    for (const go of s.waiting.splice(0)) go();
    await wait(20);
    expect(s.reads).toEqual(["notifications/waiting"]);
    await wait(REST + 10);
    expect(s.reads).toHaveLength(6);
    expect(new Set(s.reads).size).toBe(6);
    catchUp.stop();
    s.close();
  });
});
