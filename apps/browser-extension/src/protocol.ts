import {
  type BrowserAction,
  type BrowserCommand,
  type BrowserOffer,
  type BrowserPlan,
  type BrowserRisk,
  browserCommand,
  browserPlan,
  browserSite,
  DEVICE_LIMITS,
  type PairedBrowser,
} from "@agenteschat/adapters/browser-device";
import type { Locator } from "./locate";
import type { NewWatch } from "./watches";

export type Profile = PairedBrowser & { paused: boolean };
export interface Credential {
  server: string;
  token: string;
}
export interface SharedTab {
  tabId: number;
  handle: string;
  agentId: string;
  origin: string;
  title: string;
}

export interface Prompt {
  id: string;
  tabId?: number;
  agentId: string;
  expiresAt: number;
  action: BrowserAction;
  origin: string;
  destination?: string;
  requestHost?: boolean;
  link?: string;
  target?: string;
  /** The words of the row it stands in, where its name alone doesn't say which one it is. */
  beside?: string;
  value?: string;
  reason: BrowserRisk | "site";
}

export interface Activity {
  id: number;
  action: BrowserAction;
  /** The control's name or the site, as the page says it. In memory only, like the rest of the list. */
  target?: string;
  /** The tab it is on. */
  handle?: string;
  agentId: string;
  at: number;
  /** `asked`: it waits for the person on a card. */
  state: "working" | "done" | "denied" | "stopped" | "failed" | "asked";
}

export interface View {
  profile?: Profile;
  server?: string;
  online: boolean;
  tabs: SharedTab[];
  prompt?: Prompt;
  /** The tabs agents are acting in now. */
  working: string[];
  recent: Activity[];
  notice?: Issue;
}

export type Issue =
  | "code"
  | "invalid"
  | "access"
  | "offline"
  | "revoked"
  | "tab"
  | "unavailable"
  | "expired"
  | "refused"
  | "capture"
  | "disconnected"
  | "slow"
  | "full"
  | "older";
export class Problem extends Error {
  constructor(readonly issue: Issue) {
    super(issue);
  }
}

export type Message =
  | { type: "view" | "refresh" | "disconnect" }
  | { type: "pair"; pairing: string; name: string }
  /** `look`: those of them that get the page with the answer, each as it reads it. */
  | { type: "share"; agentIds: string[]; tabId: number; origin: string; look?: string[] }
  /** What an agent has to do of what was just sent, said at its cursor, and where on the page that begins. */
  | { type: "begin"; agentId: string; tabId: number; words?: string; at?: string }
  | { type: "unshare"; handle: string }
  | { type: "reveal"; id: string }
  | { type: "watch"; handle: string }
  /** An action that waited for a card won't happen: the agent lets go of its control. */
  | { type: "letGo"; hold: string }
  /** The person stopped this agent: what it plays of a page's instrument stops too. */
  | { type: "quiet"; agentId: string }
  | { type: "decide"; id: string; allow: boolean }
  | { type: "keepWatch"; watch: NewWatch }
  | { type: "endWatch"; id: string }
  | { type: "pause"; paused: boolean };

/** What the buttons beside selected words, and the browser's own right click, ask the panel for. */
export type PageAct = "reply" | "ask" | "task";
/** The panel to the page in front, over a port that lives while the panel is open (`tools.ts`). */
export type ToPage =
  | { type: "look"; color: string; face: number[]; acts: [PageAct, string][]; bar: boolean }
  /** `value`: what each pointed at says is wanted, to look at again later. The word stands beside it once chosen. */
  | { type: "pick"; on: boolean; value?: { price: string; other: string } }
  | { type: "unmark" }
  /** `auto`: only where nothing of the person's is written. */
  | { type: "put"; id: number; text: string; auto: boolean }
  | { type: "undo"; id: number }
  /** What the person has in sight there, in words. Asked only of a page of the app's own. */
  | { type: "sight"; id: number };
export type FromPage =
  | { type: "act"; act: PageAct; selection: string }
  /** `view`: where it stands, as a CSS inset of what is in sight. None: a private field is there, so no picture goes. */
  | { type: "picked"; element: { label: string; html: string }; view?: string }
  | { type: "value"; value: string; label: string; locator: Locator }
  | { type: "unpicked" }
  /** Whether the person is in a field that takes the agent's words, and whether a whole answer goes there: empty, with room. */
  | { type: "field"; here: boolean; ready: boolean }
  | { type: "done"; id: number; ok: boolean; text?: string };

