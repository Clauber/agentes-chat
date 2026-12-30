import {
  type BrowserAction,
  type BrowserAgent,
  type BrowserAnswer,
  type BrowserCommand,
  type BrowserHold,
  type BrowserMiss,
  type BrowserOffer,
  type BrowserRisk,
  COLLEAGUES,
  DEVICE_LIMITS,
  inFewWords,
  type PlanDriver,
  PlanFeed,
  type PlanStep,
  runSteps,
  STILL_BEING_DONE,
  type StepPlace,
  type StepResult,
  scriptLines,
  stepCommand,
} from "@agenteschat/adapters/browser-device";
import { control, type Spot, saidTo, saidToAll, spotIn } from "@agenteschat/adapters/browser-script";
import type { Point } from "./drag";
import { pageFace } from "./face";
import type { Behind, Coming, PageResult, PageTask } from "./page";
import { pictureOf, resized } from "./picture";
import {
  allowedSite,
  FOLLOW_MS,
  type Follow,
  followedSite,
  Problem,
  type Prompt,
  permissionPattern,
  reviewReason,
  type SharedTab,
  siteAccess,
  withinLimit,
} from "./protocol";
import { learn, type SiteMap } from "./site-map";
import type { TabIndicators } from "./tab-indicators";

declare const agentesPage: typeof import("./page");

/** One agent's access to one tab. Several agents can each have theirs to the same tab. */
interface Grant extends SharedTab {
  documentId: string;
  agent: BrowserAgent;
  /** Set by the agent's own action on the page. Until then, or its next command, the grant follows the tab's site. */
  follow?: Follow;
  /** A page began to load in the tab. Its new document is not covered until the grant is shown there again. */
  loading?: boolean;
  /** Until then the page may be on its way to another one that no hand of its person's took it to. */
  goes?: number;
  /** The first number free for a control's handle, so an old page's handle never means a control of a new one. */
  next: number;
  /** What the others did here up to this entry of the tab's log is known to this agent. */
  heard: number;
  /** When it last acted on the page, and what already said it was loading then. */
  acted?: number;
  /** When its person last wrote to it from beside this page. */
  shared?: number;
  /** When its last plan came, whether it acted or only looked, and the turn of its agent's it is of. */
  called?: number;
  run?: string;
  busy?: number;
  /** The last picture this agent got of the tab: its pixels to one of the window's, and how far that was scrolled. */
  shot?: { documentId: string; scale: number; scrolled: Point };
  /** The action a person is deciding, as the page showed it. */
  held?: { id: string; command: OnControl; on?: string; risk?: BrowserRisk; link?: string };
}
type OnControl = Extract<BrowserCommand, { ref: string }>;
/** Colleagues in the same tab that a step waits for by name, as they stand now. */
export interface Waited {
  /** The turns of those that told the agent something by name, once they had done something here. */
  told: () => string[];
  /** One of the others still has steps to do here. */
  busy: () => boolean;
}
type State = "done" | "failed" | "denied" | "stopped" | "asked";
export type Approve = (question: Prompt) => Promise<boolean>;
export type Context = {
  offer: BrowserOffer;
  agent: BrowserAgent;
  approve: Approve;
  /** A plan's steps, as they come. */
  feed?: PlanFeed;
  /** The server tells which control a name means, by its handle. None: nobody can tell. */
  find?: (miss: BrowserMiss) => Promise<{ ref: string; line: string } | undefined>;
  /** The server says when the agent's colleagues, whom the step at this place waits for, are there, and how often it waited. */
  wait?: (step: number, waited?: Waited) => Promise<{ said: string; over: boolean; nth?: number }>;
  /** Answers the agent while the steps after that are still being done. */
  tell?: (answer: BrowserAnswer) => void;
  /** The server checks this work's access again: before a command, and in a plan after the person was asked. */
  begin: () => Promise<{ domains: string[] | null }>;
  active: () => boolean;
  /** For the panel: a step began on this control. What it returns says how it ended. */
  step?: (action: BrowserAction, handle?: string, target?: string) => (state: State, target?: string) => void;
};

type Picture = NonNullable<Grant["shot"]> & { image: string; width: number; height: number };
type Outcome = { answer: BrowserAnswer; state: State; capture?: boolean };
class Refusal extends Error {
  constructor(
    message: string,
    readonly state: State = "failed",
    /** No one control has the name it was given. */
    readonly unnamed = false,
    /** A name of this page's own, in a closed part of it or of a series it has: nobody needs to say which is meant. */
    readonly own?: "kept" | "series",
  ) {
    super(message);
  }
}
const takeOver = () => chrome.i18n.getMessage("takeOver");
const indicator = (agent: BrowserAgent) => ({ ...pageFace(agent), takeOver: takeOver() });

const success = (text: string): BrowserAnswer => ({ ok: true, text });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** What this comes to, if it does by then. */
export const inTime = <T>(ms: number, work: Promise<T>): Promise<T | undefined> =>
  Promise.race([work, pause(ms).then(() => undefined)]);
const BACKGROUND =
  "This tab is in the background, and a screenshot would take the front from the person. Use read instead. Background tabs run timers slowly, so read again after waiting.";
const stopped = () => new Refusal("The person stopped sharing or the document changed.", "stopped");
const refused = () => new Refusal("The person declined this action. Stop and wait for their instructions.", "denied");
const publicTab = ({ handle, agentId, title, origin, tabId }: Grant): SharedTab => ({
  handle,
  agentId,
  title,
  origin,
  tabId,
});
const address = ({ handle, origin, run }: Pick<Grant, "handle" | "origin" | "run">) => ({ handle, origin, run });

type Injected = Extract<PageResult, { ok: true }> & { documentId: string };
async function inject(tabId: number, task: PageTask, documentId?: string): Promise<Injected> {
  if (task.kind === "show") {
    const [installed] = await chrome.scripting.executeScript({ target: { tabId }, files: ["page.js"] });
    if (installed?.frameId !== 0 || !installed.documentId) throw stopped();
    documentId = installed.documentId;
  }
  const [top] = await chrome.scripting.executeScript({
    target: documentId ? { tabId, documentIds: [documentId] } : { tabId },
    // The browser can hold a script for a tab that is loading and run it in the next document, without the page script.
    func: (input: PageTask) =>
      typeof agentesPage === "undefined"
        ? { ok: false as const, text: "The tab or control changed. Read the page again.", unnamed: false }
        : agentesPage.onPage(input),
    args: [task],
  });
  if (top?.frameId !== 0 || !top.documentId) throw stopped();
  // Something in the page script failed. Nobody stopped anything.
  if (!top.result) throw new Refusal("That didn't work on this page now. Read it and go on.");
  if (!top.result.ok) throw new Refusal(top.result.text, "failed", top.result.unnamed);
  return { documentId: top.documentId, ...top.result };
}
export async function hide(grant: Pick<Grant, "handle" | "origin" | "tabId" | "documentId">) {
  // It has yet to answer: `cover` sees then that nobody has it any more.
  if (!grant.documentId) return;
  // Nobody waits for a page that has an alert open.
  const hidden = inject(grant.tabId, { kind: "hide", ...address(grant) }, grant.documentId);
  await inTime(1_000, hidden).catch(() => {});
}
/** Whether the browser lets the extension into this site now. It does everywhere unless the person limited it. */
const reaches = (url: string) => chrome.permissions.contains({ origins: [permissionPattern(url)] });

