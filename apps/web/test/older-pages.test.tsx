import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type ChannelEvent, keys, type Message, type MessageChanges } from "@agenteschat/client";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { JUMP_TO_MESSAGE } from "@/components/NotificationOpen";
import * as catchUps from "@/realtime/catch-up";
import { createFakeApi, ENG_ID, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { layOutRows } from "./fake-layout";
import { renderApp, screen, settle } from "./render";

// The pages above a conversation's latest page (older ones read on scrolling up, or the page around a message): every
// message between the first shown and the last shows, once, whatever order the reads land in.

let ownLayout = () => {};
beforeEach(() => {
  ownLayout = layOutRows();
});
afterEach(() => {
  ownLayout();
  cleanup();
});

const START = Date.now() - 86_400_000;
const far = (i: number): Message => ({
  id: `far-${i}`,
  channelId: GENERAL_ID,
  threadId: null,
  author: { type: "person" as const, id: "u-joao" },
  body: `Mensagem ${i}`,
  mentionedAgentIds: [],
  agentRunId: null,
  createdAt: new Date(START + i * 1000).toISOString(),
});
const add = (state: { messages: Message[] }, from: number, to: number) => {
  for (let i = from; i < to; i++) state.messages.push(far(i));
};

/** `again`: the pages above read again after a gap, as much as a read holds. */
type Read = "latest" | "before" | "after" | "around" | "again";
/** #general with `n` messages, one a second; its reads in `reads`, and one of a kind in `held` waits for `release`. */
function longChannel(n: number) {
  const state = seedState();
  add(state, 0, n);
  const api = createFakeApi(state);
  const real = api.chat.messages;
  const held = new Set<Read>();
  const waiting = new Map<Read, () => void>();
  const reads: Read[] = [];
  /** What the read of what is new says changed. */
  const changes: MessageChanges = { messages: [], gone: [] };
  api.chat.messages = async (orgId, channelId, options = {}) => {
    const newer = options.limit === 200 ? "again" : "after";
    const kind: Read = options.around ? "around" : options.after ? newer : options.before ? "before" : "latest";
    if (channelId === GENERAL_ID && !options.threadId) {
      reads.push(kind);
      if (held.has(kind)) await new Promise<void>((go) => waiting.set(kind, go));
    }
    options.onChanges?.(changes);
    return real(orgId, channelId, options);
  };
  const release = async (kind: Read) => {
    await waitFor(() => expect(waiting.has(kind)).toBe(true), { timeout: 4000 });
    held.delete(kind);
    await act(async () => waiting.get(kind)?.());
    waiting.delete(kind);
    await settle(10);
  };
  return { state, api, real, held, release, reads, changes };
}
/** Opens elsewhere with #general's saved copy (its newest 50, out of date) and the server's page held. */
async function savedCopy(c: ReturnType<typeof longChannel>) {
  const { services, router } = await renderApp(`/org/${ORG_ID}/issues`, { api: c.api });
  const key = keys.messages(ORG_ID, GENERAL_ID);
  services.queryClient.setQueryData(key, (await c.real(ORG_ID, GENERAL_ID, {})).slice(350));
  await services.queryClient.invalidateQueries({ queryKey: key, refetchType: "none" });
  c.held.add("latest");
  return router;
}

/** The first and the last far-back row shown, checked to hold every one between them once. */
function shown() {
  const at = [...document.querySelectorAll(".channel__messages [data-message-id^='far-']")].map((r) =>
    Number(r.getAttribute("data-message-id")?.slice("far-".length)),
  );
  expect(at).toEqual(at.map((_, i) => (at[0] ?? 0) + i));
  return [at[0], at.at(-1)];
}
const row = (id: string) => document.querySelector(`[data-message-id="${id}"]`);
const toLatest = () =>
  document.querySelector(".channel__latest-btn[aria-label='Ir para as mensagens mais recentes']") as HTMLElement;
const latestShown = () => toLatest()?.closest(".channel__latest")?.hasAttribute("data-shown") ?? false;

/** The list (the conversation's unless given), 500 px tall, as tall inside as its messages. */
function layout(el = document.querySelector(".channel__messages") as HTMLElement) {
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 500 });
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => el.querySelectorAll(".ac-msg").length * 40,
  });
  return el;
}
/** A wheel up to the list's top: older pages are asked for. */
async function up(el: HTMLElement) {
  await act(async () => {
    fireEvent.wheel(el, { deltaY: -120 });
    el.scrollTop = 0;
    fireEvent.scroll(el);
  });
  await settle(10);
}
/** A wheel down to the list's end: away from the latest page, newer pages are asked for. */
async function down(el: HTMLElement) {
  await act(async () => {
    fireEvent.wheel(el, { deltaY: 120 });
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    fireEvent.scroll(el);
  });
  await settle(10);
}
const go = async (
  router: Awaited<ReturnType<typeof renderApp>>["router"],
  channelId: string,
  search: { m?: string; thread?: string; tm?: string } = {},
) => {
  await act(() => router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId }, search }));
  await settle(12);
};

