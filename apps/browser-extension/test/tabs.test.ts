import { afterEach, expect, test } from "bun:test";
import { type BrowserAnswer, type BrowserOffer, PlanFeed, type PlanStep } from "@agenteschat/adapters/browser-device";
import type { PageTask } from "../src/page";
import type { TabIndicators } from "../src/tab-indicators";
import { Tabs } from "../src/tabs";

const server = "https://app.example.com";
const agent = { id: "agent-1", name: "Dev" };
const page = "https://shop.example.com/orders";
type FakeTab = {
  id: number;
  windowId: number;
  active: boolean;
  status: string;
  url: string;
  incognito: boolean;
  /** Its document now, when a test takes the tab to another. */
  doc?: string;
};

/** Records every call that could take the front from the person: activating a tab or focusing a window. */
function fakeChrome(
  tab: FakeTab,
  onPage: (task: PageTask) => object | Promise<object> = () => ({ text: "Orders" }),
  view = { width: 1_200, height: 800, ratio: 1, scrolled: [0, 0] },
) {
  const tabs = new Map([[tab.id, tab]]);
  const fronted: unknown[] = [];
  const pictures: number[] = [];
  const created: chrome.tabs.CreateProperties[] = [];
  const listeners = { addListener: () => {}, removeListener: () => {} };
  (globalThis as { chrome?: unknown }).chrome = {
    tabs: {
      get: async (id: number) => ({ ...tabs.get(id) }),
      create: async (props: chrome.tabs.CreateProperties) => {
        created.push(props);
        const opened = { ...tab, id: 2, active: !!props.active, url: props.url ?? "" };
        tabs.set(2, opened);
        return opened;
      },
      update: async (...args: unknown[]) => fronted.push(["tab", ...args]),
      captureVisibleTab: async () => {
        pictures.push(Date.now());
        return "data:image/jpeg;base64,/9j/AAAA";
      },
      onActivated: listeners,
      onUpdated: listeners,
    },
    windows: { update: async (...args: unknown[]) => fronted.push(["window", ...args]) },
    scripting: {
      executeScript: async ({ target, args }: { target: { tabId: number }; args?: [PageTask] }) => [
        {
          frameId: 0,
          documentId: tabs.get(target.tabId)?.doc ?? `doc-${target.tabId}`,
          result: { ok: true, view, ...(args ? await onPage(args[0]) : { text: "Orders" }) },
        },
      ],
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    permissions: { contains: async () => true },
    i18n: { getMessage: () => "Take over" },
  };
  return { fronted, created, tabs, pictures };
}

(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
  getContext() {
    return null;
  }
};
afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});

const indicators = { show: async () => {}, clear: async () => {} } as unknown as TabIndicators;
async function run(
  tabs: Tabs,
  command: BrowserOffer["command"],
  feed?: PlanFeed,
  tell?: (answer: BrowserAnswer) => void,
  who = agent,
  active = () => true,
) {
  return tabs.run({
    offer: {
      id: `call-${who.id}`,
      run: `run-${who.id}`,
      agentId: who.id,
      agentName: who.name,
      expiresAt: Date.now() + 60_000,
      command,
      domains: null,
    },
    agent: who,
    approve: async () => false,
    begin: async () => ({ domains: null }),
    active,
    feed,
    tell,
  });
}

test("a screenshot of a background tab is refused and never brings the tab or its window forward", async () => {
  const { fronted } = fakeChrome({
    id: 1,
    windowId: 9,
    active: false,
    status: "complete",
    url: page,
    incognito: false,
  });
  const tabs = new Tabs(server, indicators, () => {});
  const [grant] = await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const outcome = await run(tabs, { action: "screenshot", tab: grant?.handle ?? "" });
  expect(outcome.answer.ok).toBe(false);
  expect(outcome.answer.text).toContain("Use read");
  expect(fronted).toEqual([]);
});

test("a tab already in front in its window is captured without focusing that window", async () => {
  const { fronted } = fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false });
  const tabs = new Tabs(server, indicators, () => {});
  const [grant] = await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const outcome = await run(tabs, { action: "screenshot", tab: grant?.handle ?? "" });
  expect(outcome.answer).toMatchObject({ ok: true, image: "/9j/AAAA" });
  expect(fronted).toEqual([]);
});