/** The address a new tab or a navigation came to. Its scripts and pictures may still be loading. */
async function arrived(id: number, active: () => boolean) {
  const end = Date.now() + 20_000;
  while (active() && Date.now() < end) {
    const tab = await chrome.tabs.get(id);
    if (tab.url && tab.url !== "about:blank" && !tab.pendingUrl) return tab;
    await pause(25);
  }
  throw new Refusal("This tab did not finish loading. Have the person share it when ready.");
}

const MAP = "map:";
const siteMap = async (origin: string): Promise<SiteMap> =>
  (await chrome.storage.local.get<Record<string, SiteMap>>(MAP + origin).catch(() => ({}) as Record<string, SiteMap>))[
    MAP + origin
  ] ?? {};
/** What was learned goes with the pairing: the next person of this browser starts from nothing. */
export async function forgetMaps() {
  const keys = await chrome.storage.local.getKeys();
  await chrome.storage.local.remove(keys.filter((key) => key.startsWith(MAP)));
}

/** How long a control or words may take to show up. */
const FIND_MS = 6_000;
/** With others at work in the tab: a name that isn't there by then is most likely a wrong one. */
const SHARED_FIND_MS = 1_500;
/** A part to read that isn't there by then is most often the agent's own word for the page, which it gets instead. */
const PART_MS = 300;
/** With somebody to ask which control a name means, the rest of the wait comes after their answer. */
const ASK_MS = 250;
/** Its turn comes by then, or something is wrong. */
const TURN_MS = 20_000;
/** An agent is at its steps for this long after one, with others behind it, or while more may still come. */
const GOES_ON_MS = { behind: 900, open: 1_200 };
const LOOKING = new Set<string>(["read", "scroll", "screenshot"]);
/** The page may do as many of these in one visit: more than it gets through before it answers. */
const SETTING = new Set<string>(["click", "set"]);
const ROW_MOST = 24;
const WAIT_MS = 15_000;
const SHARED_WAIT_MS = 5_000;
/** The page may still be answering what its agent did this recently. */
const ANSWERS_MS = 1_200;
/** The browser makes two pictures in any one second for an extension. */
const PICTURES_MS = 1_050;
/** It is waited for as long as the page itself says (`still`), and never longer than this. */
const SETTLES_MS = 2_500;
/** An agent that acted here this recently is still at work here. */
const RECENT_MS = 30_000;

/** The control what was done says it was done to. */
const nameIn = (did: string) => /“(.*?)”/s.exec(did)?.[1];
/** `Bass: roots on 1 and 3, bars 1-16` is `Bass` beside a cursor, which has its agent's name. The others read it whole. */
function partName(part: string, { name }: BrowserAgent): string {
  const words = part.startsWith(`${name}: `) ? part.slice(name.length + 2) : part;
  return /^([^:]{2,24}): /.exec(words)?.[1] ?? words;
}

/** `said`: words of its own, and none of what it did. `run`: the turn it was in. */
type News = { by: string; name: string; text: string; said?: string; run?: string; at: number };
const NEWS_MOST = 600;
/** A line for each agent, with what it did last. */
const newsLines = (news: News[]) =>
  [...new Set(news.map(({ by }) => by))].map((by) => {
    const all = news.filter((entry) => entry.by === by);
    const did = inFewWords(all.map(({ text }) => text));
    const from = did.findIndex((_, i) => did.slice(i).join(" ").length <= NEWS_MOST);
    return `- ${all[0]?.name}: ${from > 0 ? "… " : ""}${from < 0 ? `… ${did.at(-1)?.slice(-NEWS_MOST)}` : did.slice(from).join(" ")}`;
  });

type Did = NonNullable<Injected["also"]>[number];
/** A plan under way, or one whose turn comes after its agent's last. */
interface Work {
  agentId: string;
  turn: Turn;
  feed: PlanFeed;
  /** The step in hand. -1 before the first. */
  at: number;
  handle?: string;
  /** Its waits for the colleagues, by their place among the steps: the how manieth of its turn each is. */
  nth: Map<number, number>;
  /** What came of the steps the page did in the same visit as the one before them, by their place. */
  passed: Map<number, Did>;
  /** Clicks its agent may name again: they are done, or are being done, and it hasn't seen that. */
  owed?: Set<string>;
  /** It wrote music for the page, which plays that by itself (`band.ts`). */
  plays?: boolean;
}
/** A click by what it names, or a switch turned on: the same one again would undo it. */
const clickOf = ({ action, on, in: among, ref, text }: PlanStep) =>
  action === "click" || (action === "set" && text === "on") ? JSON.stringify([on ?? ref, among]) : "";
/** Where on the page a step is, by its agent's words: the edges a drag names, and the pixels of its last picture. */
function places(
  { documentId, shot }: Grant,
  command: OnControl,
  on = "",
  within?: string,
): Partial<Extract<PageTask, { kind: "do" }>> {
  let scrolled: Point | undefined;
  const seen = shot?.documentId === documentId ? shot : undefined;
  // `5,3 @ Piano roll` can be a cell of a drawing. The page tells.
  const cell = !!within && !!spotIn(on).at;
  const placed = ({ at, in: among, ...spot }: Spot) => {
    if (at && !seen && !among && !cell)
      throw new Refusal("A point is a pixel of a screenshot. Take one first, then point.");
    if (at) scrolled = seen?.scrolled;
    return { ...spot, among, ...(at && seen ? { at: [at[0] / seen.scale, at[1] / seen.scale] as const } : {}) };
  };
  if (command.action !== "drag") {
    const { at } = ["click", "double_click", "press"].includes(command.action) ? placed(spotIn(on)) : {};
    return at ? { spot: { at }, scrolled } : {};
  }
  const { side, at, on: name, ref } = placed(spotIn(on || command.ref));
  const to = placed(spotIn(command.to));
  const scale = seen?.scale ?? 1;
  return { command: ref ? { ...command, ref } : command, on: name, spot: { side, at }, to, scrolled, scale };
}
/** An agent's turn, over all the plans of it. */
interface Turn {
  /** The end of what is still being done, with how it ended when the agent was answered before that. */
  ends?: Promise<BrowserAnswer | undefined>;
  /** The clicks among those (`clickOf`), and what was done as the turn opened. Not done twice if its next call names them. */
  owed?: Set<string>;
  /** How many of its waits for the colleagues its hands have come to, and since when they stand there. */
  nth: number;
  since?: number;
  /** When it last waited for each of its colleagues by name. */
  heard: Map<string, number>;
}
const TURNS = 60;
/** What changes the page for everybody waits this long for those still at their pieces. */
const HOLDS_MS = 10_000;
const LINES_MOST = 500;
/** What is still to be done of all this, the step in hand first. */
const stepsLeft = (works: Work[]) =>
  works.flatMap(({ feed, at }) => feed.steps.slice(Math.max(0, at))).filter(({ team }) => team !== true);
/** The same as its agent wrote it. */
function leftOf(works: Work[]) {
  const text = scriptLines(stepsLeft(works)).join("; ");
  return text.length > LINES_MOST ? `${text.slice(0, LINES_MOST)} … and more` : text;
}