describe("older pages above a latest page read whole", () => {
  test("back in the conversation after more came: it opens at its end, the pages read before don't stand above it", async () => {
    const c = longChannel(400);
    const { router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    await up(layout());
    expect(shown()).toEqual([250, 399]);
    await go(router, ENG_ID);
    add(c.state, 400, 430);
    // Closed meanwhile, its latest page is read whole as it opens again: the newest 100, from far-330.
    await go(router, GENERAL_ID);
    await waitFor(() => expect(row("far-429")).not.toBeNull(), { timeout: 4000 });
    expect(shown()).toEqual([330, 429]);
    await up(layout());
    expect(shown()).toEqual([280, 429]);
  }, 15_000);

  test("read up there when the latest page is read whole past them: they stay, apart, and scrolling down joins them", async () => {
    const c = longChannel(400);
    const { services } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const list = layout();
    // Two pages up: each lands above what the person reads, who reads far-250 now.
    await up(list);
    await up(list);
    expect(shown()).toEqual([200, 399]);
    // 150 more than the page holds, and something marks the page out of date: the newest 100, from far-450.
    add(c.state, 400, 550);
    await act(() => services.queryClient.invalidateQueries({ queryKey: keys.messages(ORG_ID, GENERAL_ID) }));
    await settle(10);
    expect(shown()).toEqual([200, 299]);
    expect(latestShown()).toBe(true);
    for (let i = 0; i < 4; i++) await down(list);
    expect(shown()).toEqual([200, 549]);
  }, 15_000);

  test("a message edited, deleted or brought back up there changes where it stands", async () => {
    const c = longChannel(160);
    const { sockets } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const socket = sockets.last();
    await act(async () => socket.open());
    await act(async () => socket.push({ type: "subscribed", channelId: GENERAL_ID }));
    await up(layout());
    expect(shown()).toEqual([10, 159]);
    const hear = async (event: ChannelEvent) => {
      await act(async () => socket.push({ type: "event", channelId: GENERAL_ID, event }));
      await settle(4);
    };
    const changed = (message: Message): ChannelEvent => ({
      type: "message.created",
      channelId: GENERAL_ID,
      messageId: message.id,
      changed: true,
      changedMessage: message,
    });
    await hear(changed({ ...far(20), body: "Outras palavras" }));
    expect(row("far-20")?.textContent).toContain("Outras palavras");
    await hear({ type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: "far-30" });
    expect(row("far-30")).toBeNull();
    await hear(changed(far(30)));
    expect(shown()).toEqual([10, 159]);
    // Older than every page read: it comes with its own.
    await hear(changed(far(2)));
    expect(shown()).toEqual([10, 159]);
    // Too long for its event: read alone.
    c.state.messages = c.state.messages.map((m) =>
      m.id === "far-25" ? { ...m, body: "Um texto longo", editedAt: m.createdAt } : m,
    );
    await hear({ type: "message.created", channelId: GENERAL_ID, messageId: "far-25", threadId: null, changed: true });
    await waitFor(() => expect(row("far-25")?.textContent).toContain("Um texto longo"));
    await hear({ type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: "far-25" });
    expect(row("far-25")).toBeNull();
    await hear({ type: "message.created", channelId: GENERAL_ID, messageId: "far-25", threadId: null, changed: true });
    await waitFor(() => expect(shown()).toEqual([10, 159]));
    // Deleted, then a reply comes under it: its place is back.
    await hear({ type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: "far-40" });
    expect(row("far-40")).toBeNull();
    const reply = { ...far(161), id: "late", threadId: "far-40" };
    await hear({
      type: "message.created",
      channelId: GENERAL_ID,
      messageId: "late",
      threadId: "far-40",
      message: reply,
    });
    expect(row("far-40")?.textContent).toContain("Mensagem apagada");
    expect(shown()).toEqual([10, 159]);
  }, 30_000);

  /** #general with `n` messages of mine, live. */
  async function mineLive(n: number) {
    const c = longChannel(n);
    for (const m of c.state.messages) if (m.channelId === GENERAL_ID) m.author = { type: "person", id: "u-walter" };
    const { sockets } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const socket = sockets.last();
    await act(async () => socket.open());
    await act(async () => socket.push({ type: "subscribed", channelId: GENERAL_ID }));
    await settle(6);
    const gone = async (id: string) => {
      const event: ChannelEvent = { type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: id };
      await act(async () => socket.push({ type: "event", channelId: GENERAL_ID, event }));
      await settle(6);
    };
    const remove = async (id: string) => {
      await act(async () => fireEvent.contextMenu(row(id)?.querySelector(".ac-msg__text") as Element));
      await settle(2);
      await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: "Apagar mensagem" })));
      await settle(6);
    };
    return { ...c, gone, remove };
  }
  const there = (id: string) => row(id) !== null;
  const ends = () => {
    const rows = [...document.querySelectorAll(".channel__messages [data-message-id^='far-']")];
    return [rows[0], rows.at(-1)].map((r) => r?.getAttribute("data-message-id"));
  };

  test("a full latest page that lost a message is still a page: older ones come", async () => {
    const heard = await mineLive(400);
    await heard.gone("far-399");
    expect(shown()).toEqual([300, 398]);
    await up(layout());
    expect(shown()).toEqual([250, 398]);
    cleanup();

    const own = await mineLive(400);
    await own.remove("far-390");
    expect(there("far-390")).toBe(false);
    await up(layout());
    expect(ends()).toEqual(["far-250", "far-399"]);
  }, 30_000);

  test("the latest page's first message deleted: the pages above lead into the next one, and stay", async () => {
    const { gone } = await mineLive(400);
    await up(layout());
    expect(shown()).toEqual([250, 399]);
    await gone("far-300");
    expect(there("far-300")).toBe(false);
    expect(ends()).toEqual(["far-250", "far-399"]);
  }, 15_000);

  test("a message of mine deleted up there leaves at once, and comes back if the server refuses", async () => {
    const { api, remove } = await mineLive(160);
    await up(layout());
    expect(shown()).toEqual([10, 159]);
    await remove("far-20");
    expect(there("far-20")).toBe(false);
    api.chat.deleteMessage = async () => {
      await new Promise((done) => setTimeout(done, 1));
      expect(there("far-30")).toBe(false);
      throw new Error("down");
    };
    await remove("far-30");
    expect(row("far-30")?.textContent).toContain("Mensagem 30");
    expect(there("far-20")).toBe(false);
  }, 15_000);

  test("a thread opened at a reply beside them: the latest page read whole leaves the thread as it was", async () => {
    const c = longChannel(400);
    // Two of my replies under far-390, a short thread.
    for (const [i, id] of ["r-1", "r-2"].entries())
      c.state.messages.push({
        ...far(390),
        id,
        threadId: "far-390",
        author: { type: "person", id: "u-walter" },
        createdAt: new Date(START + 390_100 + i * 100).toISOString(),
      });
    const { services, router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    await up(layout());
    expect(shown()).toEqual([250, 399]);
    await go(router, GENERAL_ID, { thread: "far-390", tm: "r-2" });
    const panel = () => document.querySelector(".thread-panel .channel__messages") as HTMLElement;
    await waitFor(() => expect(panel()?.querySelector('[data-message-id="r-2"]')).not.toBeNull(), { timeout: 4000 });
    add(c.state, 400, 401);
    await act(() => services.queryClient.invalidateQueries({ queryKey: keys.messages(ORG_ID, GENERAL_ID) }));
    await settle(10);
    // Scrolled, the thread reads none of the conversation's pages: nothing of it was apart.
    await down(layout(panel()));
    expect(c.reads).not.toContain("after");
  }, 15_000);
});

