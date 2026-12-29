/**
 * A page with agents at work on it, as the extension has them: what an agent writes goes through the worker's tabs to
 * the script in the page, on a DOM with a simple layout. Time is the test's own and goes to what comes next as soon as
 * there is nothing else to do, so a page that answers a second late costs a test nothing and always answers in the same
 * order.
 */
import { afterEach, beforeEach } from "bun:test";
import {
  type BrowserAnswer,
  type BrowserCommand,
  type BrowserPlan,
  PlanFeed,
  type PlanStep,
  spelledOut,
} from "@agenteschat/adapters/browser-device";
import { readScript } from "@agenteschat/adapters/browser-script";
import { domWindow, setupDom } from "@agenteschat/ui/testing/dom";
import { onPage, type PageTask } from "../src/page";
import type { TabIndicators } from "../src/tab-indicators";
import { Tabs } from "../src/tabs";
import { Clock } from "./clock";

const clock = new Clock();
/** Time goes on by this much, and whatever was to happen in it does. */
export const pass = (ms: number) => clock.until(new Promise<void>((resolve) => clock.set(() => resolve(), ms)));
/** How long this took by the page's clock. */
export async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; result: T }> {
  const from = clock.now;
  const result = await work();
  return { ms: clock.now - from, result };
}

const isShown = (el: Element) => {
  if (!el.isConnected) return false;
  for (let up: Element | null = el; up; up = up.parentElement) {
    if (up.hasAttribute("hidden") || (up instanceof HTMLElement && up.style.display === "none")) return false;
    if (up.localName === "dialog" && !up.hasAttribute("open")) return false;
    const over = up.parentElement;
    if (over?.localName === "details" && !over.hasAttribute("open") && up.localName !== "summary") return false;
  }
  return true;
};
const ROW = { height: 20, width: 300 };
/** Each element begins a row of its own, under the one before it, and goes around those in it. */
function boxOf(el: Element) {
  if (!isShown(el)) return new DOMRect(0, 0, 0, 0);
  const all = [...document.body.querySelectorAll("*")].filter(isShown);
  const inner = [...el.querySelectorAll("*")].filter(isShown).length;
  return new DOMRect(0, all.indexOf(el) * ROW.height, ROW.width, (inner + 1) * ROW.height);
}
/** The innermost first. */
const at = (x: number, y: number) =>
  [...document.body.querySelectorAll("*")].reverse().filter((el) => {
    const { left, right, top, bottom } = boxOf(el);
    return x >= left && x < right && y >= top && y < bottom;
  });
const reflects = (name: string) => ({
  get(this: Element) {
    return this.getAttribute(name);
  },
});

/** What a browser has and the tests' DOM lacks, or has no layout for. */
function layout(): [object, string, PropertyDescriptor][] {
  const world = domWindow();
  const value = (value: unknown): PropertyDescriptor => ({ value, writable: true });
  const timers: [string, unknown][] = [
    ["setTimeout", clock.set],
    ["clearTimeout", clock.clear],
    ["requestAnimationFrame", (run: () => void) => clock.set(run, 16)],
    ["requestIdleCallback", (run: () => void) => clock.set(run, 1)],
    ["matchMedia", () => ({ matches: false })],
  ];
  const element = world.HTMLElement.prototype;
  const today = Date.UTC(2026, 11, 1);
  return [
    ...[globalThis, world].flatMap((on) => timers.map(([name, is]) => [on, name, value(is)] as const)),
    // As large as a picture of it that no model needs smaller.
    [globalThis, "innerHeight", value(880)] as const,
    [performance, "now", value(() => clock.now)] as const,
    [Date, "now", value(() => today + clock.now)] as const,
    [element, "getBoundingClientRect", value(boxOfThis)] as const,
    [element, "getClientRects", value(rectsOfThis)] as const,
    [element, "checkVisibility", value(shownThis)] as const,
    [element, "scrollIntoView", value(() => {})] as const,
    [element, "animate", value(() => ({ cancel() {} }))] as const,
    // A test that has something drawn puts its own here.
    [world.HTMLCanvasElement.prototype, "getContext", value(() => null)] as const,
    // Its styles are a file that only a build reads.
    [CSSStyleSheet.prototype, "replaceSync", value(() => {})] as const,
    [element, "ariaExpanded", reflects("aria-expanded")] as const,
    [element, "ariaHasPopup", reflects("aria-haspopup")] as const,
    [element, "ariaValueNow", reflects("aria-valuenow")] as const,
    [document, "elementsFromPoint", value(at)] as const,
    [document, "elementFromPoint", value((x: number, y: number) => at(x, y)[0] ?? null)] as const,
  ].map(([on, name, is]) => [on, name, { ...is, configurable: true }]);
}
function boxOfThis(this: Element) {
  return boxOf(this);
}
function rectsOfThis(this: Element) {
  return isShown(this) ? [0] : [];
}
function shownThis(this: Element, { checkOpacity = false } = {}) {
  const isClear = (el: Element | null): boolean =>
    !!el && ((el as HTMLElement).style.opacity === "0" || isClear(el.parentElement));
  return isShown(this) && !(checkOpacity && isClear(this));
}