/** What a page of the app asks through `bridge.ts`: who is there, and the panel, open on the person's click. */
export type BridgeMessage = "hello" | "open" | "pairing-gesture";

/** `seen`: the page, by the agent that reads it so. */
export type Answer = View & { seen?: Record<string, string> };
export async function ask(message: Message): Promise<Answer> {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Problem(result?.issue ?? "offline");
  return result.value;
}

function pairingParts(input: string) {
  const [server, code, ...extra] = input.trim().split(/\s+/);
  if (!server || !code || extra.length || !/^acbp_[A-Za-z0-9_-]{32}$/.test(code)) return null;
  const url = browserSite(server);
  return url && server.replace(/\/$/, "") === url.origin ? { url, code } : null;
}

/** Over https, or on this same computer. */
const reachable = (url: URL) => url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname);

export function parsePairing(input: string) {
  const parts = pairingParts(input);
  return parts && reachable(parts.url) ? { server: parts.url.origin, code: parts.code } : null;
}

/**
 * Why pasted text is no server and no code. `https`: a server at a plain http address, alone or in the app's own text.
 * `signIn`: the code "Open on another device" shows (`ABCD-EFGH`), which signs in to the account.
 */
export function pairingIssue(input: string): "code" | "https" | "signIn" {
  const text = input.trim();
  if (pairingParts(text) || /^http:\/\/\S+$/i.test(text)) return "https";
  return /^[A-Z0-9]{4}[-\s]?[A-Z0-9]{4}$/i.test(text) ? "signIn" : "code";
}

/**
 * Where the app opens for this person: a conversation, or their Devices. A code made in the desktop app says so
 * (`desktopApp`): they are signed in there and maybe not in this browser, so the server's own page hands its link to
 * that app. The browser's token is never part of an address.
 */
export function appAddress(
  server: string,
  { orgId, desktopApp }: Pick<Profile, "orgId" | "desktopApp">,
  agent?: string,
) {
  if (!desktopApp) {
    const page = agent ? `dm/agent/${encodeURIComponent(agent)}` : "settings/devices";
    return `${server}/org/${encodeURIComponent(orgId)}/${page}`;
  }
  const query = new URLSearchParams({ server, org: orgId, ...(agent ? { agent } : {}) });
  return `${server}/desktop/back#${encodeURIComponent(`agenteschat://desktop/signed-in?${query}`)}`;
}

/**
 * The server in what a person types or pastes: `chat.example.com`, with or without `https://`, any page of it, or a link
 * of the app's that names it. Only the address is kept. Null for anything else and for a server the extension can't reach.
 */