test("agents that look at a page at once share its picture, and none of them asks the browser for a third in a second", async () => {
  const { pictures } = fakeChrome({
    id: 1,
    windowId: 9,
    active: true,
    status: "complete",
    url: page,
    incognito: false,
  });
  const tabs = new Tabs(server, indicators, () => {});
  const crew = ["Mel", "Nina", "Otto"].map((name) => ({ id: name.toLowerCase(), name }));
  const grants = await tabs.share(1, "https://shop.example.com", crew, () => true);
  const look = (i: number) => {
    const [who, grant] = [crew[i], grants[i]];
    if (!who || !grant) throw new Error(`no agent ${i}`);
    return run(tabs, { action: "screenshot", tab: grant.handle }, undefined, undefined, who);
  };
  for (const { answer } of await Promise.all([look(0), look(1), look(2)]))
    expect(answer).toMatchObject({ ok: true, image: "/9j/AAAA" });
  expect(pictures).toHaveLength(1);
  // What changed since is only on a new one.
  await look(0);
  await look(1);
  expect(pictures).toHaveLength(3);
  expect(Number(pictures[2]) - Number(pictures[0])).toBeGreaterThanOrEqual(1_000);
});

test("a point is one of the agent's last picture of that page, wherever that shows it in the window", async () => {
  const done: Extract<PageTask, { kind: "do" }>[] = [];
  const onPage = (task: PageTask) => {
    if (task.kind === "do") done.push(task);
    return { text: task.kind === "do" ? `Clicked “${task.on}”.` : "" };
  };
  // Zoomed out to a half, a page has more of its own pixels than the screen gives it.
  const view = { width: 2_000, height: 1_000, ratio: 0.5, scrolled: [0, 300] };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage, view);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const plan = (steps: PlanStep[]) => run(tabs, { action: "plan", steps }, new PlanFeed(steps));
  const click: PlanStep = { action: "click", on: "100,50" };
  const blind = await plan([click]);
  expect(blind.answer.ok).toBe(false);
  expect(blind.answer.text).toContain("screenshot");
  expect(done).toEqual([]);
  const seen = await plan([
    { action: "screenshot" },
    click,
    { action: "drag", on: "right edge of Intro", to: "300,50" },
  ]);
  expect(seen.answer.text).toContain("1000 by 500 pixels");
  expect(done.map(({ spot, to, scrolled }) => ({ spot, to, scrolled }))).toEqual([
    { spot: { at: [200, 100] }, to: undefined, scrolled: [0, 300] },
    { spot: { side: "right", at: undefined }, to: { on: "300,50", at: [600, 100] }, scrolled: [0, 300] },
  ]);
});

test("the agent opens a site in a background tab", async () => {
  const { fronted, created } = fakeChrome({
    id: 1,
    windowId: 9,
    active: true,
    status: "complete",
    url: page,
    incognito: false,
  });
  const tabs = new Tabs(server, indicators, () => {});
  const outcome = await run(tabs, { action: "open", url: "https://shop.example.com/new" });
  expect(outcome.answer.ok).toBe(true);
  expect(created).toEqual([{ url: "https://shop.example.com/new", active: false }]);
  expect(fronted).toEqual([]);
});

test("a row of steps takes the page one visit for as many as it gets done, and each is answered once", async () => {
  const visits: string[] = [];
  /** Two behind the first are as many as this page does in a visit, and one of them has no effect. */
  const onPage = (task: PageTask) => {
    if (task.kind !== "do") return { text: "" };
    const next = task.next ?? [];
    visits.push([task.on, ...next.map(({ on }) => on)].join());
    const also = next.slice(0, 2).map(({ on }) => {
      return on === "A3"
        ? { text: `Clicked “${on}” twice, and it stays off.`, stuck: true }
        : { text: `Clicked “${on}”.` };
    });
    return { text: `Clicked “${task.on}”.`, also };
  };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const steps = ["A1", "A2", "A3", "A4", "Send", "A5"].map((on) => {
    return { action: "click" as const, on, ...(on === "Send" ? { risk: "disclosure" as const } : {}) };
  });
  const { answer } = await run(tabs, { action: "plan", steps }, new PlanFeed(steps));
  // What a person may have to decide on is never done behind another step.
  expect(visits).toEqual(["A1,A2,A3,A4", "A4", "Send,A5"]);
  expect(answer.text).toStartWith("Clicked “A3” twice, and it stays off.\nClicked “A{1,2,4}”, “Send”, “A5”.");
});

