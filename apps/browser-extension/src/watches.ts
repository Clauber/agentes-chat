import type { Locator } from "./locate";
import type { Found } from "./usePageTools";
import { reached, type When } from "./value";

/**
 * A value on a page this browser looks at by itself (ADR 0341 §6). It lives here and nowhere else: the server learns of
 * it only when it reaches what the person asked, or can no longer be seen.
 */
export interface Watch {
  id: string;
  agentId: string;
  url: string;
  title: string;
  label: string;
  locator: Locator;
  /** What it said when the person asked, or at the last news of one that goes on. */
  was: string;
  when: When;
  /** Minutes between looks. */
  every: number;
  /** The last look that found it. */
  last: { at: number; value: string };
  next: number;
  /** Looks in a row that didn't find it. */
  misses: number;
  /** News the server hasn't taken yet, sent again under the same id. */
  news?: News;
}
export interface News {
  id: string;
  now: string | null;
}
export type NewWatch = Pick<Watch, "agentId" | "url" | "title" | "label" | "locator" | "was" | "when" | "every">;
export type Draft = Found & { key: string };

export const EVERY = [15, 60, 360, 1440] as const;
export const WATCHES_MAX = 20;
/** After these, a page that won't show it (signed out, changed) ends the watch. The looks between come sooner. */
const RETRY = [5, 30];
const MINUTE = 60_000;

export const newWatch = (asked: NewWatch, now = Date.now()): Watch => ({
  ...asked,
  id: crypto.randomUUID(),
  last: { at: now, value: asked.was },
  next: now + asked.every * MINUTE,
  misses: 0,
});

/** After a look: what the watch is now, with `news` once the person has something to hear. */
export function looked(watch: Watch, value: string | null, now = Date.now()): Watch {
  if (value === null) {
    const misses = watch.misses + 1;
    const wait = RETRY[watch.misses];
    if (wait === undefined) return { ...watch, misses, news: { id: crypto.randomUUID(), now: null } };
    return { ...watch, misses, next: now + Math.min(wait, watch.every) * MINUTE };
  }
  const seen = { ...watch, misses: 0, last: { at: now, value }, next: now + watch.every * MINUTE };
  return reached(watch.when, watch.was, value) ? { ...seen, news: { id: crypto.randomUUID(), now: value } } : seen;
}

/** Once the server has the news: a change goes on from the new value, anything else is done. */
export function told({ news, ...watch }: Watch): Watch | null {
  return news?.now != null && watch.when.kind === "change" ? { ...watch, was: news.now } : null;
}

const KEY = "watches";
export async function keptWatches(): Promise<Watch[]> {
  const { [KEY]: kept } = await chrome.storage.local.get<{ [KEY]?: Watch[] }>(KEY);
  return Array.isArray(kept) ? kept : [];
}
export const keepWatches = (watches: Watch[]) => chrome.storage.local.set({ [KEY]: watches });
