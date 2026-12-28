/** The extension's worker, over a browser and a server that are both made up. A test's hours take no time. */
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import {
  BROWSER_DEVICE_PATH,
  type BrowserAnswer,
  type BrowserOffer,
  type PlanStep,
} from "@agenteschat/adapters/browser-device";
import type { PageTask } from "../src/page";
import type { Answer, Message, View } from "../src/protocol";
import { Clock } from "./clock";

const SERVER = "https://app.example.com";
const PAGE = "https://shop.example.com/orders";
const nina = { id: "nina", name: "Nina" };
const profile = { id: "browser", name: "Browser", workspace: "Shop", orgId: "org", agents: [nina], paused: false };
const clock = new Clock();
const pause = (ms: number) => new Promise<void>((resolve) => clock.set(() => resolve(), ms));

/** The page's answer to what is done to it. */
let onPage: (task: PageTask) => Promise<object>;
const listeners: Record<string, (...args: unknown[]) => unknown> = {};
const on = (name: string) => ({
  addListener: (listener: (...args: unknown[]) => unknown) => {
    listeners[name] = listener;
  },
  removeListener: () => {},
});
function storage() {
  const kept: Record<string, unknown> = {};
  return {
    setAccessLevel: async () => {},
    getKeys: async () => Object.keys(kept),
    get: async (keys: string | string[]) =>
      Object.fromEntries([keys].flat().flatMap((key) => (key in kept ? [[key, structuredClone(kept[key])]] : []))),
    set: async (more: object) => void Object.assign(kept, structuredClone(more)),
    remove: async (keys: string | string[]) => {
      for (const key of [keys].flat()) delete kept[key];
    },
  };
}
const nothing = async () => {};
const tab = { id: 1, windowId: 1, active: true, status: "complete", url: PAGE, title: "Orders", incognito: false };
const chrome = {
  runtime: {
    id: "extension",
    getURL: (path: string) => `chrome-extension://extension/${path}`,
    sendMessage: nothing,
    ...{ onMessage: on("message"), onStartup: on("startup"), onInstalled: on("installed") },
  },
  alarms: { get: async () => ({}), create: nothing, onAlarm: on("alarm") },
  storage: { local: storage(), session: storage() },
  tabs: {
    ...{ get: async () => ({ ...tab }), query: async () => [], sendMessage: nothing, update: nothing },
    create: async () => Promise.reject(new Error("No current window")),
    ...{ onRemoved: on("removed"), onUpdated: on("updated"), onActivated: on("activated") },
  },
  scripting: {
    executeScript: async ({ args }: { args?: [PageTask] }) => [
      { frameId: 0, documentId: "doc-1", result: { ok: true, text: "Orders", ...(args && (await onPage(args[0]))) } },
    ],
  },
  contextMenus: { onClicked: on("menu") },
  permissions: { contains: async () => true, onRemoved: on("denied"), onAdded: on("allowed") },
  windows: { onRemoved: on("closed") },
  action: {
    ...{ setBadgeText: nothing, setBadgeBackgroundColor: nothing, setTitle: nothing, setIcon: nothing },
    onClicked: on("clicked"),
  },
  i18n: { getMessage: (name: string) => name },
};

/** The server: what it still has for the browser, what it was answered, and since when and until when it is down. */
let offers: BrowserOffer[] = [];
let answers: (BrowserAnswer & { at: number })[] = [];
let down: [number, number] = [0, 0];
const isDown = () => Date.now() >= down[0] && Date.now() < down[1];
async function answer(path: string, body: { answer: BrowserAnswer }, signal?: AbortSignal) {
  if (path === "pair") return Response.json({ token: `acbd_${"T".repeat(43)}`, browser: profile });
  if (path === "status") return Response.json(profile);
  if (path === "answer") answers.push({ ...body.answer, at: Date.now() });
  if (path.endsWith("/watch")) return new Response(null, { status: 400 });
  if (path !== "poll") return new Response(null, { status: 204 });
  // Kept open until there is something to say.
  const isOpen = () => !isDown() && !signal?.aborted;
  for (let left = 250; left && !offers.length && isOpen(); left--) await pause(100);
  return Response.json({ offers: isOpen() ? offers.splice(0) : [], ended: [], more: [] });
}
const server = async (url: string, { body = "{}", signal }: { body?: string; signal?: AbortSignal }) => {
  const isFor = url.slice(`${SERVER}${BROWSER_DEVICE_PATH}/`.length);
  if (!isDown()) {
    const response = await answer(isFor, JSON.parse(body), signal);
    if (!isDown() && !signal?.aborted) return response;
  }
  throw new TypeError("Failed to fetch");
};

const hands = { chrome, fetch: server, setTimeout: clock.set, clearTimeout: clock.clear };
const before = Object.keys(hands).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const now = Date.now;
beforeAll(async () => {
  clock.begin();
  for (const [name, value] of Object.entries(hands))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  Date.now = () => Date.UTC(2026, 11, 1) + clock.now;
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  await import("../src/worker");
});
afterAll(() => {
  Date.now = now;
  Reflect.deleteProperty(navigator, "onLine");
  for (const [name, was] of before)
    if (was) Object.defineProperty(globalThis, name, was);
    else Reflect.deleteProperty(globalThis, name);
});

