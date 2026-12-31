import {
  BROWSER_DEVICE_PATH,
  BROWSER_PROTOCOL,
  type BrowserAnswer,
  type BrowserMiss,
  type BrowserOffer,
  browserMore,
  type PageRef,
  type PairedBrowser,
  type PlanFeed,
} from "@agenteschat/adapters/browser-device";
import type { ChatMessage, ChatPage } from "./conversations";
import type { Known } from "./Knows";
import { type Credential, Problem, type Profile } from "./protocol";
import type { News, Watch } from "./watches";

/** The slowest line a file still goes up on, in bytes a millisecond. */
const SLOWEST = 10;

async function request<T>(
  server: string,
  path: string,
  token?: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const sent = body === undefined ? undefined : JSON.stringify(body);
  // The server keeps a poll open until there is something to say. A file has all the time its line may need.
  const timeout = AbortSignal.timeout(path === "poll" ? 26_000 : 15_000 + (sent?.length ?? 0) / SLOWEST);
  const combined = new AbortController();
  const stop = () => combined.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop);
  timeout.addEventListener("abort", stop);
  try {
    const response = await fetch(`${server}${BROWSER_DEVICE_PATH}/${path}`, {
      method: path === "disconnect" ? "DELETE" : sent === undefined ? "GET" : "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: {
        // The language the panel draws in: a card's title comes in it.
        "accept-language": navigator.language,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(sent === undefined ? {} : { "content-type": "application/json" }),
      },
      body: sent,
      signal: combined.signal,
    });
    if (response.status === 401) throw new Problem(token ? "revoked" : "invalid");
    if (response.status === 429) throw new Problem("slow");
    // A server from before the conversation in the panel has no such address.
    if (response.status === 404 && path.startsWith("chat/")) {
      const { error } = await response.json().catch(() => ({}));
      throw new Problem(error?.message === "Agent not found" ? "unavailable" : "older");
    }
    if (response.status === 409) throw new Problem("expired");
    if (response.status === 403) throw new Problem("access");
    // Sent again as it is, the server would refuse it again.
    if ([400, 413, 422].includes(response.status)) throw new Problem("invalid");
    if (!response.ok) throw new Problem("offline");
    return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  } finally {
    signal?.removeEventListener("abort", stop);
    timeout.removeEventListener("abort", stop);
  }
}

export async function exchange(server: string, code: string, name: string) {
  const result = await request<{ token: string; browser: PairedBrowser }>(server, "pair", undefined, { code, name });
  if (!/^acbd_[A-Za-z0-9_-]{43}$/.test(result.token) || !result.browser?.id) throw new Problem("invalid");
  return result;
}

export function deviceApi({ server, token }: Credential, signal?: AbortSignal) {
  const call = <T>(path: string, body?: unknown) => request<T>(server, path, token, body, signal);
  return {
    status: () => call<Profile>("status"),
    /**
     * What waits for this browser. Of the plans it is on: which were called off, and the steps that came for those
     * still being written. An older server gives one `offer`.
     */
    poll: async (jobs: ReadonlyMap<string, { feed?: PlanFeed }>) => {
      const growing = [...jobs].flatMap(([id, { feed }]) => (feed?.open ? [[id, feed.steps.length] as const] : []));
      const { offer, offers, ended, more } = await call<{
        offer: BrowserOffer | null;
        offers?: BrowserOffer[];
        ended?: string[];
        more?: unknown[];
      }>("poll", {
        protocol: BROWSER_PROTOCOL,
        running: [...jobs.keys()],
        ...(growing.length ? { have: Object.fromEntries(growing) } : {}),
      });
      return {
        offers: offers ?? (offer ? [offer] : []),
        ended: ended ?? [],
        more: (more ?? []).map(browserMore).filter((m) => m !== null),
      };
    },
    /** The control the server says a step means, among those the page has. */
    find: async (id: string, miss: BrowserMiss) => {
      const { ref, line } = await call<{ ref?: string; line?: string }>("find", { id, ...miss });
      return ref ? { ref, line: line ?? ref } : undefined;
    },
    /**
     * Whether the agent's colleagues are there, where a step waits for them. `told`: the turns of those that told it
     * something by name. `nth`: the how manieth wait for all of them of its turn it is.
     */
    wait: (id: string, step: number, told: string[]) =>
      call<{ said: string; over: boolean; most: number; nth?: number }>("wait", { id, step, told }),
    begin: (id: string) => call<{ domains: string[] | null }>("begin", { id }),
    answer: (id: string, answer: BrowserAnswer) => call<void>("answer", { id, answer }),
    pause: (paused: boolean) => call<void>("pause", { paused }),
    page: (page: { url: string; title: string }) => call<{ items: Known[] }>("page", page),
    chat: (agent: string) => call<ChatPage>(`chat/${agent}?limit=40`),
    say: (
      agent: string,
      message: {
        body: string;
        clientId: string;
        pages: PageRef[];
        team?: string[];
        attachments?: string[];
        steer?: "now";
        draft?: boolean;
        /** The page, as this agent reads it now. */
        seen?: string;
      },
    ) => call<ChatMessage>(`chat/${agent}`, message),
    file: (agent: string, file: { name: string; contentType: string; data: string }) =>
      call<{ id: string; title: string }>(`chat/${agent}/files`, file),
    watch: (agent: string, { news, ...watch }: Watch & { news: News }) => {
      const { url, title, label, was, when } = watch;
      return call<void>(`chat/${agent}/watch`, { ...news, url, title, label, was, when });
    },
    read: (agent: string) => call<void>(`chat/${agent}/read`, {}),
    typing: (agent: string) => call<void>(`chat/${agent}/typing`, {}),
    stop: (agent: string, runId: string) => call<void>(`chat/${agent}/stop`, { runId }),
    decide: (agent: string, approvalId: string, decision: "approve" | "refuse") =>
      call<void>(`chat/${agent}/decide`, { approvalId, decision }),
    disconnect: () => request<void>(server, "disconnect", token),
  };
}