/** A grant covers exactly one agent, one tab and one origin. No tab ID is sent off the device. */
export class Tabs {
  private grants = new Map<string, Grant>();
  private works = new Set<Work>();
  private turns = new Map<string, Turn>();
  /** What the agents did in a tab, for the others that share it. In memory, and gone with the tab's last grant. */
  private logs = new Map<number, News[]>();
  private shots: Promise<unknown> = Promise.resolve();
  /** The picture still to be taken of a document, for all who asked for one since the last. */
  private pictures = new Map<string, Promise<Picture>>();
  /** When the last two were taken. */
  private taken: number[] = [];
  private maps = new Map<string, Promise<SiteMap>>();
  constructor(
    readonly server: string,
    private indicators: TabIndicators,
    private changed: () => void,
  ) {}
  get shared() {
    return [...this.grants.values()].map(publicTab);
  }
  get cleanup() {
    return [...this.grants.values()].map((g) => ({ ...address(g), documentId: g.documentId, tabId: g.tabId }));
  }
  private on(tabId: number) {
    return [...this.grants.values()].filter((g) => g.tabId === tabId);
  }
  handlesOn(tabId: number) {
    return this.on(tabId).map((g) => g.handle);
  }
  owned(handle: string, tabId: number, document?: string) {
    const g = this.grants.get(handle);
    return !!g && g.tabId === tabId && g.documentId === document;
  }
  async unshare(handle: string) {
    const grant = this.grants.get(handle);
    if (!grant) return;
    this.grants.delete(handle);
    this.changed();
    const others = this.on(grant.tabId);
    if (!others.length) this.logs.delete(grant.tabId);
    await Promise.all([hide(grant), others.length ? this.mark(grant.tabId) : this.indicators.clear(grant.tabId)]);
  }
  async clear(allowed: string[] = []) {
    await Promise.all(
      [...this.grants.values()].filter((g) => !allowed.includes(g.agentId)).map((g) => this.unshare(g.handle)),
    );
  }
  /** The toolbar and the tab's group name whoever came first, and the others with them. */
  private mark(tabId: number) {
    const [first, ...others] = this.on(tabId);
    if (!first) return this.indicators.clear(tabId);
    return this.indicators.show(
      tabId,
      first.agentId,
      indicator(first.agent),
      others.map((g) => g.agent.name),
    );
  }
  /**
   * All of these agents get the tab at once: their cursors come up together. `most`: a page that hasn't answered by
   * then, as one with an alert open, is theirs all the same, and shows them once it does.
   */
  async share(
    tabId: number,
    origin: string,
    agents: BrowserAgent[],
    active: (id: string) => boolean,
    most?: number,
  ): Promise<Grant[]> {
    const now = () => chrome.tabs.get(tabId).catch(() => undefined);
    const isThere = (tab?: chrome.tabs.Tab) =>
      !!tab && !tab.incognito && allowedSite(tab.url, this.server)?.origin === origin;
    const tab = await now();
    const has = (id: string) => this.on(tabId).find((g) => g.agentId === id);
    const added: Grant[] = [];
    const come = agents
      .filter(({ id }) => !has(id))
      .map((agent) => ({ agent, handle: crypto.randomUUID().slice(0, 8) }));
    const [first] = come;
    // Whoever has it already goes along to its next page.
    if (!isThere(tab) || (first && tab?.pendingUrl)) throw new Problem("tab");
    if (first) {
      const room = this.grants.size + come.length <= DEVICE_LIMITS.tabs * 2;
      if (!room || !come.every(({ agent }) => active(agent.id))) throw new Problem("unavailable");
      const seats = come.map(({ agent, handle }) => ({ handle, from: 1, ...pageFace(agent) }));
      const show = inject(tabId, { kind: "show", handle: first.handle, origin, takeOver: takeOver(), seats });
      const shown = most === undefined ? await show : await inTime(most, show);
      if (!shown && !isThere(await now())) throw new Problem("tab");
      const { documentId, text: title } = shown ?? { documentId: "", text: tab?.title ?? "" };
      const heard = this.logs.get(tabId)?.length ?? 0;
      for (const { agent, handle } of come) {
        const grant: Grant = { handle, tabId, agentId: agent.id, agent, origin, title, documentId, next: 1, heard };
        if (!shown) grant.loading = true;
        // Meanwhile it lost its access, or got the tab in another way.
        if (!active(agent.id) || has(agent.id)) {
          await hide(grant);
          continue;
        }
        added.push(grant);
        this.grants.set(handle, grant);
        if (!shown) void this.cover(grant, false);
      }
      await this.mark(tabId);
    }
    const all = agents.flatMap(({ id }) => (active(id) ? (has(id) ?? []) : []));
    if (all.length < agents.length) {
      await Promise.all(added.map((g) => this.unshare(g.handle)));
      throw stopped();
    }
    for (const grant of all) grant.shared = Date.now();
    if (added.length) this.changed();
    return all;
  }

  /** The page as each of these agents, all on this tab, reads it: looked at once for all of them. */
  async look(grants: Grant[]): Promise<Record<string, string>> {
    const [first] = grants;
    if (!first || first.loading) return {};
    const known = await this.map(first.origin);
    const around = grants.map((grant) => this.around(grant));
    const seats = grants.map(({ handle }, i) => ({
      handle,
      room: DEVICE_LIMITS.text - 200 - (around[i]?.length ?? 0),
    }));
    const { reads = [] } = await inject(
      first.tabId,
      { kind: "reads", ...address(first), seats, known },
      first.documentId,
    );
    return Object.fromEntries(
      grants.flatMap((grant, i) => {
        const read = reads[i];
        if (!read?.text) return [];
        grant.next = read.next;
        return [[grant.agentId, `${around[i]}${read.text}`]];
      }),
    );
  }

  /** What it has to do, said at its cursor, which goes to where on the page that begins: a name as a script writes it. */
  async begin(tabId: number, agentId: string, words?: string, at?: string) {
    const grant = this.on(tabId).find((g) => g.agentId === agentId);
    if (!grant) return;
    const { on, in: among, ref } = at ? control(at) : {};
    const task: PageTask = { kind: "say", start: true, words, on, among, ref, ...address(grant) };
    await inject(tabId, task, grant.documentId).catch(() => {});
  }

  /** The page says that it goes to another one, and that its person's hand has nothing to do with it. */
  goes(tabId: number, documentId?: string) {
    for (const g of this.on(tabId)) if (g.documentId === documentId) g.goes = Date.now() + FOLLOW_MS;
  }
  /**
   * A page began or ended loading in a shared tab. Another site, a lost permission or a hidden URL ends the sharing,
   * unless an agent's own action led the tab there: then every grant on it follows (ADR 0304, addendum of 2026-12-14).
   * Each agent's own list of sites is checked again at its next command.
   */
  async changedTab(tabId: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
    const grants = this.on(tabId);
    if (!grants.length || (!change.status && !change.url)) return;
    const site = tab.incognito ? null : allowedSite(tab.url, this.server);
    const moved = grants.filter((g) => g.origin !== site?.origin);
    if (!site || (moved.length && !(await this.follows(grants, site.href)))) {
      await Promise.all((site ? moved : grants).map((g) => this.unshare(g.handle)));
      return;
    }
    for (const grant of moved) grant.origin = site.origin;
    if (moved.length) this.changed();
    if (change.status === "loading") for (const grant of grants) grant.loading = true;
    await Promise.all(grants.map((g) => this.cover(g, change.status === "complete")));
  }