describe("events missed while the connection was lost", () => {
  /** #general with `n` messages, its socket lost and back (`lose`): `meanwhile` happens on the server alone. */
  async function live(n: number) {
    const c = longChannel(n);
    const { sockets, router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    const confirm = () => act(async () => sockets.last().push({ type: "subscribed", channelId: GENERAL_ID }));
    await settle(10);
    await act(async () => sockets.last().open());
    await confirm();
    await settle(10);
    const lose = async (meanwhile: () => void, code = 1006) => {
      await act(async () => sockets.last().drop(code));
      meanwhile();
      await act(() => new Promise((r) => setTimeout(r, 650)));
      c.reads.length = 0;
      await act(async () => sockets.last().open());
      await confirm();
      await act(() => new Promise((r) => setTimeout(r, 100)));
      await settle(10);
    };
    const hear = async (event: ChannelEvent) => {
      await act(async () => sockets.last().push({ type: "event", channelId: GENERAL_ID, event }));
      await settle(4);
    };
    /** The server ends and hands the socket to the next one, with nothing missed. */
    const move = async () => {
      const old = sockets.last();
      await act(async () => old.push({ type: "move" }));
      const next = sockets.last();
      expect(next).not.toBe(old);
      await act(async () => next.open());
      await act(async () => next.push({ type: "ready", orgId: ORG_ID, userId: "me" }));
      await act(async () => next.push({ type: "subscribed", channelId: GENERAL_ID }));
      await act(async () => old.push({ type: "pong" }));
      await act(() => new Promise((r) => setTimeout(r, 100)));
      await settle(10);
    };
    const again = () => c.reads.filter((r) => r === "again");
    return { ...c, lose, move, hear, again, router };
  }
  const edited = (i: number, body: string): Message => ({ ...far(i), body, editedAt: new Date().toISOString() });
  const says = (c: { state: { messages: Message[] } }, now: Message) => {
    c.state.messages = c.state.messages.map((m) => (m.id === now.id ? now : m));
  };
  const back = (c: { state: { messages: Message[] } }, i: number) => {
    c.state.messages = [...c.state.messages, far(i)].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  };
  const goes = (c: { state: { messages: Message[] } }, id: string) => {
    c.state.messages = c.state.messages.filter((m) => m.id !== id);
  };

  test("the pages above say what was edited, deleted or brought back meanwhile, in one read more", async () => {
    const c = await live(160);
    // One of them the last before the latest page.
    for (const id of ["far-40", "far-59"]) goes(c, id);
    await up(layout());
    for (const id of ["far-40", "far-59"]) expect(row(id)).toBeNull();
    await c.lose(() => {
      says(c, edited(20, "Outras palavras"));
      goes(c, "far-30");
      back(c, 40);
      back(c, 59);
    });
    expect(row("far-20")?.textContent).toContain("Outras palavras");
    expect(row("far-30")).toBeNull();
    for (const id of ["far-40", "far-59"]) expect(row(id)).not.toBeNull();
    expect(c.again()).toHaveLength(1);
  }, 15_000);

  test("the conversation's first message brought back meanwhile shows, where all of it was read", async () => {
    const c = await live(130);
    goes(c, "far-0");
    await up(layout());
    expect(shown()).toEqual([1, 129]);
    await c.lose(() => back(c, 0));
    expect(shown()).toEqual([0, 129]);
  }, 15_000);

  test("a thread open beside them changes nothing of it", async () => {
    const c = await live(160);
    await up(layout());
    await go(c.router, GENERAL_ID, { thread: "far-150" });
    await c.lose(() => goes(c, "far-20"));
    expect(row("far-20")).toBeNull();
    expect(row("far-21")).not.toBeNull();
    expect(c.again()).toHaveLength(1);
  }, 15_000);

  test("one read more for every 200 of them, and none with no older page or when only the socket moved", async () => {
    const c = await live(400);
    const asks = async (again: number) => {
      await c.lose(() => {}, 1012);
      expect(c.reads.toSorted()).toEqual([...Array(again).fill("again"), "latest", "latest"]);
    };
    await asks(0);
    const list = layout();
    await up(list);
    await asks(1);
    for (let i = 0; i < 4; i++) await up(list);
    await asks(2);
    c.reads.length = 0;
    await c.move();
    expect(c.reads).toEqual([]);
  }, 30_000);

  test("back in the conversation, the pages kept from before still say it", async () => {
    const c = await live(160);
    await up(layout());
    await c.lose(() => says(c, edited(20, "Outras palavras")), 1012);
    await go(c.router, ENG_ID);
    await go(c.router, GENERAL_ID);
    expect(shown()).toEqual([10, 159]);
    expect(row("far-20")?.textContent).toContain("Outras palavras");
  }, 15_000);

  test("left before they were read again: read once the conversation is back, after its latest page", async () => {
    const c = await live(160);
    await up(layout());
    c.held.add("latest");
    await c.lose(() => says(c, edited(20, "Outras palavras")), 1012);
    await go(c.router, ENG_ID);
    expect(c.again()).toHaveLength(0);
    c.reads.length = 0;
    await go(c.router, GENERAL_ID);
    expect(c.reads).toEqual(["latest"]);
    await c.release("latest");
    await waitFor(() => expect(row("far-20")?.textContent).toContain("Outras palavras"));
    expect(c.again()).toHaveLength(1);
  }, 15_000);

  test("more than one read holds: one after the other, and what changes live meanwhile stays", async () => {
    const c = await live(400);
    const list = layout();
    for (let i = 0; i < 5; i++) await up(list);
    expect(shown()).toEqual([50, 399]);
    c.held.add("again");
    const waits = async () => waitFor(() => expect(c.again()).toHaveLength(1));
    await c.lose(() => {
      says(c, edited(60, "Durante a queda"));
      says(c, edited(280, "Durante a queda"));
      says(c, edited(70, "Durante a queda"));
    }, 1012);
    await waits();
    // Heard after the read left, which the server answered before it.
    goes(c, "far-80");
    await c.hear({ type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: "far-80" });
    back(c, 80);
    await c.hear({
      type: "message.created",
      channelId: GENERAL_ID,
      messageId: "far-70",
      threadId: null,
      changed: true,
      changedMessage: edited(70, "Ao vivo"),
    });
    await waits();
    await c.release("again");
    await settle(20);
    expect(c.again()).toHaveLength(2);
    expect(row("far-60")?.textContent).toContain("Durante a queda");
    expect(row("far-280")?.textContent).toContain("Durante a queda");
    expect(row("far-70")?.textContent).toContain("Ao vivo");
    expect(row("far-80")).toBeNull();
  }, 30_000);

  test("gone to a message further back meanwhile: the rest isn't asked for, and what was read adds nothing", async () => {
    const c = await live(400);
    const list = layout();
    for (let i = 0; i < 5; i++) await up(list);
    c.held.add("again");
    await c.lose(() => {}, 1012);
    await waitFor(() => expect(c.again()).toHaveLength(1));
    await act(async () => window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE, { detail: "far-20" })));
    await waitFor(() => expect(row("far-20")).not.toBeNull());
    const before = shown();
    await c.release("again");
    expect(c.again()).toHaveLength(1);
    expect(shown()).toEqual(before);
  }, 30_000);

  test("gone to a message further back before their turn: they aren't asked for", async () => {
    const { createCatchUp } = catchUps;
    const later = spyOn(catchUps, "createCatchUp").mockImplementation((qc, orgId) =>
      createCatchUp(qc, orgId, { restAfterMs: [1_500, 1_500] }),
    );
    try {
      const c = await live(400);
      await up(layout());
      await c.lose(() => {}, 1012);
      await act(async () => window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE, { detail: "far-20" })));
      await waitFor(() => expect(row("far-20")).not.toBeNull());
      await act(() => new Promise((r) => setTimeout(r, 1_800)));
      expect(c.again()).toHaveLength(0);
    } finally {
      later.mockRestore();
    }
  }, 15_000);

  test("gone to another conversation meanwhile: the rest isn't asked for until the conversation is back", async () => {
    const c = await live(400);
    const list = layout();
    for (let i = 0; i < 5; i++) await up(list);
    c.held.add("again");
    await c.lose(() => says(c, edited(60, "Outras palavras")), 1012);
    await waitFor(() => expect(c.again()).toHaveLength(1));
    await go(c.router, ENG_ID);
    await c.release("again");
    expect(c.again()).toHaveLength(1);
    await go(c.router, GENERAL_ID);
    await waitFor(() => expect(row("far-60")?.textContent).toContain("Outras palavras"));
  }, 30_000);

  test("a second gap while they are read: what each of them hid shows", async () => {
    const c = await live(160);
    await up(layout());
    c.held.add("again");
    await c.lose(() => says(c, edited(20, "Na primeira")), 1012);
    await waitFor(() => expect(c.again()).toHaveLength(1));
    c.held.clear();
    await c.lose(() => says(c, edited(21, "Na segunda")));
    expect(row("far-20")?.textContent).toContain("Na primeira");
    expect(row("far-21")?.textContent).toContain("Na segunda");
    expect(c.again()).toHaveLength(1);
  }, 15_000);

  test("the latest page's first message gone in a short gap: the pages above stay joined to it", async () => {
    const c = await live(160);
    await up(layout());
    // Read whole after the first gap: from here on, the latest page asks only for what is new.
    await c.lose(() => {});
    c.changes.gone = ["far-60"];
    await c.lose(() => goes(c, "far-60"));
    expect(c.reads).toContain("after");
    expect(row("far-60")).toBeNull();
    for (const id of ["far-10", "far-59", "far-61", "far-159"]) expect(row(id)).not.toBeNull();
  }, 15_000);

  test("around a message far back, its page is read again and nothing else joins it", async () => {
    const c = await live(400);
    layout();
    await act(async () => window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE, { detail: "far-120" })));
    await waitFor(() => expect(row("far-120")).not.toBeNull());
    const before = shown();
    await c.lose(() => says(c, edited(121, "Outras palavras")), 1012);
    expect(row("far-121")?.textContent).toContain("Outras palavras");
    expect(shown()).toEqual(before);
    expect(c.again()).toHaveLength(1);
  }, 15_000);

  test("refused, they stay as they were", async () => {
    const c = await live(160);
    await up(layout());
    const read = c.api.chat.messages;
    c.api.chat.messages = async (orgId, channelId, options = {}) => {
      const page = await read(orgId, channelId, options);
      if (options.limit === 200) throw new ApiError(403, "forbidden", "Not allowed");
      return page;
    };
    await c.lose(() => goes(c, "far-20"), 1012);
    expect(c.again()).toHaveLength(1);
    expect(shown()).toEqual([10, 159]);
  }, 15_000);

  test("a hidden tab asks for them once it shows", async () => {
    const c = await live(160);
    await up(layout());
    const tab = (state: "hidden" | "visible") =>
      act(async () => {
        Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
        Object.defineProperty(document, "hidden", { value: state === "hidden", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("visibilitychange"));
      });
    try {
      await tab("hidden");
      await c.lose(() => goes(c, "far-30"));
      expect(c.reads).toEqual([]);
      await tab("visible");
      await waitFor(() => expect(row("far-30")).toBeNull());
      expect(c.again()).toHaveLength(1);
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
      Reflect.deleteProperty(document, "hidden");
    }
  }, 15_000);
});

