import { Icon, type IconName } from "@agenteschat/ui";
import { useEffect, useRef, useState } from "react";
import { deviceApi } from "./link";
import { usePref } from "./prefs";
import type { Credential } from "./protocol";
import type { OpenPage } from "./usePage";
import { byline, t } from "./words";

/** One thing the workspace already has about the page in front, as the server says it (`teamKnows` in the engine). */
export interface Known {
  kind: "message" | "issue" | "file" | "wiki";
  id: string;
  title: string;
  by: string | null;
  mine: boolean;
  channel: string | null;
  at: string;
  due: string | null;
  path: string;
  /** What follows `?` in each link to the page it holds. None: the page's name found it. An older server doesn't say. */
  links?: string[];
}
const ICONS: Record<Known["kind"], IconName> = { message: "message", issue: "issue", file: "document", wiki: "book" };
/** Going over tabs quickly asks for none of the ones passed by. */
const SETTLE_MS = 250;
/** A page may go through a few names before its own. */
const NAMED_MS = 1_000;
const SHOWN = 3;

/** What says where a visit came from, or at which part of the page it opens, and never which page that is. */
const VIEW = /^(utm_\w+|[fg]clid|ref|si|pp|usp|hl|lang|t|tab|view|pvs)$/;
/** `/deals/7`, `/d/1AbC9xYz/edit`: one thing by itself, whatever follows `?`. */
const isOne = ({ pathname }: URL) =>
  pathname.split("/").some((part) => /^([a-z]+-)?\d+$/i.test(part) || (part.length > 7 && /\d/.test(part)));
/** Both say which page at this address they mean (`watch?v=…`), and not the same one. */
function isOther({ searchParams }: URL, query: string) {
  const its = new URLSearchParams(query);
  return [...searchParams].some(
    ([name, value]) => !VIEW.test(name) && its.has(name) && !its.getAll(name).includes(value),
  );
}

/** What the lookup is told: a search, a code, a way in, all that follows `?` and `#` stays on this computer. */
function told({ url, title }: OpenPage) {
  const bare = (address: string) => address.replace(/[?#].*$/, "");
  // "(3) Inbox" and "(4) Inbox" are one page.
  const name = title.replace(/^\(\d+\+?\)\s*/, "");
  // Of a page without a name the browser says the address.
  const unnamed = name.replace(/^https?:\/\//, "").startsWith(new URL(url).host);
  return { url: bare(url), title: unnamed ? bare(name) : name };
}

/** "The team already knows" (ADR 0341 §3): asked while the panel is open on a page. */
export function useKnows(credential: Credential | undefined, page: OpenPage | undefined) {
  const [on] = usePref("knows");
  const [seen, setSeen] = useState<Record<string, Known[]>>({});
  /** The names each page was asked about by. */
  const asked = useRef(new Map<string, string[]>());
  const key = on && page ? page.key : undefined;
  const { url = "", title = "" } = page ? told(page) : {};
  useEffect(() => {
    if (!key || !credential) return;
    const names = asked.current.get(key) ?? [];
    // Once, and once more for a page that names itself late: a title may go on changing for as long as it is open.
    if (names.length > 1 || names.includes(title)) return;
    const ask = () => {
      asked.current.set(key, [...names, title]);
      void deviceApi(credential)
        .page({ url, title })
        // By its last name, whichever answer comes first.
        .then(({ items }) =>
          setSeen((all) => (all[key] && asked.current.get(key)?.at(-1) !== title ? all : { ...all, [key]: items })),
        )
        // An older server, or no connection: the panel is the same without the list.
        .catch(() => {});
    };
    const timer = setTimeout(ask, names.length ? NAMED_MS : SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key, url, title, credential]);
  if (!key || !page) return undefined;
  const here = new URL(page.url);
  return seen[key]
    ?.filter(({ links = [] }) => !links.length || isOne(here) || links.some((query) => !isOther(here, query)))
    .slice(0, SHOWN);
}

export function Knows({ items, server }: { items: Known[]; server: string }) {
  return (
    <div className="group">
      <h2>{t("teamKnows")}</h2>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => void chrome.tabs.create({ url: new URL(item.path, server).href })}>
              <span className="plate">
                <Icon name={item.kind === "message" && item.channel ? "channel" : ICONS[item.kind]} />
              </span>
              <span>
                <b>
                  <bdi>{item.title}</bdi>
                </b>
                <small>{byline(item)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