  /**
   * Shows the grant on the tab's document as soon as that one can be read, well before its last picture arrives. The
   * browser holds the script until then. `last`: the page is complete, so failing now ends the sharing.
   */
  private async cover(grant: Grant, last: boolean) {
    const live = () => this.grants.get(grant.handle) === grant;
    if (!live()) return;
    const seats = [{ handle: grant.handle, from: grant.next, ...pageFace(grant.agent) }];
    const task: PageTask = { kind: "show", ...address(grant), takeOver: takeOver(), seats };
    try {
      const shown = await inject(grant.tabId, task);
      if (!live()) return hide({ ...grant, documentId: shown.documentId });
      if (grant.documentId !== shown.documentId) Object.assign(grant, { held: undefined, goes: undefined, busy: 0 });
      // It ended loading and is the same page: what it went for was a file, or nothing.
      else if (last) grant.goes = undefined;
      grant.documentId = shown.documentId;
      grant.title = shown.text;
      grant.loading = false;
      this.changed();
    } catch {
      if (last && live()) await this.unshare(grant.handle);
    }
  }

  /**
   * An agent just acted, and the page went by itself: agents at work in a tab don't go where its person takes it. The
   * site must be in that agent's list when it acted, and the browser must let the extension in.
   */
  private async follows(grants: Grant[], url: string) {
    const isLed = grants.some(({ goes = 0 }) => Date.now() < goes);
    return isLed && grants.some((g) => followedSite(url, this.server, g.follow)) && (await reaches(url));
  }

  /** A command can come while the page the last action led to still loads. Wait for its new document. */
  private async loaded(handle: string, active: () => boolean) {
    const grant = this.grants.get(handle);
    const tab = grant && (await chrome.tabs.get(grant.tabId).catch(() => undefined));
    if (!grant || !tab || (!grant.loading && !tab.pendingUrl)) return grant;
    const same = () => active() && this.grants.get(handle) === grant;
    await arrived(grant.tabId, same).catch(() => {});
    const end = Date.now() + 10_000;
    while (same() && grant.loading && Date.now() < end) await pause(20);
    // A move inside the page has no new document to wait for.
    if (same() && grant.loading) await this.cover(grant, true);
    return this.grants.get(handle);
  }

  private async checked(grant: Grant, documentId: string, active: () => boolean) {
    const tab = await chrome.tabs.get(grant.tabId);
    if (
      !active() ||
      this.grants.get(grant.handle) !== grant ||
      grant.documentId !== documentId ||
      tab.pendingUrl ||
      tab.incognito ||
      allowedSite(tab.url, this.server)?.origin !== grant.origin
    )
      throw stopped();
    return tab;
  }

  /** The person said no, or the time for an answer ended: the cursor no longer points at that control. */
  async letGo(hold: string) {
    const grant = [...this.grants.values()].find((g) => g.held?.id === hold);
    if (!grant) return;
    grant.held = undefined;
    await inject(grant.tabId, { kind: "dismiss", ...address(grant) }, grant.documentId).catch(() => {});
  }

  /** Its person stopped it: what it wrote for an instrument would go on playing by itself. */
  async quiet(agentId: string) {
    const mine = [...this.grants.values()].filter((g) => g.agentId === agentId);
    await Promise.all(mine.map((g) => inject(g.tabId, { kind: "quiet", ...address(g) }, g.documentId).catch(() => {})));
  }

  /** Let the person watch a shared tab or review the target of a critical action. */
  async reveal(handle: string, pending: () => boolean) {
    const grant = this.grants.get(handle);
    if (!grant) throw new Problem("tab");
    const tab = await this.checked(grant, grant.documentId, pending).catch(() => {
      throw new Problem("tab");
    });
    if (!pending()) throw new Problem("expired");
    await chrome.tabs.update(grant.tabId, { active: true });
    if (pending()) await chrome.windows.update(tab.windowId, { focused: true });
  }

  async run(context: Context): Promise<Outcome> {
    const { command, agentId, id, run = id } = context.offer;
    let state: State = "done";
    let capture = false;
    const turn = this.turn(run);
    const { feed = new PlanFeed() } = context;
    const opens = command.action === "plan" && command.opens;
    const work: Work = { agentId, turn, feed, at: -1, nth: new Map(), passed: new Map() };
    if (opens) turn.owed = new Set([...(turn.owed ?? []), ...feed.steps.map(clickOf)]);
    else [work.owed, turn.owed] = [turn.owed, undefined];
    /** The clicks that did what they are for. */
    const did = new Set<string>();
    /** Asked once for each: the agent may be answered at a wait its hands have yet to come to. */
    const waits = new Map<number, Promise<string>>();
    const wait = (at: number) => {
      const asked =
        waits.get(at) ??
        (context.wait?.(at) ?? Promise.resolve({ said: "", nth: 0 })).then(({ said, nth }) => {
          if (nth) work.nth.set(at, nth);
          return said;
        });
      waits.set(at, asked);
      return asked;
    };
    /** A step's failure is its answer: the agent reads it with what the steps before it did. */
    const step: PlanDriver["step"] = async (one, tab, place) => {
      [work.at, work.handle] = [place.index, tab ?? work.handle];
      try {
        const answer = await this.step(context, one, tab, place, { work, turn, wait });
        if (answer.answer.ok && !answer.stuck) did.add(clickOf(one));
        const nth = work.nth.get(place.index);
        if (nth) [turn.nth, turn.since] = [nth, undefined];
        return answer;
      } catch (error) {
        // Its cursor stays: the others of the row are next.
        if (error instanceof Refusal && error.own === "series")
          return { answer: { ok: false, text: error.message }, absent: true };
        const handle = tab ?? one.tab;
        const grant = typeof handle === "string" ? this.grants.get(handle) : undefined;
        // Its agent goes on from where a step came to nothing. It leaves what the person said no to.
        if (grant?.agentId === agentId && !(error instanceof Refusal && error.state === "failed"))
          await inject(grant.tabId, { kind: "dismiss", ...address(grant) }, grant.documentId).catch(() => {});
        state = error instanceof Refusal ? error.state : "failed";
        capture = error instanceof Problem && error.issue === "capture";
        const text =
          error instanceof Refusal
            ? error.message
            : capture
              ? "Click the extension icon with this tab active, then request a new screenshot."
              : "The browser action could not be verified. Check the shared tab before trying again.";
        return { answer: { ok: false, text } };
      }
    };
    if (command.action !== "plan") {
      const alone = { index: 0, behind: 0, open: false, coming: async () => undefined };
      const { answer } = await step(command as PlanStep, undefined, alone);
      return { answer, state, capture };
    }
    const first = command.tab ? this.grants.get(command.tab) : this.last(agentId);
    if (first?.agentId === agentId) {
      first.called = Date.now();
      work.handle = first.handle;
      if (command.part) void this.begin(first.tabId, agentId, partName(command.part, first.agent));
    }
    const earlier = turn.ends;
    const ends = Promise.withResolvers<BrowserAnswer>();
    turn.ends = opens ? ends.promise.then(() => undefined) : undefined;
    this.works.add(work);
    let wrong = 0;
    /** The clicks the early answer says are still being done. Its hands go on while the page is read for it. */
    let owed: Set<string> | undefined;
    const answer = await runSteps(
      {
        step,
        // An answer a few seconds late is lost, and with it what the steps did.
        left: () => (context.active() ? context.offer.expiresAt - Date.now() - 5_000 : 0),
        look: async (tab, room, going) => {
          const grant = await this.loaded(tab, context.active);
          if (!grant || grant.agentId !== agentId || state === "stopped") return { ok: false, text: "" };
          if (going) wrong = await this.wrong(grant);
          else await this.settle(grant, context.active);
          return success(await this.read(grant, room, true, going));
        },
        ready: async () => earlier,
        ahead: async (from, tab) => {
          const grant = this.grants.get(tab);
          if (!grant || grant.agentId !== agentId) return from;
          const coming = feed.steps.map((step, i) => ({ i, step })).filter(({ i, step }) => i >= from && !step.team);
          const steps = coming.map(({ step: { action, on, in: among, ref, text } }) => {
            return { action, on, among, ref, text } as Coming;
          });
          const task: PageTask = { kind: "ahead", steps, ...address(grant) };
          const { first = 0 } = await inject(grant.tabId, task, grant.documentId);
          if (first >= 0) return coming[first]?.i ?? from;
          const said: string[] = [];
          for (const [i, { team }] of feed.steps.entries()) if (i >= from && team) said.push(await wait(i));
          const mine = [...this.works].filter((w) => w.agentId === agentId && w.handle === tab);
          const left = leftOf(mine);
          owed = new Set(stepsLeft(mine).map(clickOf));
          // Nothing but the wait was left: its end is the answer.
          return left ? [...said, `${STILL_BEING_DONE} ${left}.`].join("\n") : from;
        },
        wrong: async (tab) => {
          const grant = this.grants.get(tab);
          if (!grant) return;
          await this.settle(grant, context.active);
          return (await this.wrong(grant)) > wrong ? "The page says that something is wrong now." : undefined;
        },
      },
      { ...command, tab: command.tab ?? first?.handle },
      feed,
      context.tell &&
        ((early) => {
          turn.ends = ends.promise;
          if (!opens) turn.owed = owed;
          context.tell?.(early);
        }),
    ).catch(() => ({
      ok: false,
      text: "The browser action could not be verified. Read the tab before trying again.",
    }));
    this.works.delete(work);
    // One that did nothing is still to be done when the turn's next call names it.
    const next = [turn, ...[...this.works].filter((w) => w.turn === turn)];
    for (const click of feed.steps.map(clickOf)) if (!did.has(click)) for (const { owed } of next) owed?.delete(click);
    ends.resolve(answer);
    if (work.plays && !context.active()) await this.quiet(agentId);
    const ended = state === "done" && !answer.ok && !("hold" in answer) ? "failed" : state;
    return { answer, state: context.active() ? ended : "stopped", capture };
  }

