import {
  type BrowserAction,
  type BrowserAnswer,
  type BrowserOffer,
  DEVICE_LIMITS,
  PlanFeed,
  untilOver,
} from "@agenteschat/adapters/browser-device";
import type { ExtensionState } from "@agenteschat/client/lib/browser-extension";
import { deviceApi, exchange } from "./link";
import {
  type Activity,
  type Answer,
  type Credential,
  type Issue,
  type Message,
  type PageAct,
  Problem,
  type Profile,
  type Prompt,
  pairingPage,
  parsePairing,
  permissionPattern,
  type View,
  validOffer,
} from "./protocol";
import { TabIndicators } from "./tab-indicators";
import { forgetMaps, hide, inTime, Tabs } from "./tabs";
import { Watcher } from "./watcher";

const panel = chrome.runtime.getURL("panel.html");
const indicators = new TabIndicators();
const issue = (error: unknown): Issue => (error instanceof Problem ? error.issue : "offline");
/** The server answers nothing now. Whatever else it says, it would say again. */
const isDown = (error: unknown) => ["offline", "slow"].includes(issue(error));
const permits = (url: string) => chrome.permissions.contains({ origins: [permissionPattern(url)] });
let current: Session | undefined;
let notice: Issue | undefined;
let pairing = false;
/** Looks at the values people asked for, on the same minute the worker checks its line. */
const watcher = new Watcher({
  may: (agentId) =>
    !!current?.online && !current.profile?.paused && !!current.profile?.agents.some((a) => a.id === agentId),
  permits,
  tell: async (watch) => {
    const session = current;
    if (!session || !watch.news) return "later";
    try {
      await session.api.watch(watch.agentId, { ...watch, news: watch.news });
      return "told";
    } catch (error) {
      if (issue(error) === "revoked") await session.forget("revoked");
      return ["older", "invalid"].includes(issue(error)) ? "gone" : "later";
    }
  },
});

function view(): View {
  return {
    server: current?.credential.server,
    profile: current?.profile,
    online: current?.online ?? false,
    tabs: current?.tabs.shared ?? [],
    prompt: current?.questions[0]?.prompt,
    working: current?.working ?? [],
    recent: current?.recent ?? [],
    notice,
  };
}
/** What a page of the app learns: a browser's id only on its own server. */
const here = (origin: string): ExtensionState =>
  current
    ? { state: "connected", browser: current.credential.server === origin ? current.profile?.id : undefined }
    : { state: "ready" };
let told: string | undefined;
/** The app's open pages follow a browser that connects or disconnects. */
async function tell() {
  const now = current ? `${current.credential.server} ${current.profile?.id ?? ""}` : "";
  if (now === told) return;
  told = now;
  for (const tab of await chrome.tabs.query({})) {
    const page = pairingPage(tab.url);
    if (page && tab.id !== undefined)
      void chrome.tabs.sendMessage(tab.id, { type: "here", value: here(page.origin) }).catch(() => {});
  }
}
/** The app's page finds out that the extension is here, a page already open when it was installed too. */
function greet(tab: chrome.tabs.Tab) {
  if (tab.id !== undefined && !tab.incognito && pairingPage(tab.url))
    void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"] }).catch(() => {});
}
function publish() {
  void tell();
  const snapshot = view();
  const acting = !snapshot.prompt && !snapshot.profile?.paused && !!current?.acting;
  const text = snapshot.prompt
    ? "!"
    : snapshot.profile?.paused
      ? "Ⅱ"
      : acting
        ? "..."
        : snapshot.tabs.length
          ? String(snapshot.tabs.length)
          : "";
  void chrome.action.setBadgeText({ text });
  void chrome.action.setBadgeBackgroundColor({ color: snapshot.prompt ? "#9a5b00" : acting ? "#1a7f37" : "#0063d1" });
  // No messages, prompts, screenshots or credentials are stored with the cleanup list.
  void chrome.storage.session.set({ cleanup: current?.tabs.cleanup ?? [] });
  void chrome.runtime.sendMessage({ type: "state", value: snapshot }).catch(() => {});
}

