import type { BrowserAgent } from "@agenteschat/adapters/browser-device";
import { useEffect, useMemo, useRef, useState } from "react";
import { pageFace } from "./face";
import type { Locator } from "./locate";
import { usePref } from "./prefs";
import type { FromPage, PageAct, ToPage } from "./protocol";
import type { OpenPage } from "./usePage";
import { t } from "./words";

/** A value they chose to have watched, and how to find it again. */
export type Found = { value: string; label: string; locator: Locator };
export type Heard = {
  act: (act: PageAct, selection: string) => void;
  picked: (element: { label: string; html: string }, view?: string) => void;
  value: (found: Found) => void;
};
type Field = { here: boolean; ready: boolean };
const NO_FIELD: Field = { here: false, ready: false };

type Done = Pick<Extract<FromPage, { type: "done" }>, "ok" | "text">;

/**
 * The line to `tools.js` on the page in front, for as long as the panel is open. The page only says what the person
 * did there. `field` is the one they are writing in. A page of the app's own is only pointed at and looked at: what is
 * sent from its fields counts as the person's own words (ADR 0250), so an agent's never go in one.
 */
export function usePageTools(page: OpenPage | undefined, agent: BrowserAgent | undefined, heard: Heard) {
  const port = useRef<chrome.runtime.Port>(undefined);
  const waiting = useRef(new Map<number, (done: Done) => void>());
  /** Asked before the line was there. */
  const early = useRef<ToPage[]>([]);
  const count = useRef(0);
  const [field, setField] = useState(NO_FIELD);
  const [picking, setPicking] = useState<"thing" | "value" | false>(false);
  const [bar] = usePref("bar");
  // One tab on one site: an app that moves between its own pages keeps the line. A new document drops it.
  const { tabId, origin, app } = page ?? {};
  const listener = useRef(heard);
  listener.current = heard;
  const look = useMemo<ToPage | undefined>(
    () =>
      agent && {
        type: "look",
        ...pageFace(agent),
        bar: bar !== false && !app,
        acts: [
          ["reply", t("reply")],
          ["ask", t("askThis")],
          ["task", t("toTask")],
        ],
      },
    [agent, bar, app],
  );
  const current = useRef(look);
  current.current = look;
  useEffect(() => {
    if (look) port.current?.postMessage(look);
  }, [look]);
  useEffect(() => {
    if (tabId === undefined || !origin) return;
    let over = false;
    let opening = false;
    const settle = () => {
      port.current = undefined;
      for (const done of waiting.current.values()) done({ ok: false });
      waiting.current.clear();
      early.current = [];
      setField(NO_FIELD);
      setPicking(false);
    };
    const open = async () => {
      if (opening || port.current) return;
      opening = true;
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["tools.js"] });
      } catch {
        // A page the browser keeps extensions out of has none of this.
        return;
      } finally {
        opening = false;
      }
      if (over) return;
      const line = chrome.tabs.connect(tabId, { name: "tools", frameId: 0 });
      line.onMessage.addListener((message: FromPage) => {
        if (message.type === "act") listener.current.act(message.act, message.selection);
        else if (message.type === "field") setField({ here: message.here, ready: message.ready });
        else if (message.type === "done") {
          waiting.current.get(message.id)?.(message);
          waiting.current.delete(message.id);
        } else {
          setPicking(false);
          if (message.type === "picked") listener.current.picked(message.element, message.view);
          else if (message.type === "value") listener.current.value(message);
        }
      });
      line.onDisconnect.addListener(() => {
        if (port.current !== line) return;
        settle();
        if (!over) setTimeout(() => !over && void open(), 150);
      });
      port.current = line;
      if (current.current) line.postMessage(current.current);
      for (const message of early.current.splice(0)) line.postMessage(message);
    };
    void open();
    // One that was still loading drops the script with the document it had.
    const loaded = (id: number, { status }: { status?: string }) => {
      if (id === tabId && status === "complete") void open();
    };
    chrome.tabs.onUpdated.addListener(loaded);
    return () => {
      over = true;
      chrome.tabs.onUpdated.removeListener(loaded);
      const line = port.current;
      settle();
      line?.disconnect();
    };
  }, [tabId, origin]);
  const ask = (message: (id: number) => ToPage) =>
    new Promise<Done>((resolve) => {
      const id = ++count.current;
      waiting.current.set(id, resolve);
      if (port.current) port.current.postMessage(message(id));
      else early.current.push(message(id));
    });
  /** What changes a field goes to the page that is there now, or nowhere. */
  const write = async (message: (id: number) => ToPage) => !!port.current && !app && (await ask(message)).ok;
  return {
    field: app ? NO_FIELD : field,
    picking,
    pick: (what: "thing" | "value") => {
      if (!port.current) return;
      setPicking(what);
      const value = what === "value" ? { price: t("thisPrice"), other: t("thisValue") } : undefined;
      port.current.postMessage({ type: "pick", on: true, value } satisfies ToPage);
    },
    unmark: () => port.current?.postMessage({ type: "unmark" } satisfies ToPage),
    put: (text: string, auto: boolean) => write((id) => ({ type: "put", id, text, auto })),
    undo: () => write((id) => ({ type: "undo", id })),
    /** What the person has in sight on the page, in words. Nothing where the page doesn't say. */
    sight: async () => (await ask((id) => ({ type: "sight", id }))).text ?? "",
  };
}
export type PageTools = ReturnType<typeof usePageTools>;