export function serverAddress(input: string): string | null {
  const text = input.trim();
  if (/^agenteschat:\/\//i.test(text)) return serverAddress(browserLink(text)?.searchParams.get("server") ?? "");
  const here = /^(localhost|127\.0\.0\.1)([:/]|$)/i.test(text);
  if (/\s/.test(text) || !(here || /^(https?:\/\/)?[^/:.]+[:.][^/]/i.test(text))) return null;
  const url = browserSite(/^https?:\/\//i.test(text) ? text : `${here ? "http" : "https"}://${text}`);
  return url && reachable(url) ? url.origin : null;
}
function browserLink(text: string) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** The server of a tab with a workspace open in it, so a person already in the app has nothing to type. */
export function appServer(value: string | undefined) {
  const url = value && browserSite(value);
  return url && reachable(url) && /^\/org\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\/|$)/i.test(url.pathname)
    ? url.origin
    : null;
}

/**
 * The app's pages that can suggest a one-time code: the settings that connect a browser, and the server's own page for a
 * browser its owner isn't signed in to. The actual origin is always shown before the person grants access.
 */
export function pairingPage(value: string | undefined) {
  const url = value && browserSite(value);
  return url &&
    /^\/(org\/[^/]+\/settings\/(devices(\/browser-setup)?|download)|connect\/browser)\/?$/.test(url.pathname)
    ? url
    : null;
}

/** The pages that do nothing else: whoever has one in front goes on there. */
export const connectingPage = (value: string | undefined) =>
  !!pairingPage(value) && /\/(devices\/browser-setup|connect\/browser)\/?$/.test(new URL(value ?? "").pathname);

export function suggestedPairing(pageUrl: string | undefined, text: string) {
  const page = pairingPage(pageUrl);
  const pair = parsePairing(text);
  return page && pair && page.origin === pair.server ? pair : null;
}

/** Some pages write all that is on them in their own address. What fits of it still says which page that is. */
export const withinLimit = (url: string) =>
  [url, url.replace(/#.*$/s, ""), url.replace(/[?#].*$/s, "")].find((u) => u.length <= DEVICE_LIMITS.url) ?? url;

/** Chromium site grants cover every port. Our document checks still compare the complete origin. */
export function permissionPattern(url: string) {
  const parsed = browserSite(withinLimit(url));
  if (!parsed) throw new Problem("access");
  return `${parsed.protocol}//${parsed.hostname}/*`;
}

export function allowedSite(value: string | undefined, server: string, domains: readonly string[] | null = null) {
  const url = value && browserSite(withinLimit(value), domains);
  if (
    !url ||
    url.origin === server ||
    ["chromewebstore.google.com", "chrome.google.com", "microsoftedge.microsoft.com"].includes(url.hostname)
  )
    return null;
  return url;
}

/** Treat the endpoint as input too. Never pass unvalidated objects through to a browser API. */
export function validOffer(offer: BrowserOffer, profile: Profile): BrowserCommand | BrowserPlan | null {
  if (
    profile.paused ||
    typeof offer.id !== "string" ||
    typeof offer.agentName !== "string" ||
    !profile.agents.some((a) => a.id === offer.agentId) ||
    !Number.isSafeInteger(offer.expiresAt) ||
    offer.expiresAt <= Date.now() ||
    (offer.domains !== null && (!Array.isArray(offer.domains) || !offer.domains.every((d) => typeof d === "string")))
  )
    return null;
  return browserPlan(offer.command) ?? browserCommand(offer.command);
}

/**
 * Whether a site command needs a person (ADR 0304, addendum of 2026-12-14). Within its own tab and origin it never
 * does. Elsewhere the agent decides while the browser lets the extension reach the site. Only a site the person kept
 * from the extension in the browser's own settings takes their gesture (`ask`), which grants that one site.
 */
export function siteAccess(
  command: Extract<BrowserCommand, { url: string }>,
  agentId: string,
  shared: SharedTab[],
  hostPermission: boolean,
) {
  const origin = new URL(command.url).origin;
  const handle = command.action === "navigate" ? command.tab : undefined;
  if (shared.some((tab) => tab.handle === handle && tab.agentId === agentId && tab.origin === origin)) return "tab";
  return hostPermission ? "site" : "ask";
}

/** After the agent's own action on a page, its tab's grant follows the tab to another site for a short while. */
export const FOLLOW_MS = 15_000;
export type Follow = { until: number; domains: readonly string[] | null };

/** The site a granted tab moved to, when the grant may follow it there. The browser's own access is checked apart. */
export function followedSite(url: string | undefined, server: string, follow?: Follow, now = Date.now()) {
  return follow && now <= follow.until ? allowedSite(url, server, follow.domains) : null;
}

/**
 * Why a person decides before this action, if anyone does. A critical consequence the page shows and the agent's own
 * `risk` always ask. Leaving the site asks only where the browser keeps the extension out: a site command it can't
 * reach (`site`), and a link or form its grant can't follow (`externalLink`).
 */
export function reviewReason(
  command: BrowserCommand,
  control?: BrowserRisk,
  access?: ReturnType<typeof siteAccess>,
  externalLink?: string,
): Prompt["reason"] | undefined {
  if (control || command.risk) return control ?? command.risk;
  if (externalLink) return "disclosure";
  if ("url" in command && (!access || access === "ask")) return "site";
}

/** The detached panel is a popup. It must never turn into the person's target window. */
export async function currentTab() {
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (win.id === undefined || win.incognito) return undefined;
  const [tab] = await chrome.tabs.query({ windowId: win.id, active: true });
  return tab;
}
