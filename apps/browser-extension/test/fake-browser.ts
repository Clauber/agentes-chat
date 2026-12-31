/**
 * The real panel over a browser and a server that are both made up: the tab in front, the extension's worker, the tools
 * on the page and the conversations by agent. Every call it makes is kept, in order. For the panel's own tests.
 */
import { BROWSER_DEVICE_PATH, type BrowserAgent } from "@agenteschat/adapters/browser-device";
import { attachDom } from "@agenteschat/ui/testing/dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ChatApproval, ChatMessage, ChatPage } from "../src/conversations";
import type { Answer, FromPage, Message, ToPage, View } from "../src/protocol";

// The panel reads the language and the theme as it loads.
attachDom();
const { Panel } = await import("../src/panel");

export type { ChatPage };

const SERVER = "https://app.example.com";
export const nina: BrowserAgent = { id: "nina", name: "Nina", role: "Sales" };
export const dev: BrowserAgent = { id: "dev", name: "Dev", role: "Engineering" };

type Tab = { id: number; url: string; title: string };
/** The words selected on a page and its fields, or `null` while it doesn't answer. */
type Glance = { selection: string; fields: number; isOwn?: boolean } | null;
export type Call = { route: string; body: Record<string, unknown> };
type Said = { clientId: string; pages: []; draft?: boolean; team?: string[]; attachments?: string[] };
type Answers = (body: Record<string, unknown>) => Response | undefined | Promise<Response | undefined>;

function heard<A extends unknown[]>() {
  const all = new Set<(...args: A) => unknown>();
  return {
    addListener: (listener: (...args: A) => unknown) => void all.add(listener),
    removeListener: (listener: (...args: A) => unknown) => void all.delete(listener),
    tell: (...args: A) => {
      for (const listener of [...all]) listener(...args);
    },
  };
}

function storage(name: string, changed: ReturnType<typeof heard<[object, string]>>, kept: Record<string, unknown>) {
  const onChanged = heard<[object]>();
  const tell = (changes: object) => {
    onChanged.tell(changes);
    changed.tell(changes, name);
  };
  return {
    onChanged,
    get: async (key: string) => (key in kept ? { [key]: kept[key] } : {}),
    set: async (values: Record<string, unknown>) => {
      Object.assign(kept, values);
      tell(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])));
    },
    remove: async (key: string) => {
      delete kept[key];
      tell({ [key]: {} });
    },
  };
}

const empty = (): ChatPage => ({ channelId: null, messages: [], approvals: [], runs: [], unanswered: null });
let count = 0;
export const message = (from: "person" | "agent", body: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `message-${++count}`,
  author: { type: from, id: null },
  body,
  createdAt: new Date().toISOString(),
  meta: {},
  ...more,
});

/** A request an agent waits on, and the conversation with its card. */
export function waiting(more: Partial<ChatApproval>): ChatPage {
  const asked = message("person", "Go on");
  const card = message("agent", "", { meta: { approvalId: "ask" } });
  const ask = {
    ...{ id: "ask", runId: "run", messageId: card.id, tool: "a_tool", words: "Do it", status: "pending" },
    ...{ params: {}, why: null, canDecide: true, email: null, inApp: false, code: null, rows: [] },
    ...more,
  } as ChatApproval;
  return { ...empty(), channelId: "dm", messages: [asked, card], approvals: [ask] };
}

