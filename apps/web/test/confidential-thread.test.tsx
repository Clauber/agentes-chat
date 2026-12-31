import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ApiClient, Message, RecentPlace } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { showWorkspace } from "@/lib/start";
import { ADA_ID, createFakeApi, ENG_ID, GENERAL_ID, NOW, ORG_ID, seedDm, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import { renderApp, screen, settle } from "./render";
import { told } from "./told";

// A confidential thread is for its own agent alone (ADR 0190): one asked about the page from the extension's panel is
// told nothing of it (ADR 0341), what isn't posted there yet included, nor of its words where another screen has them.

afterEach(() => {
  cleanup();
  setSystemTime();
  localStorage.clear();
});

function seeded() {
  const state = seedState();
  return { state, root: state.messages.find((m) => m.id === "m-1") as Message };
}

test("an open confidential thread: neither its messages nor the reply being written in it", async () => {
  const { state, root } = seeded();
  root.meta = { confidential: true };
  state.messages.push(
    { ...root, id: "t-1", threadId: "m-1", author: { type: "agent", id: ADA_ID }, body: "O salário novo é 9 mil" },
    { ...root, id: "m-open", body: "Almoço às 13h?", meta: {}, createdAt: NOW.toISOString() },
  );
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, { api: createFakeApi(state) });
  await settle(8);
  const thread = within(screen().getByRole("complementary", { name: "Thread" }));
  const box = thread.getByRole("combobox", { name: "Responder na thread" });
  await act(async () => fireEvent.change(box, { target: { value: "Com bônus, 11 mil" } }));
  await settle(2);
  expect(thread.getByText("O salário novo é 9 mil")).toBeTruthy();
  expect(told()).not.toMatch(/9 mil|11 mil/);
  expect(told()).toContain("Almoço às 13h?");
});

test("a thread that turns confidential on screen: nor what its run shows in the conversation, at work or failed", async () => {
  const start = new Date(2026, 10, 6, 20, 17, 0);
  setSystemTime(start);
  const { state, root } = seeded();
  const r = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  await settle(5);
  const socket = r.sockets.last();
  await act(async () => socket.open());
  await settle(2);
  const run = { channelId: ENG_ID, threadId: null, runId: "r-live", agentId: ADA_ID };
  const ev = (event: Record<string, unknown>) =>
    act(async () => socket.push({ type: "event", channelId: ENG_ID, event: { ...run, ...event } }));
  await ev({ type: "agent.run", status: "running", triggerMessageId: "m-1" });
  await ev({ type: "agent.step", tool: "Read", said: "Vou somar o bônus aos 9 mil" });
  // The words of a step take a few seconds of work to show.
  setSystemTime(new Date(start.getTime() + 26_000));
  await act(async () => new Promise((done) => setTimeout(done, 1100)));
  await settle(2);
  expect(told()).toMatch(/o login está devolvendo 401[\s\S]*9 mil/);
  const changedMessage = { ...root, meta: { confidential: true } };
  await ev({ type: "message.created", messageId: "m-1", changed: true, changedMessage });
  await settle(2);
  const shown = () => document.body.textContent;
  expect(shown()).toContain("Vou somar o bônus aos 9 mil");
  expect(told()).not.toMatch(/o login está devolvendo 401|9 mil/);
  await ev({ type: "agent.tool", tool: "payroll_ana", toolUseId: "u-1" });
  await ev({ type: "agent.tool", tool: null, toolUseId: "u-1" });
  await ev({ type: "run.finished", status: "failed", error: "x" });
  await settle(3);
  expect(shown()).toContain("payroll ana");
  expect(told()).not.toContain("payroll ana");
});

/** What Ada said in the thread. People who may read it do so on every screen that lists it. */
const SAID = "O salário novo é 9 mil";
const reply = (over: Partial<Message> = {}): Message => ({
  id: "t-1",
  channelId: ENG_ID,
  threadId: "m-1",
  author: { type: "agent", id: ADA_ID },
  body: SAID,
  mentionedAgentIds: [],
  agentRunId: null,
  meta: { confidential: true },
  createdAt: NOW.toISOString(),
  ...over,
});
const press = async (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to press");
  await act(async () => fireEvent.click(el));
  await settle(6);
};
/** The person sees these words `times` over on the screen, and an agent is told none of them. */
function keptBack(times = 1, words = SAID) {
  expect(document.body.textContent?.split(words)).toHaveLength(times + 1);
  expect(told()).not.toContain(words);
}