describe("a page on its way when the pages above go", () => {
  test("the round button back to the latest: an older and a newer page landing after it add nothing", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}?m=far-150`, { api: c.api });
    await waitFor(() => expect(row("far-150")?.hasAttribute("data-message-focus")).toBe(true), { timeout: 4000 });
    await settle(6);
    expect(shown()).toEqual([50, 249]);
    const list = layout();
    c.held.add("before");
    c.held.add("after");
    await up(list);
    await down(list);
    await act(async () => fireEvent.click(toLatest()));
    await settle(6);
    expect(shown()).toEqual([300, 399]);
    await c.release("before");
    expect(shown()).toEqual([300, 399]);
    await c.release("after");
    expect(shown()).toEqual([300, 399]);
    // The next page up reads above the latest one.
    await up(list);
    expect(shown()).toEqual([250, 399]);
  }, 15_000);

  test("a link to a message far back: an older page asked for before it lands with nothing", async () => {
    const c = longChannel(400);
    const { router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    c.held.add("before");
    await up(layout());
    await go(router, GENERAL_ID, { m: "far-50" });
    await waitFor(() => expect(row("far-50")).not.toBeNull(), { timeout: 4000 });
    expect(shown()).toEqual([0, 149]);
    await c.release("before");
    expect(shown()).toEqual([0, 149]);
  }, 15_000);
});

describe("a saved copy's newest 50", () => {
  test("scrolled up before the server's page lands: once it does, older pages still come", async () => {
    const c = longChannel(400);
    await go(await savedCopy(c), GENERAL_ID);
    expect(shown()).toEqual([350, 399]);
    await up(layout());
    await c.release("latest");
    expect(shown()).toEqual([300, 399]);
    await up(layout());
    expect(shown()).toEqual([250, 399]);
  }, 15_000);

  test("opened at a message far back over it: scrolling up reads above the page around the message at once", async () => {
    const c = longChannel(400);
    await go(await savedCopy(c), GENERAL_ID, { m: "far-150" });
    await waitFor(() => expect(row("far-150")).not.toBeNull(), { timeout: 4000 });
    expect(shown()).toEqual([50, 249]);
    await up(layout());
    expect(shown()).toEqual([0, 249]);
    await c.release("latest");
  }, 15_000);
});

describe("the round button from far up", () => {
  // The test DOM asks for reduced motion: these glide.
  let media: { mockRestore(): void } | undefined;
  beforeEach(() => {
    const real = window.matchMedia.bind(window);
    media = spyOn(window, "matchMedia").mockImplementation((query: string) =>
      query.includes("reduce")
        ? ({
            matches: false,
            media: query,
            addEventListener() {},
            removeEventListener() {},
          } as unknown as MediaQueryList)
        : real(query),
    );
  });
  afterEach(() => media?.mockRestore());
  /** The list's glides: where each started and where it was headed. */
  function glides(list: HTMLElement) {
    const seen: { from: number; to: number }[] = [];
    list.scrollTo = ((o: ScrollToOptions) => {
      if (o.behavior === "smooth") seen.push({ from: list.scrollTop, to: o.top ?? 0 });
    }) as typeof list.scrollTo;
    return seen;
  }

  test("300 messages up: back to the latest page with no page read, a screen above its end, and one glide down", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const list = layout();
    for (let i = 0; i < 20 && (shown()[0] ?? 0) > 100; i++) await up(list);
    expect(shown()).toEqual([100, 399]);
    const seen = glides(list);
    const readsBefore = c.reads.length;
    await act(async () => fireEvent.click(toLatest()));
    await settle(6);
    expect(shown()).toEqual([300, 399]);
    // At most the latest page again: no chain of newer pages on the way down.
    expect(c.reads.slice(readsBefore).filter((r) => r !== "latest")).toEqual([]);
    expect(c.reads.slice(readsBefore).length).toBeLessThanOrEqual(1);
    expect(seen).toEqual([{ from: list.scrollHeight - 2 * 500, to: list.scrollHeight }]);
  }, 15_000);

  test("away from the latest page (opened at a message far back): no newer page read on the way", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}?m=far-150`, { api: c.api });
    await waitFor(() => expect(row("far-150")).not.toBeNull(), { timeout: 4000 });
    await settle(6);
    const list = layout();
    const seen = glides(list);
    const readsBefore = c.reads.length;
    await act(async () => fireEvent.click(toLatest()));
    await settle(6);
    expect(shown()).toEqual([300, 399]);
    expect(c.reads.slice(readsBefore).filter((r) => r === "after" || r === "before")).toEqual([]);
    // The rows' effect may glide too, in the same commit (a new last row, once the page has settled): the leap's glide
    // runs last and wins.
    expect(seen.at(-1)).toEqual({ from: list.scrollHeight - 2 * 500, to: list.scrollHeight });
  }, 15_000);

  test("sending from there: the message is at the end at once, with no glide to wait for", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const list = layout();
    for (let i = 0; i < 20 && (shown()[0] ?? 0) > 100; i++) await up(list);
    const seen = glides(list);
    const box = document.querySelector<HTMLTextAreaElement>("[id^=composer-]");
    if (!box) throw new Error("no composer");
    await act(async () => fireEvent.change(box, { target: { value: "Sent from far up" } }));
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await settle(6);
    expect(list.textContent).toContain("Sent from far up");
    expect(shown()[0]).toBeGreaterThanOrEqual(300);
    expect(seen).toEqual([]);
    expect(list.scrollTop).toBe(list.scrollHeight);
  }, 15_000);

  test("Safari, still bouncing at the top as a page lands: the place is held, no other page is asked for, and the button waits for the end of the bounce", async () => {
    const supports = spyOn(Object.getPrototypeOf(CSS) as typeof CSS, "supports").mockImplementation(
      (property: string) => property !== "overflow-anchor",
    );
    try {
      const c = longChannel(400);
      await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
      await settle(10);
      const list = layout();
      await up(list);
      await waitFor(() => expect(list.scrollTop).toBe(50 * 40));
      const before = shown()[0] ?? 0;
      c.held.add("before");
      const pull = async (to = -30) => {
        await act(async () => {
          fireEvent.wheel(list, { deltaY: Math.min(-20, to - list.scrollTop) });
          list.scrollTop = to;
          fireEvent.scroll(list);
        });
        await settle(4);
      };
      await pull(200);
      await pull();
      await c.release("before");
      expect(shown()[0]).toBe(before - 50);
      // What WebKit would take back is never written: the rows are shown lower instead.
      expect(list.scrollTop).toBe(-30);
      expect(list.style.getPropertyValue("--anchor-held")).toBe(`${-50 * 40}px`);
      const reads = c.reads.length;
      await pull();
      expect(c.reads.length).toBe(reads);
      const seen = glides(list);
      await act(async () => fireEvent.click(toLatest()));
      await settle(4);
      expect(seen).toEqual([]);
      expect(list.scrollTop).toBe(-30);
      await act(async () => {
        list.scrollTop = 0;
        fireEvent.scroll(list);
      });
      await waitFor(() => expect(seen).toEqual([{ from: list.scrollHeight - 2 * 500, to: list.scrollHeight }]));
      expect(list.dataset.anchorHeld).toBeUndefined();
      expect(shown()).toEqual([300, 399]);
    } finally {
      supports.mockRestore();
    }
  }, 15_000);

  test("a little above the end: it glides from where it is", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    const list = layout();
    const rows = shown();
    const from = list.scrollHeight - 500 - 600;
    await act(async () => {
      list.scrollTop = from;
      fireEvent.wheel(list, { deltaY: -120 });
      fireEvent.scroll(list);
    });
    await settle(4);
    const seen = glides(list);
    await act(async () => fireEvent.click(toLatest()));
    await settle(6);
    expect(shown()).toEqual(rows);
    expect(seen).toEqual([{ from, to: list.scrollHeight }]);
  }, 15_000);
});