/** What the panel asks of the worker. */
async function ask(message: Message): Promise<View> {
  const { promise, resolve } = Promise.withResolvers<{ ok: boolean; value: Answer; issue?: string }>();
  listeners.message?.(message, { id: "extension", url: chrome.runtime.getURL("panel.html") }, resolve);
  const { ok, value, issue } = await clock.until(promise);
  if (!ok) throw new Error(issue);
  return value as View;
}
/** The browser is connected, and Nina is in its tab, told to do this in the two minutes a call has. */
async function working(...steps: PlanStep[]) {
  [offers, answers, down] = [[], [], [0, 0]];
  const pairing = `${SERVER} acbp_${"P".repeat(32)}`;
  await ask({ type: "pair", pairing, name: "Browser" });
  await ask({ type: "share", tabId: 1, origin: "https://shop.example.com", agentIds: ["nina"] });
  const expiresAt = Date.now() + 120_000;
  const command = { action: "plan" as const, steps };
  offers.push({ id: "call", run: "turn", agentId: "nina", agentName: "Nina", expiresAt, command, domains: null });
}
const goOn = (ms: number) => clock.until(pause(ms));
afterEach(() => ask({ type: "disconnect" }));

test("a server that restarts takes no tab from the agents, nor what they were in the middle of", async () => {
  const done: (string | undefined)[] = [];
  onPage = async (task) => {
    if (task.kind !== "do") return {};
    await pause(3_000);
    done.push(task.on);
    return { text: `Clicked “${task.on}”.` };
  };
  await working({ action: "click", on: "Next" }, { action: "click", on: "Finish" });
  await goOn(1_000);
  down = [Date.now(), Date.now() + 20_000];
  // It was done by then, with nobody to tell.
  await goOn(19_000);
  expect(done).toEqual(["Next", "Finish"]);
  expect(answers).toEqual([]);
  expect(await ask({ type: "view" })).toMatchObject({ online: true, tabs: [{ agentId: "nina" }] });
  await goOn(10_000);
  expect(answers).toMatchObject([{ ok: true, text: expect.stringContaining("Clicked “Next”, “Finish”.") }]);
});

test("a watch waits for a window to look in, and ends with news that the server will never take", async () => {
  onPage = async () => ({});
  await working();
  const { url, title } = tab;
  const watch = { url, title, label: "Total", was: "R$ 10", when: { kind: "change" as const }, every: 15 };
  await ask({ type: "keepWatch", watch: { ...watch, agentId: "nina", locator: { tries: ["#total"] } } });
  const watches = async () => ((await chrome.storage.local.get("watches")).watches ?? []) as object[];
  const minute = async (is: object) => {
    await chrome.storage.local.set({ watches: [{ ...(await watches())[0], ...is }] });
    listeners.alarm?.({ name: "reconnect" });
    await goOn(1_000);
    return watches();
  };
  // Every window is closed, as a browser can be on a Mac.
  for (let i = 0; i < 4; i++) expect(await minute({ next: 0 })).toMatchObject([{ next: 0, misses: 0 }]);
  expect(await minute({ news: { id: "news", now: "R$ 12" } })).toEqual([]);
});

test("a page that takes no agent is what the panel hears of, and not a browser that is offline", async () => {
  onPage = async () => ({});
  await working();
  onPage = async ({ kind }) => (kind === "show" ? { ok: false, text: "No agent gets in here." } : {});
  const share = { type: "share" as const, tabId: 2, origin: "https://shop.example.com", agentIds: ["nina"] };
  await expect(ask(share)).rejects.toThrow("tab");
});

test("a connection that stays away ends what they were doing, and once it is back the agent hears why", async () => {
  onPage = async (task) => {
    if (task.kind === "do") await pause(5_000);
    return {};
  };
  await working(...Array.from({ length: 20 }, (_, i) => ({ action: "click" as const, on: `Row ${i}` })));
  await goOn(1_000);
  down = [Date.now(), Date.now() + 80_000];
  await goOn(75_000);
  expect(await ask({ type: "view" })).toMatchObject({ online: false, tabs: [], working: [], notice: "offline" });
  await goOn(20_000);
  expect(answers).toMatchObject([{ ok: false, text: expect.stringContaining("The browser was offline for too long") }]);
  expect(await ask({ type: "view" })).toMatchObject({ online: true, tabs: [] });
});

test("a moment without connection soon after a long one takes no page away again", async () => {
  onPage = async () => ({});
  await working();
  await goOn(1_000);
  down = [Date.now(), Date.now() + 70_000];
  await goOn(71_000);
  while (!(await ask({ type: "view" })).online) await goOn(1_000);
  // Its person writes beside the page again.
  await ask({ type: "share", tabId: 1, origin: "https://shop.example.com", agentIds: ["nina"] });
  down = [Date.now(), Date.now() + 2_000];
  await goOn(5_000);
  expect(await ask({ type: "view" })).toMatchObject({ online: true, tabs: [{ agentId: "nina" }] });
});