/** The person's message waits for the page this long. */
const SHARE_MS = 2_000;
/** A connection that drops for less than this, as while the server restarts, takes nothing from the agents. */
const LOST_MS = 60_000;
const LOST =
  "The browser was offline for too long: this stopped halfway, and its tabs are no longer shared. Ask the person to share the page again.";

type Job = { agentId: string; handle?: string; feed?: PlanFeed };
let steps = 0;

class Session {
  readonly lifetime = new AbortController();
  readonly api;
  readonly tabs;
  profile?: Profile;
  online = false;
  recent: Activity[] = [];
  /** What waits for the person here. The panel shows the first. */
  questions: { prompt: Prompt; handle?: string; answer: (allow: boolean) => void }[] = [];
  /** What the agents are doing now, by the work's id: any number, of one agent or several. */
  private jobs = new Map<string, Job>();
  get working() {
    return [...new Set([...this.jobs.values()].flatMap((job) => job.handle ?? []))];
  }
  /** An agent's command is running here. Its tabs can be in the background, so the toolbar shows it. */
  get acting() {
    return this.jobs.size > 0;
  }
  private polling = false;
  private updatingPause = false;
  private retry?: ReturnType<typeof setTimeout>;
  /** Since when no work comes from the server. */
  private lost?: number;