describe("opened with a new reply in a thread and nothing new at the end", () => {
  /** #general read to its end, then a reply from someone else under `root`; Threads lists that thread. */
  function threadReplied(root: number) {
    const c = longChannel(400);
    const reply = { ...far(1000), id: "reply", threadId: `far-${root}` };
    c.state.messages.push(reply);
    const general = c.state.channels.find((x) => x.id === GENERAL_ID);
    if (general) Object.assign(general, { unreadCount: 1, lastReadAt: new Date(START + 500_000).toISOString() });
    const real = c.api.threads.inChannel;
    c.api.threads.inChannel = async (orgId, channelId, filters) =>
      channelId === GENERAL_ID && filters?.tab !== "archived"
        ? { threads: [await c.api.threads.get(orgId, `far-${root}`)], nextCursor: null }
        : real(orgId, channelId, filters);
    return c;
  }

  test("a root older than the latest page: it opens at its end, with no page read around that root", async () => {
    const c = threadReplied(5);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(12);
    layout();
    await settle(6);
    expect(c.reads).not.toContain("around");
    expect(row("far-5")).toBeNull();
    expect(row("far-399")).not.toBeNull();
  }, 15_000);

  test("a root in the latest page: still brought into view, from the rows already there", async () => {
    const c = threadReplied(390);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(12);
    expect(c.reads).not.toContain("around");
    expect(row("far-390")).not.toBeNull();
  }, 15_000);
});