test("a click its agent was told is still being done is done once, though its next call names it again", async () => {
  const clicked: (string | undefined)[] = [];
  const onPage = async (task: PageTask) => {
    if (task.kind === "ahead") return { text: "", first: -1 };
    // The hands go on while the page is read for that answer.
    if (task.kind === "read") await Bun.sleep(150);
    if (task.kind !== "do") return { text: "" };
    await Bun.sleep(80);
    clicked.push(task.on);
    return { text: `Clicked “${task.on}”.` };
  };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const click = (names: string[], tell?: (answer: BrowserAnswer) => void) => {
    const steps = names.map((on) => ({ action: "click" as const, on }));
    return run(tabs, { action: "plan", steps }, new PlanFeed(steps), tell);
  };
  const told = Promise.withResolvers<BrowserAnswer>();
  const first = click(["A1", "A2", "A3", "A4", "A5"], told.resolve);
  const [, left = ""] = /nothing in the way: click A\{(\d)/.exec((await told.promise).text) ?? [];
  expect(clicked.length).toBeGreaterThanOrEqual(Number(left));
  const named = ["A1", "A2", "A3", "A4", "A5"].slice(Number(left) - 1);
  const again = await click([...named, "B1"]);
  await first;
  expect(clicked).toEqual(["A1", "A2", "A3", "A4", "A5", "B1"]);
  // It hears that, for the case it wanted them off again.
  expect(again.answer.text).toMatch(/^“A.*” was done already, .* isn't clicked twice\.\nClicked “B1”\./);
  // One call later it means it.
  await click(["A5"]);
  expect(clicked.at(-1)).toBe("A5");
  // What was done as its turn opened, it never wrote: to its first call, those same clicks are done too.
  clicked.length = 0;
  const steps = ["C1", "C2"].map((on) => ({ action: "set" as const, on, text: "on" }));
  await run(tabs, { action: "plan", steps, opens: true }, new PlanFeed(steps));
  await click(["C1", "C2", "C3"]);
  await click(["C1"]);
  expect(clicked).toEqual(["C1", "C2", "C3", "C1"]);
});

test("what a turn's opening couldn't do is done once its agent names it, and an opening still at work comes first", async () => {
  const clicked: (string | undefined)[] = [];
  let isThere = false;
  const onPage = async (task: PageTask) => {
    if (task.kind !== "do") return { text: "" };
    await Bun.sleep(20);
    if (task.on === "C2" && !isThere) return { ok: false, text: "“C2” isn't on the page now." };
    clicked.push(task.on);
    return { text: `Clicked “${task.on}”.` };
  };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const click = (names: string[], opens?: true) => {
    const steps = names.map((on) => ({ action: "click" as const, on }));
    return run(tabs, { action: "plan", steps, opens }, new PlanFeed(steps));
  };
  const opening = click(["C1", "C2", "C3"], true);
  const first = click(["C1", "C2", "C3"]);
  expect((await opening).answer.ok).toBe(false);
  isThere = true;
  expect((await first).answer).toMatchObject({ ok: true, text: expect.stringContaining("“C1” was done already") });
  expect(clicked).toEqual(["C1", "C2", "C3"]);
});

test("music an agent wrote plays by itself: nobody is waited for, its colleagues read the notes, and its Stop ends it", async () => {
  const tasks: PageTask[] = [];
  let working = true;
  const onPage = (task: PageTask) => {
    tasks.push(task);
    if (task.kind === "play" && task.words === "2: D4") working = false;
    return { text: task.kind === "play" ? "Bars “1” play by themselves." : "Orders" };
  };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  const nina = { id: "agent-2", name: "Nina" };
  const [mine, hers] = await tabs.share(1, "https://shop.example.com", [agent, nina], () => true);
  const plan = (steps: PlanStep[], who = agent, active = () => true) =>
    run(tabs, { action: "plan", steps }, new PlanFeed(steps), undefined, who, active);
  // Theo is on the request too, and in no tab.
  const band = [agent.id, nina.id, "agent-3"];
  const plays = (text: string): PlanStep => ({ action: "play", text, tempo: 120, piece: "one", band });
  const { answer } = await plan([plays("1: C4"), { action: "wait", text: "team", team: true }]);
  expect(answer.text).toContain("nobody is waited for");
  expect(tasks.find(({ kind }) => kind === "play")).toMatchObject({
    ...{ handle: mine?.handle, words: "1: C4", tempo: 120, piece: "one" },
    band: [mine?.handle, hers?.handle],
  });
  expect((await plan([{ action: "read" }], nina)).answer.text).toContain("Dev: play 1: C4");
  expect(tasks.some(({ kind }) => kind === "quiet")).toBe(false);
  expect((await plan([plays("2: D4")], agent, () => working)).state).toBe("stopped");
  expect(tasks.at(-1)).toMatchObject({ kind: "quiet", handle: mine?.handle });
});

test("beside an agent's cursor stands its part alone, with neither its own name nor what more it says of it", async () => {
  const labels: (string | undefined)[] = [];
  const onPage = (task: PageTask) => {
    if (task.kind === "say" && task.start) labels.push(task.words);
    return { text: "Orders" };
  };
  fakeChrome({ id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false }, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  for (const part of ["The bass", "Bass: roots on 1 and 3", "Dev: the bass", "Dev: Bass: roots on 1 and 3"]) {
    const steps: PlanStep[] = [{ action: "read" }];
    await run(tabs, { action: "plan", steps, part }, new PlanFeed(steps));
  }
  expect(labels.filter((words) => words !== undefined)).toEqual(["The bass", "Bass", "the bass", "Bass"]);
});

test("steps that name no tab are done on the page their person last wrote beside", async () => {
  const done: string[] = [];
  let shown = 0;
  const onPage = (task: PageTask) => {
    if (task.kind === "show") shown++;
    if (task.kind === "do") done.push(task.handle);
    return { text: "Orders" };
  };
  const shop = { id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false };
  const { tabs: open } = fakeChrome(shop, onPage);
  open.set(2, { ...shop, id: 2, url: "https://docs.example.org/guide" });
  const tabs = new Tabs(server, indicators, () => {});
  const beside = async (tabId: number, origin: string) => {
    const [grant] = await tabs.share(tabId, origin, [agent], () => true);
    await Bun.sleep(2);
    const steps: PlanStep[] = [{ action: "click", on: "Delete" }];
    await run(tabs, { action: "plan", steps }, new PlanFeed(steps));
    await Bun.sleep(2);
    return grant?.handle ?? "";
  };
  const first = await beside(1, "https://shop.example.com");
  const second = await beside(2, "https://docs.example.org");
  // It has this one already: it keeps its handle, and nothing is put in the page again.
  expect(await beside(1, "https://shop.example.com")).toBe(first);
  expect(done).toEqual([first, second, first]);
  // And while that page is on its way to another of its site.
  Object.assign(shop, { pendingUrl: `${page}/2` });
  expect(await tabs.share(1, "https://shop.example.com", [agent], () => true)).toMatchObject([{ handle: first }]);
  expect(shown).toBe(2);
});

test("what its person writes beside another page is done there, though it was still at work on the first", async () => {
  const done: string[] = [];
  const onPage = async (task: PageTask) => {
    if (task.kind === "do") {
      await Bun.sleep(20);
      done.push(task.handle);
    }
    return { text: "Orders" };
  };
  const shop = { id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false };
  const { tabs: open } = fakeChrome(shop, onPage);
  open.set(2, { ...shop, id: 2, url: "https://docs.example.org/guide" });
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const click = (names: string[]) => {
    const steps: PlanStep[] = names.map((on) => ({ action: "click", on }));
    return run(tabs, { action: "plan", steps }, new PlanFeed(steps));
  };
  const first = click(["Row 1", "Row 2", "Row 3", "Row 4"]);
  await Bun.sleep(30);
  const [guide] = await tabs.share(2, "https://docs.example.org", [agent], () => true);
  await first;
  await click(["Delete"]);
  expect(done.at(-1)).toBe(guide?.handle ?? "none");
});

test("any tab its person picks is theirs, and one whose page doesn't answer shows them once it does", async () => {
  const shows = Promise.withResolvers<object>();
  const onPage = (task: PageTask) => (task.kind === "show" ? shows.promise : { text: "Orders" });
  const tab = { id: 1, windowId: 9, active: false, status: "complete", url: page, incognito: false, title: "Shop" };
  fakeChrome(tab, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  const crew = [agent, { id: "agent-2", name: "Nina" }];
  const grants = await tabs.share(1, "https://shop.example.com", crew, () => true, 20);
  expect(tabs.shared.map(({ agentId, title }) => [agentId, title])).toEqual([
    ["agent-1", "Shop"],
    ["agent-2", "Shop"],
  ]);
  // The message goes without what the page shows.
  expect(await tabs.look(grants)).toEqual({});
  shows.resolve({ text: "Orders" });
  await Bun.sleep(5);
  expect(tabs.shared.map(({ title }) => title)).toEqual(["Orders", "Orders"]);
  expect(tabs.owned(grants[1]?.handle ?? "", 1, "doc-1")).toBe(true);
});

test("agents go along to the site one of them led the tab to, and never to where its person takes it", async () => {
  const tab: FakeTab = { id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false };
  const onPage = (task: PageTask) => {
    // This one only sends whoever comes on, before anybody can be shown there.
    if (task.kind === "show" && task.origin === "https://go.example.net") return new Promise<object>(() => {});
    return { text: task.kind === "do" ? "Clicked “Pay”." : "Orders" };
  };
  const { tabs: open } = fakeChrome(tab, onPage);
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent, { id: "agent-2", name: "Nina" }], () => true);
  const steps: PlanStep[] = [{ action: "click", on: "Pay" }];
  await run(tabs, { action: "plan", steps }, new PlanFeed(steps));
  tabs.goes(1, "doc-1");
  const arrive = async (url: string, doc: string) => {
    open.set(1, { ...tab, url, doc });
    void tabs.changedTab(1, { status: "loading", url }, open.get(1) as unknown as chrome.tabs.Tab);
    await Bun.sleep(5);
    return tabs.shared.map(({ origin }) => origin);
  };
  expect(await arrive("https://go.example.net/pay", "doc-2")).toEqual(Array(2).fill("https://go.example.net"));
  expect(await arrive("https://pay.example.net/1", "doc-3")).toEqual(Array(2).fill("https://pay.example.net"));
  // They are there. Right after, their person types another address.
  expect(await arrive("https://bank.example.org/account", "doc-4")).toEqual([]);
});

test("a file that an agent's click brings takes nobody along to where their person goes next", async () => {
  const tab: FakeTab = { id: 1, windowId: 9, active: true, status: "complete", url: page, incognito: false };
  const { tabs: open } = fakeChrome(tab, (task) => ({ text: task.kind === "do" ? "Clicked “Export”." : "Orders" }));
  const tabs = new Tabs(server, indicators, () => {});
  await tabs.share(1, "https://shop.example.com", [agent], () => true);
  const steps: PlanStep[] = [{ action: "click", on: "Export" }];
  await run(tabs, { action: "plan", steps }, new PlanFeed(steps));
  tabs.goes(1, "doc-1");
  const change = async (what: object, is: Partial<FakeTab> = {}) => {
    open.set(1, { ...tab, ...is });
    void tabs.changedTab(1, what, open.get(1) as unknown as chrome.tabs.Tab);
    await Bun.sleep(5);
  };
  // The browser asks for it, and once it is a file the same page is there as before.
  await change({ status: "loading" }, { status: "loading" });
  await change({ status: "complete" });
  expect(tabs.shared).toHaveLength(1);
  const url = "https://bank.example.org/account";
  await change({ status: "loading", url }, { url, doc: "doc-2" });
  expect(tabs.shared).toEqual([]);
});