  constructor(
    readonly credential: Credential,
    private localPause = false,
  ) {
    this.api = deviceApi(credential, this.lifetime.signal);
    this.tabs = new Tabs(credential.server, indicators, () => {
      if (this === current) publish();
    });
  }
  private cancel(which: (job: Job, id: string) => boolean = () => true) {
    for (const [id, job] of this.jobs) {
      if (!which(job, id)) continue;
      this.jobs.delete(id);
      job.feed?.add([], false);
      for (const question of this.questions.filter((q) => q.prompt.id === id)) question.answer(false);
    }
  }
  async sync() {
    if (this.updatingPause) return;
    const profile = await this.api.status();
    if (this !== current || this.updatingPause) return;
    if (this.localPause && !profile.paused) {
      profile.paused = true;
      await this.api.pause(true);
    }
    if (this !== current || this.updatingPause) return;
    const ids = profile.paused ? [] : profile.agents.map((a) => a.id);
    this.cancel((job) => !ids.includes(job.agentId));
    this.recent = this.recent.filter((step) => ids.includes(step.agentId));
    this.profile = profile;
    // What ended everything is over: the next failure is one of its own.
    if (!this.online) this.lost = undefined;
    this.online = true;
    notice = undefined;
    await this.tabs.clear(ids);
    await watcher.keepOnly(profile.agents.map((a) => a.id));
    publish();
  }
  /** A short long-poll keeps the worker responsive, including while someone decides in the panel. */
  async listen() {
    if (this.polling || this !== current) return;
    this.polling = true;
    clearTimeout(this.retry);
    try {
      if (!(await permits(this.credential.server))) throw new Problem("access");
      await this.sync();
      while (this === current) {
        const { offers, ended, more } = await this.api.poll(this.jobs);
        if (this !== current) break;
        this.lost = undefined;
        this.cancel((_, id) => ended.includes(id));
        for (const { id, steps, open } of more) this.jobs.get(id)?.feed?.add(steps, open);
        // A change to the profile wakes the poll. The server separately checks every offer and begin. A poll that
        // answered while the worker counted itself offline, as after a change to site access, proves it is back.
        const known = (offer: BrowserOffer) => this.profile?.agents.some((a) => a.id === offer.agentId);
        const quiet = !offers.length && !more.length;
        if (!this.online || this.profile?.paused || !offers.every(known) || quiet) await this.sync();
        if (this === current) for (const offer of offers) void this.perform(offer).catch(() => {});
      }
    } catch (error) {
      if (this !== current) return;
      if (issue(error) === "revoked") {
        await this.forget("revoked");
        return;
      }
      this.lost ??= Date.now();
      const lost = Date.now() - this.lost;
      const isShort = this.online && isDown(error) && lost < LOST_MS;
      if (!isShort) {
        this.online = false;
        notice = issue(error);
        this.cancel();
        await this.tabs.clear();
        publish();
      }
      // The browser puts a worker with nothing to do to sleep after 30 s, and with it goes what it shares.
      const again = issue(error) === "slow" ? 20_000 : isShort ? Math.min(1_000 + lost, 8_000) : 5_000;
      this.retry = setTimeout(() => void this.listen(), again);
    } finally {
      this.polling = false;
    }
  }
  private confirm(prompt: Prompt, handle?: string) {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => answer(false), Math.max(0, prompt.expiresAt - Date.now()));
      const answer = (allow: boolean) => {
        if (!this.questions.includes(question)) return;
        clearTimeout(timer);
        this.questions = this.questions.filter((q) => q !== question);
        publish();
        resolve(allow && Date.now() < prompt.expiresAt);
      };
      const question = { prompt, handle, answer };
      this.questions.push(question);
      publish();
    });
  }
  /** Tells the agent what came of it: while the server can't be reached, again until nobody waits for it any more. */
  private async answer({ id, expiresAt }: BrowserOffer, answer: BrowserAnswer) {
    for (let next = 500; ; next = Math.min(next * 2, 8_000)) {
      try {
        return await this.api.answer(id, answer);
      } catch (error) {
        if (!isDown(error) || this !== current || Date.now() + next > expiresAt) throw error;
        await new Promise((resolve) => setTimeout(resolve, next));
      }
    }
  }
  private async perform(offer: BrowserOffer) {
    const command = this.profile && validOffer(offer, this.profile);
    const agent = this.profile?.agents.find((a) => a.id === offer.agentId);
    if (!command || !agent || !this.online) {
      await this.api.answer(offer.id, { ok: false, text: "Browser control is unavailable." });
      return;
    }
    const feed = command.action === "plan" ? new PlanFeed(command.steps, command.open) : undefined;
    const job: Job = { agentId: offer.agentId, handle: "tab" in command ? command.tab : undefined, feed };
    this.jobs.set(offer.id, job);
    const active = () =>
      this === current &&
      this.jobs.get(offer.id) === job &&
      this.online &&
      !this.profile?.paused &&
      offer.expiresAt > Date.now();
    publish();
    /** What its agent goes on with while the rest is being done: the end of it is only good after that. */
    let told: Promise<unknown> | undefined;
    try {
      const { answer, state, capture } = await this.tabs.run({
        offer: { ...offer, command },
        agent,
        feed,
        find: (miss) => this.api.find(offer.id, miss),
        wait: (step, waited) =>
          untilOver(
            async () => {
              const seen = await this.api.wait(offer.id, step, waited?.told() ?? []).catch((error) => {
                if (!isDown(error)) throw error;
                // Nobody knows yet.
                return { said: "The browser was offline as you waited: read the page.", over: false, most: Infinity };
              });
              return { ...seen, over: seen.over && !waited?.busy() };
            },
            // Its answer has to get there in time.
            () => active() && offer.expiresAt - Date.now() > 8_000,
            () => (waited ? `${waited.told()} ${waited.busy()}` : ""),
          ),
        tell: (answer) => {
          told = this.answer(offer, answer).catch(() => {});
        },
        approve: (prompt) => (active() ? this.confirm(prompt, job.handle) : Promise.resolve(false)),
        begin: () => this.api.begin(offer.id),
        active,
        step: (action, handle, target) => {
          job.handle = handle ?? job.handle;
          return this.step(action, job.agentId, handle, target);
        },
      });
      if (this !== current) return;
      if (capture) notice = "capture";
      // Called off meanwhile: the server let go of it, and nobody waits for the answer, unless the connection is why.
      const reply = active()
        ? answer
        : { ok: false, text: this.online ? "The person stopped sharing this tab." : LOST };
      this.jobs.delete(offer.id);
      publish();
      if (state === "stopped" && !reply.text) return;
      await told;
      await this.answer(offer, reply);
    } catch (error) {
      if (issue(error) === "revoked" && this === current) await this.forget("revoked");
    } finally {
      this.cancel((_, id) => id === offer.id);
      if (this === current) publish();
    }
  }
  /** A short list of what the agents did, in memory. No typed values, addresses, page contents or screenshots. */
  private step(action: BrowserAction, agentId: string, handle?: string, target?: string) {
    const activity: Activity = { id: ++steps, agentId, handle, at: Date.now(), action, target, state: "working" };
    if (action !== "tabs") this.recent = [...this.recent.slice(-79), activity];
    publish();
    return (state: Activity["state"], named?: string) => {
      activity.state = state;
      // A control's name at a glance. What one agent tells another is read whole.
      const name = named ?? activity.target;
      activity.target = action === "say" ? name : name?.slice(0, 80);
      publish();
    };
  }

  /**
   * The person limited the extension's site access in the browser. Every site goes at once, even when the app and the
   * sites of their own choice stay, so ask the browser what the extension still reaches.
   */
  async removed() {
    if (!(await permits(this.credential.server))) {
      this.online = false;
      notice = "access";
      this.cancel();
      await this.tabs.clear();
      publish();
      return;
    }
    for (const g of this.tabs.shared) {
      if (!(await permits(g.origin))) await this.handle({ type: "unshare", handle: g.handle });
    }
  }

  async pause(paused: boolean) {
    if (!this.profile || this.updatingPause) throw new Problem("unavailable");
    this.updatingPause = true;
    try {
      if (paused) {
        this.localPause = true;
        this.profile.paused = true;
        this.cancel();
        this.recent = [];
        publish();
        await Promise.all([chrome.storage.local.set({ paused: true }), this.tabs.clear()]);
      }
      await this.api.pause(paused);
      if (!paused && current === this) {
        await chrome.storage.local.set({ paused: false });
        this.profile.paused = false;
        this.localPause = false;
      }
    } finally {
      this.updatingPause = false;
      publish();
    }
  }
  cancelPromptForTab(id: number) {
    const handles = this.tabs.handlesOn(id);
    for (const question of this.questions) {
      if (question.handle && handles.includes(question.handle)) question.answer(false);
    }
  }
  async forget(reason?: Issue) {
    if (this !== current) return;
    pairing = true;
    current = undefined;
    clearTimeout(this.retry);
    this.lifetime.abort();
    this.cancel();
    notice = reason;
    publish();
    try {
      await Promise.all([
        chrome.storage.local.remove(["credential", "paused"]),
        forgetMaps(),
        watcher.keepOnly([]),
        this.tabs.clear(),
      ]);
      if (reason !== "revoked") {
        try {
          await this.api.disconnect();
        } catch {
          notice = "disconnected";
        }
      }
    } finally {
      pairing = false;
      publish();
    }
  }
  async handle(message: Exclude<Message, { type: "pair" }>): Promise<Answer> {
    switch (message.type) {
      case "refresh":
        if (!(await permits(this.credential.server))) throw new Problem("access");
        await this.sync();
        void this.listen();
        break;
      case "watch": {
        const watching = () => this === current && !!this.profile && !this.profile.paused && !this.questions.length;
        await this.tabs.reveal(message.handle, watching);
        break;
      }
      case "reveal": {
        const question = this.questions.find((q) => q.prompt.id === message.id);
        const pending = () => !!question && this.questions.includes(question);
        if (!pending() || !question?.handle) throw new Problem("expired");
        await this.tabs.reveal(question.handle, pending);
        break;
      }
      case "decide": {
        const question = this.questions.find((q) => q.prompt.id === message.id);
        if (!question) throw new Problem("expired");
        question.answer(message.allow === true);
        break;
      }
      case "share": {
        // While connected, a change to the browser's agents is already here. The server checks every command again.
        if (!this.online) await this.sync();
        const may = (id: string) =>
          this === current && this.online && !this.profile?.paused && this.profile?.agents.find((a) => a.id === id);
        const agents = message.agentIds.flatMap((id) => may(id) || []);
        if (agents.length < message.agentIds.length) throw new Problem("unavailable");
        const end = Date.now() + SHARE_MS;
        const on = await this.tabs
          .share(message.tabId, message.origin, agents, (id) => !!may(id), SHARE_MS)
          // Nothing is wrong with the connection: the browser or the page itself takes no agent.
          .catch((error) => Promise.reject(error instanceof Problem ? error : new Problem("tab")));
        const looking = on.filter((g) => message.look?.includes(g.agentId));
        // Without it they read the page for themselves.
        const seen = await inTime(end - Date.now(), this.tabs.look(looking)).catch(() => undefined);
        return { ...view(), seen };
      }
      case "begin":
        await this.tabs.begin(message.tabId, message.agentId, message.words, message.at);
        break;
      case "unshare":
        this.cancel((job) => job.handle === message.handle);
        await this.tabs.unshare(message.handle);
        break;
      case "letGo":
        await this.tabs.letGo(message.hold);
        break;
      case "quiet":
        await this.tabs.quiet(message.agentId);
        break;
      case "keepWatch":
        if (!this.profile?.agents.some((a) => a.id === message.watch.agentId)) throw new Problem("unavailable");
        if (!(await watcher.add(message.watch))) throw new Problem("full");
        break;
      case "endWatch":
        await watcher.end(message.id);
        break;
      case "pause":
        await this.pause(message.paused);
        break;
      case "disconnect":
        await this.forget();
        break;
    }
    return view();
  }
}