describe("a link to a message the lists here don't hold", () => {
  const toasts = () => [...document.querySelectorAll(".ac-toast")].map((x) => x.textContent);
  const lit = (id: string) => row(id)?.hasAttribute("data-message-focus");

  test("the latest page is behind the server: it is read again, and the message shows with what is around it", async () => {
    const c = longChannel(400);
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    expect(shown()).toEqual([300, 399]);
    // Written while nothing told this screen, and gone to from it.
    add(c.state, 400, 420);
    await act(async () => window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE, { detail: "far-410" })));
    await waitFor(() => expect(lit("far-410")).toBe(true), { timeout: 4000 });
    expect(shown()[1]).toBe(419);
    expect(toasts()).toEqual([]);
  }, 15_000);

  test("another link opened while the first is on its way: the first one's failure says and moves nothing", async () => {
    const c = longChannel(400);
    const { router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    c.held.add("around");
    await go(router, GENERAL_ID, { m: "far-gone" });
    await go(router, GENERAL_ID, { m: "far-390" });
    await waitFor(() => expect(lit("far-390")).toBe(true), { timeout: 4000 });
    await c.release("around");
    expect(toasts()).toEqual([]);
    expect(shown()).toEqual([300, 399]);
  }, 15_000);

  test("a reply above the thread's newest page is read, and stays when the thread is read again; a gone one says so", async () => {
    const c = longChannel(400);
    for (let i = 0; i < 450; i++)
      c.state.messages.push({
        ...far(399),
        id: `r-${i}`,
        body: `Resposta ${i}`,
        threadId: "far-399",
        createdAt: new Date(START + 400_000 + i * 1000).toISOString(),
      });
    const { services, router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: c.api });
    await settle(10);
    await go(router, GENERAL_ID, { thread: "far-399", tm: "r-20" });
    await waitFor(() => expect(lit("r-20")).toBe(true), { timeout: 4000 });
    const replies = () => document.querySelectorAll(".thread-panel [data-message-id^='r-']").length;
    expect(replies()).toBe(450);
    expect(toasts()).toEqual([]);
    await act(() => services.queryClient.invalidateQueries({ queryKey: keys.thread(ORG_ID, GENERAL_ID, "far-399") }));
    await settle(10);
    expect(replies()).toBe(450);
    await go(router, GENERAL_ID, { thread: "far-399", tm: "r-gone" });
    await waitFor(() => expect(toasts()).toHaveLength(1), { timeout: 4000 });
  }, 30_000);
});
