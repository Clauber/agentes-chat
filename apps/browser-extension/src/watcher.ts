import type { Locator } from "./locate";
import { keepWatches, keptWatches, looked, type NewWatch, newWatch, told, WATCHES_MAX, type Watch } from "./watches";

const LOOK_MS = 25_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens the page behind the others, reads the one value, and closes it. Null: the page doesn't show it. Undefined: every
 * window is closed, so there is nowhere to look.
 */
async function readIn(url: string, locator: Locator): Promise<string | null | undefined> {
  const { id } = (await chrome.tabs.create({ url, active: false }).catch(() => undefined)) ?? {};
  if (id === undefined) return;
  try {
    // A page may play something by itself.
    await chrome.tabs.update(id, { muted: true });
    const until = Date.now() + LOOK_MS;
    let last: string | null = null;
    while (Date.now() < until) {
      await pause(700);
      const now = await chrome.tabs
        .sendMessage<unknown, string | null>(id, { type: "value", locator }, { frameId: 0 })
        // Nothing of ours in this document yet: put it there for the next try.
        .catch(() =>
          chrome.scripting
            .executeScript({ target: { tabId: id }, files: ["tools.js"], injectImmediately: true })
            .then(() => null)
            .catch(() => null),
        );
      // Pages draw a value and then correct it: the same twice is what it says.
      if (now && now === last) return now;
      last = now;
    }
    return null;
  } finally {
    // Someone who went to look at it keeps it.
    const now = await chrome.tabs.get(id).catch(() => null);
    if (now && !now.active) await chrome.tabs.remove(id).catch(() => {});
  }
}

export interface WatchDeps {
  /** This browser is connected, not paused, and has this agent. */
  may: (agentId: string) => boolean;
  permits: (url: string) => Promise<boolean>;
  /** Tells the agent. `gone`: the server will never take it. */
  tell: (watch: Watch) => Promise<"told" | "gone" | "later">;
}

/** Looks at what is due, one page at a time. The list has one writer: every change to it waits its turn here. */
export class Watcher {
  private turn: Promise<unknown> = Promise.resolve();
  private looking = false;

  constructor(private readonly deps: WatchDeps) {}

  private change<T>(how: (watches: Watch[]) => { next: Watch[]; result: T }): Promise<T> {
    const run = this.turn.then(async () => {
      const { next, result } = how(await keptWatches());
      await keepWatches(next);
      return result;
    });
    this.turn = run.catch(() => {});
    return run;
  }
  private put = (id: string, now: Watch | null) =>
    this.change((all) => ({ next: all.flatMap((w) => (w.id !== id ? [w] : now ? [now] : [])), result: undefined }));

  add = (asked: NewWatch) =>
    this.change((all) => {
      const fits = all.length < WATCHES_MAX;
      return { next: fits ? [...all, newWatch(asked)] : all, result: fits };
    });
  end = (id: string) => this.put(id, null);
  /** Agents that left this browser take what they watched with them. */
  keepOnly = async (agentIds: string[]) => {
    if ((await keptWatches()).some((w) => !agentIds.includes(w.agentId)))
      await this.change((all) => ({ next: all.filter((w) => agentIds.includes(w.agentId)), result: undefined }));
  };

  async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      for (const { id } of await keptWatches()) {
        // Read again: it may have been stopped while another page was open.
        let watch = (await keptWatches()).find((w) => w.id === id);
        if (!watch || !this.deps.may(watch.agentId)) continue;
        if (!watch.news) {
          if (watch.next > Date.now() || !navigator.onLine) continue;
          const value = (await this.deps.permits(watch.url))
            ? await readIn(watch.url, watch.locator).catch(() => null)
            : null;
          // The connection fell, or the person paused meanwhile: that look says nothing.
          if (value === undefined || (value === null && (!navigator.onLine || !this.deps.may(watch.agentId)))) continue;
          if (!(await keptWatches()).some((w) => w.id === id)) continue;
          watch = looked(watch, value);
          await this.put(id, watch);
        }
        if (!watch.news) continue;
        const answer = await this.deps.tell(watch);
        if (answer !== "later") await this.put(id, answer === "told" ? told(watch) : null);
      }
    } finally {
      this.looking = false;
    }
  }
}