async function restore() {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  await indicators.restore();
  const { cleanup } = await chrome.storage.session.get("cleanup");
  if (Array.isArray(cleanup)) await Promise.all(cleanup.map((g) => hide(g)));
  const { credential, paused } = await chrome.storage.local.get<{ credential?: Credential; paused?: boolean }>([
    "credential",
    "paused",
  ]);
  if (credential) {
    current = new Session(credential, paused === true);
    void current.listen();
  }
  publish();
  if (!(await chrome.alarms.get("reconnect"))) await chrome.alarms.create("reconnect", { periodInMinutes: 1 });
}
const ready = restore();

async function receive(message: Message) {
  await ready;
  if (message.type === "view") return view();
  if (message.type === "pair") {
    const pair = parsePairing(message.pairing);
    const name = message.name.trim();
    if (!pair || !name || name.length > DEVICE_LIMITS.name) throw new Problem("code");
    if (current || pairing) throw new Problem("unavailable");
    pairing = true;
    try {
      const { server, code } = pair;
      if (!(await permits(server))) throw new Problem("access");
      const { browser, token } = await exchange(server, code, name);
      const credential = { server, token };
      await chrome.storage.local.set({ credential, paused: false });
      current = new Session(credential);
      current.profile = { ...browser, paused: false };
      current.online = true;
      notice = undefined;
      publish();
      void current.listen();
    } finally {
      pairing = false;
    }
    return view();
  }
  const session = current;
  if (!session) throw new Problem("revoked");
  try {
    return await session.handle(message);
  } catch (error) {
    if (issue(error) === "revoked") await session.forget("revoked");
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  // A page can only relinquish its own grant. Only the extension UI can approve, pair or resume.
  if (message?.type === "takeOver" && sender.tab?.id !== undefined && sender.frameId === 0) {
    if (current?.tabs.owned(message.handle, sender.tab.id, sender.documentId)) void current.pause(true).catch(() => {});
    return;
  }
  // Nor does it go anywhere by saying this: it tells where an agent led it from where its person did.
  if (message?.type === "goes" && sender.tab?.id !== undefined && sender.frameId === 0) {
    current?.tabs.goes(sender.tab.id, sender.documentId);
    return;
  }
  // The app's own page, through bridge.js: it can open the panel on the person's click and learn whether this browser
  // is connected. Nothing it says pairs or allows anything.
  const page = sender.frameId === 0 ? pairingPage(sender.tab?.url) : null;
  if (page && message?.type === "open" && sender.tab) {
    openPanel(sender.tab.windowId);
    return;
  }
  if (page && message?.type === "hello") {
    void ready.then(() => reply(here(page.origin)));
    return true;
  }
  if (sender.url !== panel || !message || typeof message.type !== "string") return;
  void receive(message).then(
    (value) => reply({ ok: true, value }),
    (error) => reply({ ok: false, issue: issue(error) }),
  );
  return true;
});
chrome.runtime.onStartup.addListener(() => void ready.then(() => current?.listen()));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "reconnect") return;
  void ready.then(() => {
    void current?.listen();
    void watcher.look();
  });
});
chrome.tabs.onRemoved.addListener((id) => {
  for (const handle of current?.tabs.handlesOn(id) ?? []) void current?.handle({ type: "unshare", handle });
});
/** The browser's own right click: the panel's actions on the words selected, and a question about the page. */
const MENU: [PageAct, "selection" | "page", string][] = [
  ["reply", "selection", "reply"],
  ["ask", "selection", "askThis"],
  ["task", "selection", "toTask"],
  ["ask", "page", "askPage"],
];
chrome.runtime.onInstalled.addListener(() => {
  void chrome.tabs.query({}).then((tabs) => tabs.forEach(greet));
  chrome.contextMenus.removeAll(() => {
    for (const [act, context, name] of MENU)
      chrome.contextMenus.create({
        id: `${act}-${context}`,
        contexts: [context],
        title: chrome.i18n.getMessage(name),
        documentUrlPatterns: ["http://*/*", "https://*/*"],
      });
  });
});
chrome.contextMenus.onClicked.addListener(({ menuItemId, selectionText }, tab) => {
  const item = MENU.find(([act, context]) => `${act}-${context}` === menuItemId);
  if (!item || tab?.id === undefined || tab.incognito) return;
  openPanel(tab.windowId);
  // The panel may not be there yet: it finds this when it opens, on that tab. A page's own words, never the page.
  const { id: tabId, windowId } = tab;
  void chrome.storage.session.set({
    offer: { act: item[0], selection: selectionText, tabId, windowId, at: Date.now() },
  });
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url || change.status === "complete") greet(tab);
  if (change.status === "loading" || change.url) current?.cancelPromptForTab(id);
  void current?.tabs.changedTab(id, change, tab);
});
chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (origins?.length) void current?.removed();
});
// The person allowed the app's site again in the browser: reconnect now rather than at the next retry.
chrome.permissions.onAdded.addListener(({ origins }) => {
  if (origins?.length && notice === "access") void current?.handle({ type: "refresh" }).catch(() => {});
});

let windowId: number | undefined;
async function detached() {
  if (windowId !== undefined) {
    try {
      await chrome.windows.update(windowId, { focused: true });
      return;
    } catch {
      windowId = undefined;
    }
  }
  const win = await chrome.windows.create({ type: "popup", url: panel, width: 410, height: 760, focused: true });
  windowId = win?.id;
}
chrome.windows.onRemoved.addListener((id) => {
  if (id === windowId) windowId = undefined;
});
/** open() needs the original click. Several Chromium browsers do not expose a side panel. */
function openPanel(windowId: number) {
  if (chrome.sidePanel?.open) void chrome.sidePanel.open({ windowId }).catch(detached);
  else void detached();
}
chrome.action.onClicked.addListener((tab) => {
  openPanel(tab.windowId);
  void ready.then(() => {
    publish();
    if (!current) void chrome.runtime.sendMessage({ type: "pairing-gesture" }).catch(() => {});
  });
});