/** Called at the top level of a test file that uses `live`. */
export function setupLive() {
  setupDom();
  let before: [object, string, PropertyDescriptor | undefined][] = [];
  beforeEach(() => {
    clock.begin();
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
      getContext() {
        return null;
      }
    };
    const put = layout();
    before = put.map(([on, name]) => [on, name, Object.getOwnPropertyDescriptor(on, name)]);
    for (const [on, name, is] of put) Object.defineProperty(on, name, is);
  });
  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    document.body.innerHTML = "";
    for (const [on, name, was] of before)
      if (was) Object.defineProperty(on, name, was);
      else Reflect.deleteProperty(on, name);
    for (const name of ["chrome", "agentesPage"]) Reflect.deleteProperty(globalThis, name);
  });
}

export type Agent = { id: string; name: string };
export const DEV = { id: "agent-dev", name: "Dev" };
export const MEL = { id: "agent-mel", name: "Mel" };
const SERVER = "https://app.example.com";
/** From the worker to the page, and back. */
const WAY_MS = 1;

function fakeChrome() {
  const kept: Record<string, unknown> = {};
  const listeners = { addListener: () => {}, removeListener: () => {} };
  const tab = (id: number) => ({ id, windowId: 1, active: true, status: "complete", url: location.href });
  const executeScript = async ({ func, args }: { func?: (task: PageTask) => unknown; args?: [PageTask] }) => {
    await pause(WAY_MS);
    const result = func && args && (await func(...structuredClone(args)));
    await pause(WAY_MS);
    return [{ frameId: 0, documentId: "doc-1", result: structuredClone(result) }];
  };
  const pause = (ms: number) => new Promise<void>((resolve) => clock.set(() => resolve(), ms));
  Object.assign(globalThis, {
    agentesPage: { onPage },
    chrome: {
      tabs: {
        get: async (id: number) => ({ ...tab(id), incognito: false }),
        update: async () => {},
        captureVisibleTab: async () => "data:image/jpeg;base64,/9j/AAAA",
        onActivated: listeners,
        onUpdated: listeners,
      },
      windows: { update: async () => {} },
      scripting: { executeScript },
      storage: {
        local: {
          get: async (key: string) => (key in kept ? { [key]: structuredClone(kept[key]) } : {}),
          set: async (more: object) => void Object.assign(kept, structuredClone(more)),
        },
      },
      permissions: { contains: async () => true },
      i18n: { getMessage: (name: string) => name },
      runtime: { sendMessage: async () => {} },
    },
  });
  return kept;
}

/** A call of an agent's. `goesOn`: the action a person approved, which is done before what the script says. */
type Call = { by?: Agent; turn?: string; goesOn?: string; early?: (answer: BrowserAnswer) => void };

/** The page, with these agents on it. */
export async function live(html: string, agents: Agent[] = [DEV]) {
  const kept = fakeChrome();
  document.body.innerHTML = html;
  const indicators = { show: async () => {}, clear: async () => {} } as unknown as TabIndicators;
  const tabs = new Tabs(SERVER, indicators, () => {});
  await clock.until(tabs.share(1, location.origin, agents, () => true));
  let calls = 0;
  const send = async (command: BrowserCommand | BrowserPlan, { by = agents[0] ?? DEV, turn = "1", early }: Call) => {
    const { answer } = await clock.until(
      tabs.run({
        offer: {
          id: `call-${++calls}`,
          run: `${by.id}-${turn}`,
          agentId: by.id,
          agentName: by.name,
          expiresAt: Date.now() + 120_000,
          command,
          domains: null,
        },
        agent: by,
        feed: command.action === "plan" ? new PlanFeed(command.steps, command.open) : undefined,
        tell: early,
        approve: async () => false,
        begin: async () => ({ domains: null }),
        active: () => true,
      }),
    );
    return answer;
  };
  /** What an agent writes, done as one call. Lines are written one under the other, or with ` / ` between them. */
  const run = (script: string, call: Call = {}) => {
    const { steps, bad } = readScript(script.replaceAll(" / ", "\n"));
    if (bad) throw new Error(`${bad.line}: ${bad.why}`);
    const plan: BrowserPlan = { action: "plan", steps: spelledOut(steps) };
    return send(call.goesOn ? { ...plan, resume: call.goesOn } : plan, call);
  };
  return { run, tabs, kept, plan: (steps: PlanStep[], call: Call = {}) => send({ action: "plan", steps }, call) };
}

/** A control of the page, by its id. */
export function el<T extends HTMLElement = HTMLElement>(id: string) {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no #${id}`);
  return found as T;
}
/** What a click on it does, at once or this much later. */
export function answers(on: HTMLElement, does: () => void, ms?: number) {
  on.addEventListener("click", () => (ms === undefined ? does() : void setTimeout(does, ms)));
  return on;
}