describe("its words outside the thread", () => {
  const open = async (path: string, state: ReturnType<typeof seedState>, api: ApiClient = createFakeApi(state)) => {
    await renderApp(`/org/${ORG_ID}/${path}`, { api });
    await settle(10);
    return state;
  };

  test("the sidebar's last line of a conversation", async () => {
    const { state } = seeded();
    const channelId = seedDm(state, { type: "agent", id: ADA_ID }, { body: SAID });
    Object.assign(state.messages.find((m) => m.channelId === channelId) ?? {}, { meta: { confidential: true } });
    await open(`c/${GENERAL_ID}`, state);
    keptBack();
    expect(told()).toContain("Ada");
  });

  test("where I was: on Início, in ⌘K and in the toast that says it", async () => {
    const place: RecentPlace = {
      kind: "thread",
      channelId: ENG_ID,
      threadId: "m-1",
      title: "Quanto a Ana ganha?",
      channelName: "eng",
      with: null,
      issueNumber: null,
      artifactId: null,
      codeSessionId: null,
      at: new Date().toISOString(),
      did: "read",
      lastMessage: {
        author: { type: "agent", id: ADA_ID },
        excerpt: SAID,
        meta: { confidential: true },
        mediaKind: null,
        createdAt: NOW.toISOString(),
        mine: false,
      },
      unread: false,
      confidential: true,
    };
    const { state } = seeded();
    state.recents = [place];
    await open("home", state);
    keptBack();
    keptBack(1, "Quanto a Ana ganha?");
    await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
    await settle(4);
    expect(within(screen().getByRole("listbox")).getByText("Quanto a Ana ganha?")).toBeTruthy();
    keptBack(2, "Quanto a Ana ganha?");
    cleanup();

    showWorkspace(null);
    if (state.me?.organizations[0]) state.me.organizations[0].start = { page: "channel", channelId: GENERAL_ID };
    await renderApp("/", { api: createFakeApi(state) });
    await settle(10);
    expect(screen().getByText(/Você estava em/)).toBeTruthy();
    keptBack(1, "Quanto a Ana ganha?");
  });

  test("the unread page", async () => {
    const { state } = seeded();
    for (const c of state.channels)
      if (c.id === ENG_ID) Object.assign(c, { unreadCount: 1, lastReadAt: new Date(0).toISOString() });
    state.messages = [reply({ id: "m-new", threadId: null })];
    await open("unreads", state);
    keptBack();
  });

  test("the replies an inbox item groups", async () => {
    const { state } = seeded();
    state.messages.push(reply(), reply({ id: "t-2", body: "Com bônus, 11 mil" }));
    state.notifications = [
      notification({
        id: "n-1",
        kind: "thread_reply",
        actors: [{ type: "agent", id: ADA_ID }],
        count: 2,
        source: { channelId: ENG_ID, threadId: "m-1", label: "Folha" },
      }),
    ];
    await open("notifications", state);
    await press(document.querySelector('.ib-list [data-n="n-1"]'));
    keptBack();
    keptBack(1, "Com bônus, 11 mil");
  });

  test("a pinned one: the bar under the header, the list it opens and the column beside", async () => {
    const { state } = seeded();
    const message = reply();
    const api = createFakeApi(state);
    const pin = {
      messageId: message.id,
      channelId: ENG_ID,
      threadId: "m-1",
      pinnedByUserId: null,
      pinnedAt: "",
      message,
    };
    api.pins = { list: async () => [pin], pin: async () => pin, unpin: async () => {} };
    await open(`c/${ENG_ID}`, state, api);
    await press(screen().getByRole("button", { name: /^Mensagens fixadas \(/ }));
    expect(screen().getByRole("dialog", { name: "Mensagens fixadas em #eng" }).textContent).toContain(SAID);
    keptBack(3);
  });

  test("what a new thread takes from the conversation it began in", async () => {
    const { state } = seeded();
    const start = { firstMessageId: "t-1", lastMessageId: "t-1" };
    state.messages.push(
      reply({ threadId: null }),
      reply({
        id: "root",
        threadId: null,
        body: "Folha",
        meta: { threadStart: { ...start, title: "Folha", count: 1 } },
      }),
    );
    const api = createFakeApi(state);
    await api.threads.create(ORG_ID, { ...start, id: "root", channelId: ENG_ID, title: "Folha" } as Parameters<
      typeof api.threads.create
    >[1]);
    await open("threads/root", state, api);
    const context = await screen().findByRole("region", { name: "Contexto da thread" });
    await press(context.querySelector("[aria-expanded=false]"));
    expect(context.textContent).toContain(SAID);
    keptBack(2);
  });

  test("the request a coding thread opens with", async () => {
    const { state, root } = seeded();
    root.meta = { confidential: true };
    state.messages.push(
      reply({ id: "root", threadId: null, body: "Vou ver", meta: { codingTask: { id: "c-1", requestId: "m-1" } } }),
    );
    const api = createFakeApi(state);
    await state.openThread?.(ORG_ID, "root", NOW.toISOString());
    api.code.task = async () => ({
      id: "c-1",
      threadId: "root",
      title: "Fix login",
      project: "acme/shop",
      provider: "t3",
      state: "working",
      text: null,
      url: null,
      prUrl: null,
      prState: null,
      ci: null,
      canControl: true,
      updatedAt: NOW.toISOString(),
    });
    await open(`c/${ENG_ID}?thread=root`, state, api);
    const words = "o login está devolvendo 401";
    expect(screen().getByRole("complementary", { name: "Thread" }).textContent).toContain(words);
    keptBack(2, words);
  });

  test("the message I answer, over the box", async () => {
    const { state } = seeded();
    state.messages.push(
      reply({ threadId: null, meta: { confidential: true, workEnd: { id: "w-1", status: "done" } } }),
    );
    await open(`c/${ENG_ID}`, state);
    const row = document.querySelector('[data-message-id="t-1"]') as HTMLElement;
    await press(within(row).getByRole("button", { name: "Responder" }));
    keptBack(2);
  });

  test("its table in full screen", async () => {
    const { state } = seeded();
    state.messages = [reply({ threadId: null, body: "| Quem | Salário |\n| --- | --- |\n| Ana | 9 mil |" })];
    await open(`c/${ENG_ID}`, state);
    keptBack(1, "9 mil");
    await press(screen().getByRole("button", { name: "Tela cheia" }));
    expect(screen().getByRole("dialog", { name: "Tabela" }).textContent).toContain("9 mil");
    keptBack(2, "9 mil");
  });
});