  private turn(run: string) {
    const turn: Turn = this.turns.get(run) ?? { nth: 0, heard: new Map() };
    this.turns.set(run, turn);
    const [oldest] = this.turns.keys();
    if (this.turns.size > TURNS && oldest) this.turns.delete(oldest);
    return turn;
  }
  /** Its hands have come to where they wait for the colleagues, and one of those in this tab still has steps before there. */
  private waitsFor(work: Work, turn: Turn, tabId: number) {
    const late = [...this.works].some(
      ({ agentId, handle, at, nth }) =>
        agentId !== work.agentId &&
        this.grants.get(handle ?? "")?.tabId === tabId &&
        [...nth].some(([place, n]) => n === turn.nth && at < place),
    );
    if (!late || !turn.nth) return false;
    turn.since ??= Date.now();
    return Date.now() - turn.since < HOLDS_MS;
  }
  /** How those of its colleagues stand in this tab that an agent's step waits for by name. */
  private waited(tabId: number, some: string[], me: BrowserAgent, turn: Turn): Waited {
    const told = () =>
      some.flatMap((by) => {
        const log = (this.logs.get(tabId) ?? []).filter((one) => one.by === by && one.at > (turn.heard.get(by) ?? 0));
        const run = log.at(-1)?.run;
        const now = log.filter((one) => one.run === run);
        const made = now.findIndex(({ said }) => !said);
        return run &&
          made >= 0 &&
          now.slice(made).some(({ said }) => said && (saidTo(me.name, said) || saidToAll(said)))
          ? [{ by, run }]
          : [];
      });
    const busy = () => {
      const there = new Set(told().map(({ by }) => by));
      return [...this.works].some(({ agentId, handle, feed, at }) => {
        const here = this.grants.get(handle ?? "")?.tabId === tabId;
        const left = feed.steps.slice(Math.max(0, at));
        // How those stand that wait for somebody by name themselves, the server knows.
        if (!here || !some.includes(agentId) || there.has(agentId) || Array.isArray(left[0]?.team)) return false;
        const end = left.findIndex(({ team }) => team === true);
        return end < 0 ? feed.open || left.length > 0 : left.slice(0, end).some(({ team }) => !team);
      });
    };
    return { told: () => told().map(({ run }) => run), busy };
  }
  /** How many things the page says are wrong. */
  private async wrong(grant: Grant) {
    const wrongs: PageTask = { kind: "wrongs", ...address(grant) };
    return (await inject(grant.tabId, wrongs, grant.documentId).catch(() => undefined))?.wrong ?? 0;
  }

  /** The tab of a plan that names none: the one its person wrote beside or this agent used, whichever came last. */
  private last(agentId: string) {
    const mine = [...this.grants.values()].filter((g) => g.agentId === agentId);
    // Work that began before its person wrote beside another page doesn't bring it back here.
    const at = ({ acted = 0, called = acted, shared = 0 }: Grant) => Math.max(Math.min(acted, called), shared);
    return mine.sort((a, b) => at(b) - at(a))[0];
  }

  /** Until the page answered what was done to it. */
  private async settle(grant: Grant, active: () => boolean) {
    const from = Date.now();
    while (active()) {
      if (grant.loading) await this.loaded(grant.handle, active);
      const passed = Date.now() - from;
      const task: PageTask = { kind: "still", passed, ...address(grant) };
      const now = await inject(grant.tabId, task, grant.documentId).catch(() => null);
      if ((now && !now.waiting) || passed > SETTLES_MS) return;
      await pause(30);
    }
  }

  /** Other agents have this tab too, whose steps may be waiting for these. */
  private shares(grant: Grant) {
    return this.on(grant.tabId).some((g) => g !== grant && Date.now() - (g.called ?? 0) < RECENT_MS);
  }

  /** What each control of the site opens, as agents in this browser found out (`site-map.ts`). */
  private map(origin: string) {
    const kept = this.maps.get(origin) ?? siteMap(origin);
    this.maps.set(origin, kept);
    return kept;
  }
  private async learned({ origin }: Grant, { learned }: Injected) {
    if (!learned) return;
    const next = this.map(origin).then((map) => learned.reduce((all, one) => learn(all, one), map));
    this.maps.set(origin, next);
    await chrome.storage.local.set({ [MAP + origin]: await next }).catch(() => {});
  }

  private async read(grant: Grant, room: number, changes = false, going = false) {
    const around = this.around(grant);
    const known = await this.map(grant.origin);
    const task: PageTask = { kind: "read", ...address(grant), changes, going, known, room: room - around.length };
    const result = await inject(grant.tabId, task, grant.documentId);
    void this.learned(grant, result);
    const { text, next } = result;
    grant.next = next ?? grant.next;
    return `${around}${text}`;
  }

  private log(grant: Grant, text: string, said?: string) {
    const at = Date.now();
    grant.acted = at;
    const log = this.logs.get(grant.tabId) ?? [];
    log.push({ by: grant.agentId, name: grant.agent.name, run: grant.run, text, said, at });
    this.logs.set(grant.tabId, log);
  }

