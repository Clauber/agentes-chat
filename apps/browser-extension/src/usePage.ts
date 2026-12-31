import { PAGE_LIMITS } from "@agenteschat/adapters/browser-device";
import { useEffect, useState } from "react";
import { cut } from "./cut";
import { MARKED, OWN_PAGE, SECRET, samePage } from "./dom";
import { allowedSite, currentTab } from "./protocol";

/** The page in front of the person: what a message from the panel is about. */
export interface OpenPage {
  /** One address in one tab: taking it off a message holds until another comes to the front. */
  key: string;
  tabId: number;
  origin: string;
  /** One of the app's own, which no agent is let into: what it shows goes with the message (ADR 0341 §5). */
  app?: true;
  url: string;
  title: string;
  icon?: string;
  /** The words selected on it now. */
  selection?: string;
  /** How many fields it has to fill in. Not there until the page has answered. */
  fields?: number;
}

const inTab = (tabId: number, { origin, href, host }: URL, tab: chrome.tabs.Tab): OpenTab => ({
  ...{ tabId, origin, url: href, icon: tab.favIconUrl },
  title: cut(tab.title || host, PAGE_LIMITS.title),
});

/** What goes of an address of the app: a workspace's page whole. Any other may be a key, as an invitation's is. */
const ownAddress = ({ origin, pathname, href }: URL) => (pathname.startsWith("/org/") ? href : origin);

/**
 * Runs in the page: whether it is one of the app's own, the words selected, and how much there is to fill. Nothing private
 * goes by being selected: not words with any `marked` among them, nor those of a field that is `secret`. Of a field's, the
 * browser says only where the field stands, also once the person has left it with them still selected.
 */
export const glance = (own: string, marked: string, secret: string) => {
  const words = getSelection();
  const field = words?.isCollapsed ? words.anchorNode?.childNodes[words.anchorOffset] : undefined;
  const isPrivate =
    (field instanceof Element && field.closest(secret)) ||
    [...document.querySelectorAll(marked)].some((el) => words?.containsNode(el, true));
  return {
    isOwn: !!document.querySelector(own),
    selection: isPrivate ? "" : String(words ?? "").trim(),
    fields: [
      ...document.querySelectorAll<HTMLElement>(
        "input:not([type=hidden],[type=submit],[type=button],[type=password],[type=search]),textarea,select",
      ),
    ].filter((el) => el.checkVisibility()).length,
  };
};

/** The page in front. `null`: there is none to talk about. Nothing until the browser has said. */
export function usePage(server: string) {
  const [page, setPage] = useState<OpenPage | null>();
  useEffect(() => {
    let turn = 0;
    /** The site of a page that said it is the app's own, away from the server's address: known at once from then on. */
    let own = "";
    const read = async () => {
      const now = ++turn;
      const tab = await currentTab().catch(() => undefined);
      const url = allowedSite(tab?.url, "");
      if (!tab || tab.id === undefined || tab.incognito || !url) {
        if (now === turn) setPage(null);
        return;
      }
      const site = `${tab.id} ${url.origin}`;
      const found = { ...inTab(tab.id, url, tab), key: `${tab.id} ${samePage(url.href)}` };
      const show = (seen?: Pick<OpenPage, "selection" | "fields">) => {
        if (now !== turn) return;
        const app = url.origin === server || own === site ? { app: true as const, url: ownAddress(url) } : {};
        setPage((last) => {
          const { selection, fields } = seen ?? (last?.key === found.key ? last : {});
          const next = { ...found, ...app, selection, fields };
          return last && JSON.stringify(last) === JSON.stringify(next) ? last : next;
        });
      };
      // The tab says at once which page it is. One that is loading, or has an alert open, answers much later.
      show();
      const top = await chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: glance, args: [OWN_PAGE, MARKED, SECRET] })
        .then(([result]) => result?.result)
        .catch(() => undefined);
      if (now !== turn) return;
      if (top) own = top.isOwn ? site : "";
      show({ selection: cut(top?.selection ?? "", PAGE_LIMITS.selection) || undefined, fields: top?.fields ?? 0 });
    };
    const again = () => void read();
    const changed = (_: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (tab.active && (change.url || change.title || change.favIconUrl || change.status === "complete")) again();
    };
    chrome.tabs.onActivated.addListener(again);
    chrome.tabs.onUpdated.addListener(changed);
    chrome.windows.onFocusChanged.addListener(again);
    // On the way to the panel, with words just selected on the page.
    document.documentElement.addEventListener("pointerenter", again);
    window.addEventListener("focus", again);
    again();
    return () => {
      turn++;
      chrome.tabs.onActivated.removeListener(again);
      chrome.tabs.onUpdated.removeListener(changed);
      chrome.windows.onFocusChanged.removeListener(again);
      document.documentElement.removeEventListener("pointerenter", again);
      window.removeEventListener("focus", again);
    };
  }, [server]);
  return page;
}

export type OpenTab = Pick<OpenPage, "tabId" | "origin" | "url" | "title" | "icon" | "app">;
/** The other tabs of this window a message can be about too. Read again when another page comes to the front. */
export function useOpenTabs(server: string, page: OpenPage | undefined) {
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const { key, title } = page ?? {};
  // biome-ignore lint/correctness/useExhaustiveDependencies: a page that arrives or names itself changes the list.
  useEffect(() => {
    let live = true;
    void (async () => {
      const front = await currentTab();
      const all = front ? await chrome.tabs.query({ windowId: front.windowId }) : [];
      const found = all.flatMap((tab) => {
        const url = allowedSite(tab.url, server);
        if (tab.id === undefined || tab.id === front?.id || !url || tab.discarded) return [];
        return [inTab(tab.id, url, tab)];
      });
      if (live) setTabs(found);
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [server, key, title]);
  return tabs;
}