export function fakeBrowser(options: { agents?: BrowserAgent[]; chats?: Record<string, ChatPage>; tabs?: Tab[] } = {}) {
  const agents = options.agents ?? [nina];
  const tabs = options.tabs ?? [{ id: 1, url: "https://shop.example.com/orders", title: "Orders" }];
  const chats = Object.fromEntries(agents.map(({ id }) => [id, options.chats?.[id] ?? empty()]));
  let front = tabs[0]?.id;
  let view: View = {
    server: SERVER,
    profile: { id: "browser", name: "Browser", workspace: "Shop", orgId: "org", agents, paused: false },
    ...{ online: true, tabs: [], working: [], recent: [] },
  };
  const calls: Call[] = [];
  /** What the panel asked of the worker, and what it told the tools on the page. */
  const asked: Message[] = [];
  const toPage: ToPage[] = [];
  const opened: string[] = [];
  const glances = new Map<number, Glance | Promise<Glance>>();
  const sights = new Map<number, string | null>();
  /** Tabs with another document on its way: what is put in one is gone with the document it still has. */
  const loading = new Set<number>();
  const answers = new Map<string, Answers>();
  const [changed, activated, focused] = [heard<[object, string]>(), heard(), heard()];
  const updated = heard<[number, object, object]>();
  const told = heard<[object, object]>();
  const pageSaid = heard<[FromPage]>();
  const local: Record<string, unknown> = { credential: { server: SERVER, token: "token" } };
  const listeners = { onActivated: activated, onUpdated: updated };
  let events: ReadableStreamDefaultController<Uint8Array> | undefined;
  /** The window of the panel opened last: each asks for its own as it opens. */
  let home = { id: 1, type: "normal" };
  /** How far this computer's clock runs ahead of the server's. */
  let ahead = 0;

  const worker = {
    share: (message: Extract<Message, { type: "share" }>): Answer => {
      const { agentIds, tabId, origin } = message;
      const missing = agentIds.filter((id) => !view.tabs.some((tab) => tab.agentId === id && tab.tabId === tabId));
      const title = tabs.find((tab) => tab.id === tabId)?.title ?? "";
      const added = missing.map((agentId) => ({ tabId, agentId, origin, title, handle: `${agentId}-${tabId}` }));
      view = { ...view, tabs: [...view.tabs, ...added] };
      return { ...view, seen: {} };
    },
  };
  /** A step in the worker's answer to a share: one that never comes, or a refusal. */
  let shares: (message: Extract<Message, { type: "share" }>) => Answer | Promise<Answer> = worker.share;

  const chrome = {
    runtime: {
      id: "extension",
      onMessage: told,
      sendMessage: async (message: Message) => {
        asked.push(message);
        try {
          return { ok: true, value: structuredClone(message.type === "share" ? await shares(message) : view) };
        } catch (error) {
          return { ok: false, issue: (error as Error).message };
        }
      },
    },
    storage: { local: storage("local", changed, local), session: storage("session", changed, {}), onChanged: changed },
    tabs: {
      ...listeners,
      query: async ({ active, url }: { active?: boolean; url?: string }) =>
        url ? [] : tabs.filter((tab) => !active || tab.id === front).map((tab) => ({ ...tab, windowId: 1 })),
      create: async ({ url }: { url: string }) => void opened.push(url),
      connect: (tabId: number) => ({
        onMessage: pageSaid,
        onDisconnect: heard(),
        postMessage: (message: ToPage) => {
          toPage.push(message);
          const text = sights.get(tabId) ?? undefined;
          if (message.type === "sight" && text !== undefined)
            queueMicrotask(() => pageSaid.tell({ type: "done", id: message.id, ok: true, text }));
        },
        disconnect: () => {},
      }),
      captureVisibleTab: async () => `data:image/jpeg;base64,${btoa("picture")}`,
    },
    windows: {
      ...{ WINDOW_ID_CURRENT: -2, getLastFocused: async () => ({ id: 1 }), onFocusChanged: focused },
      getCurrent: async () => home,
    },
    scripting: {
      executeScript: async ({ target, func }: { target: { tabId: number }; func?: unknown }) => {
        if (!func && loading.has(target.tabId)) throw new Error("Frame with ID 0 was removed.");
        if (!func) return [];
        const seen = await glances.get(target.tabId);
        return seen === null ? new Promise(() => {}) : [{ result: seen ?? { selection: "", fields: 0 } }];
      },
    },
  };

  const titles = new Map<string, string>();
  const serverNow = () => new Date(Date.now() - ahead).toISOString();
  async function answer(route: string, body: Record<string, unknown>): Promise<Response> {
    const [, method, agentId = "", what] = /^(\w+) chat\/([^/?]+)(?:\/(\w+))?/.exec(route) ?? [];
    if (route === "POST page") return Response.json({ items: [] });
    if (what === "files") {
      const id = `file-${++count}`;
      titles.set(id, String(body.name));
      return Response.json({ id, title: body.name }, { status: 201 });
    }
    const chat = chats[agentId] ?? empty();
    if (what === "decide") {
      const status = body.decision === "approve" ? "approved" : "refused";
      const approvals = chat.approvals.map((ask) => (ask.id === body.approvalId ? { ...ask, status } : ask));
      chats[agentId] = { ...chat, approvals } as ChatPage;
    }
    if (!agentId || what) return new Response(null, { status: 204 });
    if (method === "GET") return Response.json(chat);
    const { clientId, pages, draft, team = [], attachments = [] } = body as Said;
    const said = message("person", String(body.body), { clientId, createdAt: serverNow() });
    said.meta = {
      ...{ pages, draft, artifacts: attachments.map((id) => ({ id, title: titles.get(id) ?? id })) },
      team: team.filter((id) => id !== agentId).map((id) => ({ id })),
    };
    chats[agentId] = { ...chat, channelId: "dm", messages: [...chat.messages, said] };
    return Response.json(said, { status: 201 });
  }
  async function fetched(url: string, { method, body, signal }: RequestInit = {}) {
    const route = `${method ?? "GET"} ${url.slice(`${SERVER}${BROWSER_DEVICE_PATH}/`.length).replace(/\?.*/, "")}`;
    const aborted = new Promise<never>((_, reject) => {
      const stop = () => reject(new DOMException("Aborted", "AbortError"));
      if (signal?.aborted) stop();
      signal?.addEventListener("abort", stop);
    });
    aborted.catch(() => {});
    if (route === "GET events") {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          events = controller;
          aborted.catch((error) => controller.error(error));
        },
      });
      return new Response(stream);
    }
    const sent = typeof body === "string" ? JSON.parse(body) : {};
    calls.push({ route, body: sent });
    const said = async () => (await answers.get(route)?.(sent)) ?? (await answer(route, sent));
    return Promise.race([said(), aborted]);
  }

  const native = { fetch: globalThis.fetch, locks: navigator.locks, focus: document.hasFocus };
  const turns = new Map<string, Promise<unknown>>();
  const locks = {
    request: (name: string, held: () => Promise<unknown>) => {
      const turn = (turns.get(name) ?? Promise.resolve()).then(held);
      turns.set(
        name,
        turn.catch(() => {}),
      );
      return turn;
    },
  };
  /** The sky behind the panel: nothing to look at here. */
  class OffscreenCanvas {
    getContext = () => null;
  }
  Object.assign(globalThis, { chrome, fetch: fetched, OffscreenCanvas });
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  document.hasFocus = () => true;
  const panels: { close: () => Promise<void> }[] = [];

  /** A panel, beside the pages of this window. */
  async function open(windowId = 1) {
    home = { id: windowId, type: "normal" };
    const el = document.body.appendChild(document.createElement("div"));
    const root = createRoot(el);
    await act(async () => root.render(createElement(Panel)));
    /** A button, a menu's choice or a link by its words or its name, in this panel or in a menu over it. */
    const find = (name: string) => {
      const all = "button, summary, [role^=menuitem], [role=option], a";
      const found = [...el.querySelectorAll<HTMLElement>(all), ...document.querySelectorAll<HTMLElement>(all)];
      return found.find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
    };
    const field = () => el.querySelector("textarea") as HTMLTextAreaElement;
    const panel = {
      el,
      find,
      field,
      text: () => el.textContent ?? "",
      press: async (name: string) => {
        const button = await until(() => find(name), name);
        await act(async () => button.click());
      },
      /** Through a menu: the button that opens it, then the choice. */
      choose: async (menu: string, name: string) => {
        const button = await until(() => find(menu), menu);
        await act(async () => {
          button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        });
        await panel.press(name);
      },
      type: async (words: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field(), words);
          field().dispatchEvent(new Event("input", { bubbles: true }));
        });
      },
      attach: async (...files: File[]) => {
        const input = el.querySelector("input[type=file]") as HTMLInputElement;
        Object.defineProperty(input, "files", { value: files, configurable: true });
        await act(async () => {
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
      },
      say: async (words: string) => {
        await panel.type(words);
        await panel.press("Send");
      },
      close: async () => {
        await act(async () => root.unmount());
        el.remove();
      },
    };
    panels.push(panel);
    await until(() => el.querySelector("textarea") ?? el.querySelector(".paused"), "the conversation");
    return panel;
  }

  return {
    ...{ calls, asked, toPage, opened, chats, local, tabs },
    open,
    /** What the panel sent to one address, in order. */
    sent: (route: string) => calls.filter((call) => call.route === route).map((call) => call.body),
    /** Another answer from the server at one address, while it gives one. */
    on: (route: string, given: Answers) => void answers.set(route, given),
    shares: (given: typeof shares) => {
      shares = given;
    },
    share: worker.share,
    clockAhead: (ms: number) => {
      ahead = ms;
    },
    /** What a page answers when the panel looks at it: `null`, nothing yet. */
    glance: (tabId: number, seen: Glance | Promise<Glance>) => void glances.set(tabId, seen),
    /** What is in sight on a page of the app's own, once it is asked: `null`, it never says. */
    sight: (tabId: number, words: string | null) => void sights.set(tabId, words),
    front: (tabId: number) =>
      act(async () => {
        front = tabId;
        activated.tell();
      }),
    /** A tab goes to another address or names itself. */
    moves: (tabId: number, to: Partial<Tab>) =>
      act(async () => {
        const tab = tabs.find(({ id }) => id === tabId);
        Object.assign(tab ?? {}, to);
        updated.tell(tabId, to, { ...tab, active: tabId === front });
      }),
    /** A tab begins to load, or is done. */
    loads: (tabId: number, status: "loading" | "complete") =>
      act(async () => {
        if (status === "loading") loading.add(tabId);
        else loading.delete(tabId);
        updated.tell(tabId, { status }, { ...tabs.find(({ id }) => id === tabId), active: tabId === front });
      }),
    /** What the person did on the page, as its tools say it. */
    page: (said: FromPage) => act(async () => pageSaid.tell(said)),
    /** The browser's right click, which leaves for the panel what was chosen. */
    offer: (offer: object) => act(async () => chrome.storage.session.set({ offer })),
    /** The worker says how things are now. */
    state: (next: Partial<View> = {}) =>
      act(async () => {
        view = { ...view, ...next };
        told.tell({ type: "state", value: structuredClone(view) }, { id: "extension" });
      }),
    /** The person clicks on the page beside the panel, or in the panel. */
    clicks: (where: "page" | "panel") =>
      act(async () => {
        document.hasFocus = () => where === "panel";
        window.dispatchEvent(new Event(where === "panel" ? "focus" : "blur"));
      }),
    /** Something happened in a conversation. */
    event: (agentId: string, type: string, more: object = {}) =>
      act(async () => {
        const data = JSON.stringify({ agentId, event: { type, ...more } });
        events?.enqueue(new TextEncoder().encode(`event: ${type}\ndata: ${data}\n\n`));
      }),
    close: async () => {
      for (const panel of panels) await panel.close();
      globalThis.fetch = native.fetch;
      document.hasFocus = native.focus;
      Object.defineProperty(navigator, "locks", { value: native.locks, configurable: true });
      Reflect.deleteProperty(globalThis, "chrome");
    },
  };
}

export async function until<T>(check: () => T, what: string, timeout = 3_000): Promise<NonNullable<T>> {
  const react = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  // What comes meanwhile is drawn as it comes, as it is for people.
  react.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    for (const end = Date.now() + timeout; ; ) {
      const found = check();
      if (found) return found;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${document.body.textContent}`);
      await Bun.sleep(5);
    }
  } finally {
    react.IS_REACT_ACT_ENVIRONMENT = true;
  }
}
/** Long enough for whatever was under way to show. */
export const settled = (ms = 80) => act(() => Bun.sleep(ms));

export const refusal = (status: number, message = "No", code = "refused") =>
  Response.json({ error: { code, message } }, { status });