  /** Who else is in this tab, what they did since this agent last looked, and what they are at. */
  private around(grant: Grant) {
    const others = this.on(grant.tabId).filter((g) => g !== grant);
    const log = this.logs.get(grant.tabId) ?? [];
    const news = log.slice(grant.heard).filter((entry) => entry.by !== grant.agentId);
    grant.heard = log.length;
    if (!others.length && !news.length) return "";
    const names = others.map((g) => g.agent.name).join(", ");
    const did = newsLines(news);
    const doing = others.flatMap(({ handle, agent }) => {
      const left = leftOf([...this.works].filter((work) => work.handle === handle));
      return left ? [`- ${agent.name}: ${left}`] : [];
    });
    return [
      ...(names ? [`${COLLEAGUES.here} ${names}.`] : []),
      ...(did.length ? [COLLEAGUES.did, ...did] : []),
      ...(doing.length ? [COLLEAGUES.doing, ...doing] : []),
      "",
    ].join("\n");
  }

  private async step(
    { offer, agent, approve, begin, active, step, find, wait: ask }: Context,
    one: PlanStep,
    current: string | undefined,
    { index, resume, coming, open, row }: StepPlace,
    { work, turn, wait }: { work: Work; turn: Turn; wait: (at: number) => Promise<string> },
  ): Promise<StepResult> {
    const { agentId, expiresAt } = offer;
    const plan = offer.command.action === "plan";
    if (!active()) throw stopped();
    const passed = work.passed.get(index);
    if (passed) {
      step?.(one.action, current, one.on)?.("done", nameIn(passed.text));
      return { answer: success(passed.text), tab: current, stuck: passed.stuck };
    }
    const click = clickOf(one);
    if (click && work.owed?.delete(click)) {
      step?.(one.action, current, one.on)?.("done", one.on);
      return {
        answer: success(`“${one.on ?? one.ref}” was done already, by what was under way: it isn't clicked twice.`),
        tab: current,
      };
    }
    if (one.team) {
      if (one.team === true && work.plays)
        return { answer: success("What you wrote plays by itself, in time with the others: nobody is waited for.") };
      const grant = this.grants.get(current ?? "") ?? this.last(agentId);
      const at = grant?.agentId === agentId ? grant : undefined;
      const some = Array.isArray(one.team) ? one.team : undefined;
      const seen =
        at &&
        this.patiently(at, 0, active, () =>
          inject(at.tabId, { kind: "waits", some: !!some, ...address(at) }, at.documentId),
        );
      const { text: brought } = (await seen?.catch(() => undefined)) ?? {};
      if (some) {
        const waited = at && this.waited(at.tabId, some, agent, turn);
        const { said, over } = (await ask?.(index, waited)) ?? { said: "", over: true };
        for (const id of some) turn.heard.set(id, Date.now());
        // What comes after somebody's work can't be done before it.
        if (!over) throw new Refusal(said);
        return { answer: success(said) };
      }
      // A call ends with a wait for all of them. One that only opened or added what its piece goes in has yet to begin.
      if (brought && /^\s*team\s*$/i.test(String(one.text)))
        return {
          answer: success(`${brought}, and nobody was waited for: do your piece with what it shows, then wait team.`),
        };
      return { answer: success(await wait(index)) };
    }
    const kept = resume ? [...this.grants.values()].find((g) => g.agentId === agentId && g.held?.id === resume) : null;
    if (kept === undefined) throw new Refusal("The page changed since the person's answer. Read it and go on.");
    const wanted = kept?.held ?? stepCommand(one, current);
    if (!wanted) throw new Refusal("You have no tab here. Open one, or ask the person to share theirs.");
    const { command, on } = wanted;
    const says = command.action === "wait" || command.action === "say" ? command.text : on;
    const about = "url" in command ? new URL(command.url).host : says;
    const ended = step?.(command.action, "tab" in command ? command.tab : undefined, about);
    try {
      let grant = kept ?? ("tab" in command ? await this.loaded(command.tab, active) : undefined);
      // Looked at right after the step before it, the page may not have answered that one yet.
      if (grant && LOOKING.has(command.action) && Date.now() - (grant.acted ?? 0) < ANSWERS_MS && "tab" in command) {
        await this.settle(grant, active);
        grant = await this.loaded(command.tab, active);
      }
      if (!active()) throw stopped();
      if ("tab" in command && (!grant || grant.agentId !== agentId)) throw stopped();
      if (grant) {
        // Where the agent's last action led the tab, it has arrived. Only this command's own action may lead it further.
        grant.follow = undefined;
        grant.run = offer.run ?? offer.id;
      }
      let { domains } = offer;
      const allowed = (url: string) => allowedSite(url, this.server, domains);
      if (grant && !allowed(grant.origin)) throw stopped();
      const documentId = grant?.documentId ?? "";
      if (grant) await this.checked(grant, documentId, active);
      /** A person's answer, and the server's go-ahead again after it. */
      const askPerson = async (question: Pick<Prompt, "reason" | "origin"> & Partial<Prompt>) => {
        const { id } = offer;
        const { action } = command;
        if (!(await approve({ id, agentId, expiresAt, action, tabId: grant?.tabId, ...question }))) throw refused();
      };
      const goAhead = async () => {
        ({ domains } = await begin());
        if (!active() || (grant && !allowed(grant.origin))) throw stopped();
      };

      if ("url" in command) {
        const site = allowed(command.url);
        if (!site) throw stopped();
        const access = siteAccess(command, agentId, this.shared, await reaches(site.href));
        const reason = reviewReason(command, undefined, access);
        if (reason)
          await askPerson({
            reason,
            origin: grant?.origin ?? site.origin,
            destination: site.href,
            requestHost: access === "ask",
          });
        if (access !== "tab" && !(await reaches(site.href))) throw refused();
        if (!plan || reason) await goAhead();
        if (!allowed(command.url)) throw stopped();
        grant =
          command.action === "open"
            ? await this.open(site, agent, domains, active)
            : await this.navigate(grant, site, domains, active);
        const { handle, title, origin } = grant;
        this.log(grant, `opened ${origin}`);
        ended?.("done", site.host);
        const answer = plan
          ? `Opened ${origin} in tab ${handle}.`
          : JSON.stringify({ tab: handle, site: origin, title });
        return { answer: success(answer), tab: handle };
      }

      if (command.action === "tabs") {
        if (!plan) await goAhead();
        const tabs = this.shared
          .filter((g) => g.agentId === agentId && allowed(g.origin))
          .map((g) => ({ tab: g.handle, site: g.origin, title: g.title }));
        ended?.("done");
        return { answer: success(JSON.stringify(tabs)) };
      }
      if (!grant) throw stopped();
      const tab = grant.handle;
      const { tabId } = grant;
      const done = (text: string, target?: string): StepResult => {
        ended?.("done", target);
        return { answer: success(text), tab };
      };

      if (command.action === "say") {
        const { text: words, ref } = command;
        const task: PageTask = { kind: "say", words, ref: on ? undefined : ref, on, among: one.in, ...address(grant) };
        const { text: at } = await inject(tabId, task, documentId);
        this.log(grant, `says “${words}”${at ? ` at “${at.slice(0, 80)}”` : ""}`, words);
        return done("Said.", words);
      }
      if (command.action === "play") {
        const { text: words, tempo, beats, stop, piece = offer.run ?? offer.id, band = [] } = command;
        const here = this.on(tabId).filter((g) => band.includes(g.agentId));
        const bars = { piece, band: here.map((g) => g.handle), words, tempo, beats };
        const task: PageTask = { ...(stop ? { kind: "quiet" } : { kind: "play", ...bars }), ...address(grant) };
        const { text } = await inject(tabId, task, documentId);
        // The others read the notes, to go with them.
        this.log(grant, scriptLines([one]).join());
        work.plays = !stop;
        return done(text, nameIn(text) ?? (stop ? undefined : `${tempo} bpm`));
      }
      if ("ref" in command) {
        const { steps } = work.feed;
        /** What a step of the plan has behind it, as far as that is here. */
        const stands = (at: number) => {
          const next = steps.slice(at + 1);
          // Where it waits for a colleague, that one needs the page.
          const till = next.findIndex(({ team }) => Array.isArray(team));
          const now = till < 0 ? next : next.slice(0, till);
          // Its words and a wait for all of them need nothing of the page to stay as it is for it.
          const left = now.filter(({ team, action }) => !team && action !== "say");
          return {
            after: steps[at + 1]?.on ?? (open && !steps[at + 1] ? undefined : ""),
            behind: Math.max(0, steps.length - at - 1),
            rest: left.length ? GOES_ON_MS.behind : open && till < 0 ? GOES_ON_MS.open : 0,
            looks: !open && left.every(({ action }) => LOOKING.has(action)),
          };
        };
        /** Those right behind it that set something in this tab. */
        const next: Behind[] = [];
        for (const [i, row] of steps.slice(index + 1, index + 1 + ROW_MOST).entries()) {
          const may = SETTING.has(command.action) && SETTING.has(row.action) && !row.risk;
          const does = may && !work.owed?.has(clickOf(row)) && stepCommand(row, tab);
          if (!does || !("ref" in does.command) || does.command.action === "say" || does.command.tab !== tab) break;
          if (does.on && !row.in && spotIn(does.on).at) break;
          next.push({ command: does.command, on: does.on, among: row.in, ...stands(index + 1 + i) });
        }
        const task: Extract<PageTask, { kind: "do" }> = {
          kind: "do",
          command,
          on,
          among: one.in,
          ...places(grant, command, on, one.in),
          step: crypto.randomUUID().slice(0, 8),
          ...stands(index),
          ...(next.length ? { next } : {}),
          dry: !plan,
          once: row === "absent",
          plan: offer.id,
          ...address(grant),
        };
        const looks = command.action === "read" || command.action === "scroll";
        const send = async (more: Partial<typeof task> = {}): Promise<Injected> => {
          // A click, a key or a choice can take the tab to another site. Its grant may follow there for a short while.
          if (command.action !== "fill" && !looks) grant.follow = { until: Date.now() + FOLLOW_MS, domains };
          const hold = this.waitsFor(work, turn, tabId);
          const result = await inject(tabId, { ...task, hold, ...more }, documentId);
          if (result.asks) return send({ ...more, after: (await coming()) ?? "" });
          grant.next = result.next ?? grant.next;
          if (!result.missing && !result.waiting) {
            grant.busy = result.busy ?? grant.busy;
          }
          void this.learned(grant, result);
          return result;
        };
        let did: Injected;
        let meant = "";
        if (kept?.held) {
          const { risk, link } = kept.held;
          did = await this.patiently(grant, SHARED_FIND_MS, active, () =>
            send({ held: resume, reviewed: { risk, link } }),
          );
          kept.held = undefined;
        } else {
          const reads = command.action === "read";
          const most = reads ? PART_MS : row === "absent" ? 0 : this.shares(grant) ? SHARED_FIND_MS : FIND_MS;
          const named = on && !looks && command.action !== "mark" && command.action !== "replace";
          const ask = named && offer.command.action === "plan" && offer.command.ask ? find : undefined;
          const first = ask ? Math.min(ASK_MS, most) : most;
          const result = await this.patiently(grant, first, active, () => send()).catch(async (error) => {
            if (error instanceof Refusal && error.unnamed && reads) return;
            if (!ask || !(error instanceof Refusal) || !error.unnamed) throw error;
            // One beside it was there just now: this one won't come.
            if (row && error.own === "series") throw error;
            const found = error.own ? undefined : await this.meant(grant, index, command.action, ask);
            if (!found) return this.patiently(grant, most, active, () => send());
            meant = `“${on}” is ${found.line}.\n`;
            const { ref } = found;
            const listed = { command: { ...command, ref }, on: undefined, listed: true };
            return this.patiently(grant, most, active, () => send(listed));
          });
          if (!result) {
            const page = await this.read(grant, DEVICE_LIMITS.text - 200);
            return { ...done(`No part is named “${on}”. The whole page:\n${page}`), whole: true };
          }
          did = result;
          if (did.needs) {
            const { risk, link, ref, beside } = did.needs;
            if (link && !allowed(link)) throw new Refusal("That leads to a site you aren't allowed on.");
            // The grant follows a link or form to a site the extension reaches. Anywhere else it would end there.
            const away = link && new URL(link).origin !== grant.origin && !(await reaches(link)) ? link : undefined;
            const reason = reviewReason(command, risk, undefined, away);
            const about = {
              ...(did.text ? { target: did.text } : {}),
              ...(beside ? { beside } : {}),
              ...("text" in command ? { value: command.text } : {}),
              ...(away ? { link: withinLimit(away) } : {}),
            };
            const found = { ...command, ref };
            if (reason && reason !== "site" && plan) {
              const id = task.step;
              grant.held = { id, command: found, on, risk, link };
              ended?.("asked", did.text);
              const hold: BrowserHold = { id, risk: reason, site: grant.origin, step: 0, ...about };
              return { answer: { ok: false, text: "", hold }, tab };
            }
            if (reason) await askPerson({ reason, origin: grant.origin, ...about });
            await goAhead();
            await this.checked(grant, documentId, active);
            did = await this.patiently(grant, SHARED_FIND_MS, active, () =>
              send({ command: found, on: undefined, dry: false, reviewed: { risk, link } }),
            );
          }
        }
        if (!active()) throw stopped();
        if (looks) return done(did.text, on);
        for (const [i, one] of [did, ...(did.also ?? [])].entries()) {
          if (i) work.passed.set(index + i, one);
          if (one.already || one.stuck) grant.acted = Date.now();
          else this.log(grant, one.text);
        }
        return { ...done(`${meant}${did.text}`, nameIn(did.text)), stuck: did.stuck };
      }
      if (!plan) await goAhead();
      if (command.action === "wait") {
        const words = command.text;
        const has: PageTask = { kind: "has", words, ...address(grant) };
        await this.patiently(grant, this.shares(grant) ? SHARED_WAIT_MS : WAIT_MS, active, () =>
          inject(tabId, has, grant.documentId),
        ).catch((error) => {
          throw error instanceof Refusal && error.unnamed ? new Refusal(`“${words}” didn't show up.`) : error;
        });
        return done(`“${words}” is there.`, words);
      }
      if (command.action === "read") return done(await this.read(grant, DEVICE_LIMITS.text - 200));
      if (command.action === "scroll")
        return done(
          (await inject(tabId, { kind: "scroll", pixels: command.pixels, ...address(grant) }, documentId)).text,
        );
      if (command.action === "focus") {
        const { windowId } = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tabId, { active: true });
        if (active()) await chrome.windows.update(windowId, { focused: true });
        return done("Focused.");
      }
      if (command.action === "close") {
        const shared = this.on(tabId).length > 1;
        await this.unshare(tab);
        if (!active()) throw stopped();
        if (!shared) await chrome.tabs.remove(tabId);
        ended?.("done");
        const text = shared ? "You left the tab. Another agent still uses it, so it stays open." : "Closed.";
        return { answer: success(text), tab: null };
      }
      const answer = await this.capture(grant, documentId, active);
      ended?.("done");
      return { answer, tab };
    } catch (error) {
      ended?.(error instanceof Refusal ? error.state : "failed");
      throw error;
    }
  }

  /** Which control a name means, when the page has none so called or several are: the server is asked. */
  private async meant(grant: Grant, step: number, action: BrowserAction, find: NonNullable<Context["find"]>) {
    const controls = await inject(grant.tabId, { kind: "controls", action, ...address(grant) }, grant.documentId);
    if (!controls.text) return;
    grant.next = controls.next ?? grant.next;
    const shown = (await chrome.tabs.get(grant.tabId)).url;
    // Without what follows the path, which may hold somebody's own.
    const url = shown ? new URL(shown).origin + new URL(shown).pathname : grant.origin;
    return find({ step, url, controls: controls.text }).catch(() => undefined);
  }

  /** Tries again until what is looked for is there and it is this agent's turn on the page. */
  private async patiently(grant: Grant, ms: number, active: () => boolean, look: () => Promise<Injected>) {
    const from = Date.now();
    let missed = 0;
    // What says it is loading on a page nothing was done to yet says so always.
    let before = from - (grant.acted ?? 0) < WAIT_MS ? grant.busy : undefined;
    while (true) {
      const sent = Date.now();
      const result = await look();
      if (!result.missing && !result.waiting) return result;
      if (!active()) throw stopped();
      // Its own timers are slow in a tab nobody sees, so the page answers at once there.
      if ((ms || result.waiting) && Date.now() - sent < 100) await pause(40);
      if (result.missing) missed += Date.now() - sent;
      before ??= result.busy ?? 0;
      const loading = (result.busy ?? 0) > before && Date.now() - from < FIND_MS;
      const own = result.kept ? "kept" : result.series ? "series" : undefined;
      if (missed >= ms && !loading) throw new Refusal(result.text, "failed", true, own);
      if (Date.now() - from > TURN_MS) throw new Refusal("This part of the page stayed busy. Read it and go on.");
    }
  }

  private async open(site: URL, agent: BrowserAgent, domains: string[] | null, active: () => boolean) {
    if (this.grants.size >= DEVICE_LIMITS.tabs * 2) throw stopped();
    // In the background, so the person's own tab keeps the front and their typing goes where they expect.
    const { id } = await chrome.tabs.create({ url: site.href, active: false });
    if (id === undefined) throw stopped();
    const { url } = await arrived(id, active);
    // A site often answers from another address of its own (`example.com` from `www.example.com`).
    const there = allowedSite(url, this.server, domains);
    if (!there || (there.origin !== site.origin && !(await reaches(there.href))))
      throw new Refusal("The site led to another one you aren't allowed on. Its tab stays open for the person.");
    const [grant] = await this.share(id, there.origin, [agent], active);
    if (!grant) throw stopped();
    grant.follow = { until: Date.now() + FOLLOW_MS, domains };
    return grant;
  }

  /** The tab moves with every grant on it. The page an agent is working on isn't another one's to leave. */
  private async navigate(grant: Grant | undefined, site: URL, domains: string[] | null, active: () => boolean) {
    if (!grant) throw stopped();
    const busy = this.on(grant.tabId).find((g) => g !== grant && Date.now() - (g.acted ?? 0) < RECENT_MS);
    if (busy) throw new Refusal(`${busy.agent.name} is working in this tab. Open the address in your own tab instead.`);
    const { documentId } = grant;
    const until = Date.now() + FOLLOW_MS;
    grant.follow = { until, domains };
    for (const g of this.on(grant.tabId)) Object.assign(g, { loading: true, goes: until });
    await chrome.tabs.update(grant.tabId, { url: site.href });
    const next = await this.loaded(grant.handle, active);
    if (!next || !active()) throw stopped();
    if (next.loading) throw new Refusal("The page did not finish loading. Read the tab before trying again.");
    if (next.documentId === documentId && new URL((await chrome.tabs.get(next.tabId)).url ?? "").href !== site.href)
      throw new Refusal("The page stayed where it was. Read it before trying again.");
    return next;
  }

  /**
   * It never brings a tab forward: that took the person's own tab and window from them at every screenshot. Those who ask
   * for one of the same page while it is still to be taken share it, each with checks of its own on either side.
   */
  private async capture(grant: Grant, documentId: string, active: () => boolean): Promise<BrowserAnswer> {
    const tab = await this.checked(grant, documentId, active);
    if (!tab.active) throw new Refusal(BACKGROUND);
    const theirs = this.pictures.get(documentId);
    const picture = theirs ?? this.shots.then(() => this.picture(grant, documentId, tab.windowId, active));
    if (!theirs) {
      this.pictures.set(documentId, picture);
      this.shots = picture.catch(() => {});
    }
    const taken = await picture.catch((error) => {
      // Whoever asked first may be gone.
      if (!theirs || !active()) throw error;
    });
    if (!taken) return this.capture(grant, documentId, active);
    const now = await this.checked(grant, documentId, active);
    if (now.windowId !== tab.windowId || !now.active) throw stopped();
    const { image, width, height, ...shot } = taken;
    grant.shot = shot;
    const text = `The tab as it is now, ${width} by ${height} pixels. A point of it can be clicked or dragged: X,Y from its top left.`;
    return { ok: true, text, image };
  }

  /** captureVisibleTab targets a window. Discard the image if the active document could have changed,
   * including switching away and back between the two checks. Block private or embedded controls on either side. */
  private async picture(grant: Grant, documentId: string, windowId: number, active: () => boolean): Promise<Picture> {
    const [before, last] = this.taken;
    if (before && last) await pause(Math.max(0, before + PICTURES_MS - Date.now()));
    // Who asks from here on wants the page as it is after this.
    this.pictures.delete(documentId);
    let changed = false;
    const switched = (info: chrome.tabs.OnActivatedInfo) => {
      if (info.windowId === windowId && info.tabId !== grant.tabId) changed = true;
    };
    const moved = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (id === grant.tabId && (change.status === "loading" || change.url)) changed = true;
    };
    const check = async (over = false) => {
      const current = await this.checked(grant, documentId, active);
      if (current.windowId !== windowId || !current.active) throw stopped();
      const { view } = await inject(grant.tabId, { kind: "snap", over, ...address(grant) }, documentId);
      if (!active() || changed || !view) throw stopped();
      return view;
    };
    chrome.tabs.onActivated.addListener(switched);
    chrome.tabs.onUpdated.addListener(moved);
    try {
      const view = await check();
      const { smaller, scale, width, height } = pictureOf(view.width, view.height, view.ratio);
      const take = () => {
        this.taken = [...this.taken.slice(-1), Date.now()];
        return chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: smaller ? 90 : 72 });
      };
      const jpeg = await take()
        // Those a worker took before it was started again it doesn't know of.
        .catch(async (error) => {
          if (!/per_second|quota/i.test(String(error))) throw error;
          await pause(PICTURES_MS);
          return take();
        })
        .catch(() => {
          throw new Problem("capture");
        });
      await check(true);
      const whole = jpeg.split(",")[1] ?? "";
      const image = smaller ? await resized(whole, width, height) : whole;
      if (!image.startsWith("/9j/") || image.length > DEVICE_LIMITS.image)
        throw new Refusal("The screenshot is too large.");
      return { image, width, height, documentId, scale, scrolled: view.scrolled };
    } finally {
      chrome.tabs.onActivated.removeListener(switched);
      chrome.tabs.onUpdated.removeListener(moved);
    }
  }
}
