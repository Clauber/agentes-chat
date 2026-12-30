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

/**
 * The line to `tools.js` on the page in front, for as long as the panel is open. The page only says what the person
 * did there. `field` is the one they are writing in.
 */
export function usePageTools(page: OpenPage | undefined, agent: BrowserAgent | undefined, heard: Heard) {
  const port = useRef<chrome.runtime.Port>(undefined);
  const waiting = useRef(new Map<number, (ok: boolean) => void>());
  const count = useRef(0);
  const [field, setField] = useState(NO_FIELD);
  const [picking, setPicking] = useState<"thing" | "value" | false>(false);
  const [bar] = usePref("bar");
  const listener = useRef(heard);
  listener.current = heard;
  const look = useMemo<ToPage | undefined>(
    () =>
      agent && {
        type: "look",
        ...pageFace(agent),
        bar: bar !== false,
        acts: [
          ["reply", t("reply")],
          ["ask", t("askThis")],
          ["task", t("toTask")],
        ],
      },
    [agent, bar],
  );
  const current = useRef(look);
  current.current = look;
  useEffect(() => {
    if (look) port.current?.postMessage(look);
  }, [look]);
  // One tab on one site: an app that moves between its own pages keeps the line. A new document drops it.
  const { tabId, origin } = page ?? {};
  useEffect(() => {
    if (tabId === undefined || !origin) return;
    let over = false;
    const settle = () => {
      port.current = undefined;
      for (const done of waiting.current.values()) done(false);
      waiting.current.clear();
      setField(NO_FIELD);
      setPicking(false);
    };
    const open = async () => {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["tools.js"] });
      } catch {
        // A page the browser keeps extensions out of has none of this.
        return;
      }
      if (over) return;
      const line = chrome.tabs.connect(tabId, { name: "tools", frameId: 0 });
      line.onMessage.addListener((message: FromPage) => {
        if (message.type === "act") listener.current.act(message.act, message.selection);
        else if (message.type === "field") setField({ here: message.here, ready: message.ready });
        else if (message.type === "done") {
          waiting.current.get(message.id)?.(message.ok);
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
    };
    void open();
    return () => {
      over = true;
      const line = port.current;
      settle();
      line?.disconnect();
    };
  }, [tabId, origin]);
  const ask = (message: (id: number) => ToPage) =>
    new Promise<boolean>((resolve) => {
      const line = port.current;
      if (!line) return resolve(false);
      const id = ++count.current;
      waiting.current.set(id, resolve);
      line.postMessage(message(id));
    });
  return {
    field,
    picking,
    pick: (what: "thing" | "value") => {
      if (!port.current) return;
      setPicking(what);
      const value = what === "value" ? { price: t("thisPrice"), other: t("thisValue") } : undefined;
      port.current.postMessage({ type: "pick", on: true, value } satisfies ToPage);
    },
    unmark: () => port.current?.postMessage({ type: "unmark" } satisfies ToPage),
    put: (text: string, auto: boolean) => ask((id) => ({ type: "put", id, text, auto })),
    undo: () => ask((id) => ({ type: "undo", id })),
  };
}
export type PageTools = ReturnType<typeof usePageTools>;
