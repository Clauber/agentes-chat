import { BROWSER_DEVICE_PATH, type PageRef } from "@agenteschat/adapters/browser-device";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cutName } from "./cut";
import { deviceApi } from "./link";
import { ask, type Credential, type Issue, Problem } from "./protocol";

export type Piece = { part?: string; at?: string };
/** What the panel reads of a message, an approval and a run: the server's own shapes, only the fields drawn here. */
export interface ChatMessage {
  id: string;
  threadId?: string | null;
  author: { type: "person" | "agent" | "app"; id: string | null };
  body: string;
  clientId?: string | null;
  createdAt: string;
  meta: {
    approvalId?: string;
    pages?: PageRef[];
    team?: { id: string }[];
    /** This agent's piece of what went to several, and where on the page it begins. */
    own?: Piece;
    /** They asked for words to put in the field they are writing in. */
    draft?: boolean;
    artifacts?: { id: string; title?: string; deleted?: boolean }[];
    /** An agent's question, the message's own words, and what the app gives to answer it with. */
    question?: { choices: string[] | null; status: "open" | "answered"; answer: string | null };
    /** What they passed on to it from another conversation, beside their own words (ADR 0337). */
    forwarded?: { authorName: string; body: string; deleted?: true };
    notice?: { kind: string; refs?: Record<string, string> };
    /** The server wrote it in the agent's name: a read of the conversation has it in this person's language. */
    bodyCode?: string;
  };
  /** Drawn before the server has it. */
  sending?: "now" | "failed";
  /** Why it didn't go. */
  issue?: Issue;
}
export interface ChatApproval {
  id: string;
  runId: string | null;
  messageId: string | null;
  tool: string;
  words: string;
  status: "pending" | "approved" | "refused" | "expired" | "canceled";
  /** What the agent stopped at on a page. `beside`: the words of the row its control stands in. `body`: an email's text. */
  params: { snapshot?: { id?: string; site?: string; link?: string; value?: string; beside?: string }; body?: string };
  why: string | null;
  canDecide: boolean;
  /** Only the app takes a yes to it. */
  inApp: boolean;
  /** The command it would run, whole. */
  code: string | null;
  /** Every other value it would run with, whole. */
  rows: { label: string; value: string }[];
  email: {
    /** A yes to a `draft` keeps it in the mailbox. Any other leaves. */
    verb?: string;
    from?: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    body: string;
    /** The message it answers, or the one a `forward` takes along. */
    original?: { subject: string; from: string | null } | null;
    files?: { name: string; size: number }[];
  } | null;
}
export interface ChatRun {
  runId: string;
  status: string;
}
export interface ChatPage {
  channelId: string | null;
  messages: ChatMessage[];
  approvals: ChatApproval[];
  runs: ChatRun[];
  /** Why nothing answers what they said last, in their language. An older server doesn't say it. */
  unanswered?: { words: string; failed: boolean } | null;
}
export type ToolStep = { at: number; tool: string; detail?: string; done?: boolean };
export type Chat = ChatPage & {
  /** The work of the turn under way, but the browser's: that comes from the worker, control by control. */
  tools: ToolStep[];
  /** When the turn under way began, by this computer's clock. */
  since?: number;
  /** What shows begins here, by the server's clock. None: it wasn't read yet. */
  from?: number;
  /** The person moved that: to a new subject, or to all there is. */
  moved?: true;
};

/**
 * One request sent to several agents: the same in every conversation. A `clientId` names one message of a person in
 * the whole workspace (a second one reads as a resend), so each agent's copy adds its place to it.
 */
export const requestOf = (message: ChatMessage) => (message.clientId ?? message.id).split(":")[0] as string;
export const isMine = (message: ChatMessage) => message.author.type === "person";
/** What a watched page brought: it heads the agent's answer, as a request does. */
export const newsOf = (message: ChatMessage) =>
  message.meta.notice?.kind === "page_watch" ? message.meta.notice.refs : undefined;
/** What an answer answers: the person, or a page they had watched. */
const begins = (message: ChatMessage) => isMine(message) || !!newsOf(message);

const empty: Chat = { channelId: null, messages: [], approvals: [], runs: [], tools: [] };
/** What was said this long ago is behind the person: the panel opens on the page in front, and the rest is one press away. */
const RECENT_MS = 30 * 60_000;
/** The server hears that they are writing to an agent this often at most. */
const TYPING_EVERY_MS = 60_000;
const WORKING = new Set(["queued", "running"]);
export const workingRun = (chat: ChatPage | undefined) => chat?.runs.find((r) => WORKING.has(r.status));
export const waitsFor = (chat: ChatPage | undefined) =>
  chat?.approvals.find((a) => a.status === "pending" && a.canDecide);

type Span = Pick<Chat, "from" | "moved">;
/** When it was said, by the server's clock. */
export const saidAt = (message: ChatMessage) => Date.parse(message.createdAt);
/** Right after all that a conversation has: this computer's clock may run ahead of the server's, or behind it. */
const after = ({ messages, from = 0 }: ChatPage & Span) => Math.max(from, ...messages.map((m) => saidAt(m) + 1));
const atEnd = (message: Omit<ChatMessage, "createdAt">, chat: ChatPage & Span): ChatMessage => ({
  ...message,
  createdAt: new Date(after(chat)).toISOString(),
});

/** What shows of a conversation: all since where it begins for the person. */
export function shown(chat: (ChatPage & Span) | undefined): ChatMessage[] {
  const all = chat?.messages.filter((m) => !m.threadId) ?? [];
  const first = all.findIndex((m) => saidAt(m) >= (chat?.from ?? 0));
  if (chat?.moved) return first < 0 ? [] : all.slice(first);
  // Work still going shows with the request that began it, however long ago that was.
  const ask = workingRun(chat) || waitsFor(chat) ? all.findLastIndex(begins) : -1;
  const start = first < 0 ? ask : ask < 0 ? first : Math.min(first, ask);
  // An answer never opens the list without what it answers.
  const asked = all.findLastIndex((m, i) => i <= start && begins(m));
  return start < 0 ? [] : all.slice(asked < 0 ? start : asked);
}

/** Where a conversation begins as it is first read: with its last half hour, or with what was said here meanwhile. */
function opening(page: ChatPage, here: ChatMessage[], moved?: true) {
  const names = new Set(here.flatMap((m) => [m.id, m.clientId]));
  const own = page.messages.find((m) => names.has(m.id) || (m.clientId && names.has(m.clientId)));
  const recent = moved ? Number.POSITIVE_INFINITY : Date.now() - RECENT_MS;
  const [first] = shown({ ...page, moved, from: own ? Math.min(recent, saidAt(own)) : recent });
  return first ? saidAt(first) : after(page);
}

type Wire = { type: string; message?: ChatMessage; tool?: string | null; detail?: string; threadId?: string | null };
type Told = { agentId: string; event: Wire };

/** The conversations' events over one connection. Resolves when the server ends it, to be asked for again. */
async function follow({ server, token }: Credential, signal: AbortSignal, told: (name: string, data: Told) => void) {
  const response = await fetch(`${server}${BROWSER_DEVICE_PATH}/events`, {
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok || !response.body) throw new Problem(response.status === 404 ? "unavailable" : "offline");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    text += value;
    const parts = text.split("\n\n");
    text = parts.pop() ?? "";
    for (const part of parts) {
      const name = /^event: (.*)$/m.exec(part)?.[1];
      const data = /^data: (.*)$/m.exec(part)?.[1];
      if (name && data) told(name, JSON.parse(data));
    }
  }
}

/** In the order they were said. What is still on its way comes last: all the rest got there before it. */
export const inOrder = (a: ChatMessage, b: ChatMessage) =>
  Number(a.sending === "now") - Number(b.sending === "now") || a.createdAt.localeCompare(b.createdAt);
const merge = (chat: Chat, message: ChatMessage): Chat => {
  // An answer that got lost on its way back: the server has it all the same.
  if (message.sending && chat.messages.some((m) => !m.sending && m.clientId === message.clientId)) return chat;
  const rest = chat.messages.filter((m) => m.id !== message.id && !(m.sending && m.clientId === message.clientId));
  return { ...chat, messages: [...rest, message].sort(inOrder) };
};

/** The longest name the server gives a file. */
const nameOf = (file: File) => cutName(file.name, 200);
/** One file, as the server takes it. */
async function encoded(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: nameOf(file), contentType: file.type || "application/octet-stream", data: btoa(text) };
}

/**
 * The conversations with these agents, live. The page asks the server itself, with the browser's own credential: a
 * message goes out and comes back without crossing the extension's worker.
 */
export function useChats(credential: Credential | undefined, ids: string[]) {
  const [chats, setChats] = useState<Record<string, Chat>>({});
  /** The server is older than the conversation in the panel (ADR 0341): its app has it. */
  const [older, setOlder] = useState(false);
  const life = useRef(new AbortController());
  const api = useMemo(() => {
    life.current.abort();
    life.current = new AbortController();
    return credential && deviceApi(credential, life.current.signal);
  }, [credential]);
  const change = useCallback(
    (id: string, next: (chat: Chat) => Chat) => setChats((all) => ({ ...all, [id]: next(all[id] ?? empty) })),
    [],
  );
  /** The reads, numbered as they are asked for, and the last one that what shows of each conversation takes in. */
  const asked = useRef(0);
  const taken = useRef(new Map<string, number>());
  /** What the server has by now. A read asked for before it says how things were: the one that follows shows. */
  const made = useCallback(
    (id: string, next: (chat: Chat) => Chat) => {
      taken.current.set(id, asked.current);
      change(id, next);
    },
    [change],
  );
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** The person went on to a new subject: a conversation read from then on opens on nothing that was said before. */
  const anew = useRef<true>(undefined);
  const load = useCallback(
    async (id: string) => {
      if (!api) return;
      const turn = ++asked.current;
      try {
        const page = await api.chat(id);
        if (turn <= (taken.current.get(id) ?? 0)) return;
        taken.current.set(id, turn);
        change(id, (chat) => {
          const busy = page.runs.some((r) => WORKING.has(r.status));
          const known = new Set(page.messages.map((m) => m.clientId));
          const unsent = chat.messages.filter((m) => m.sending && !known.has(m.clientId));
          const unread = chat.from === undefined;
          const moved = unread ? anew.current : chat.moved;
          const read: Chat = {
            ...page,
            tools: busy ? chat.tools : [],
            since: busy || unsent.length ? (chat.since ?? Date.now()) : undefined,
            from: chat.from ?? opening(page, chat.messages, moved),
            moved,
          };
          // What was said here before the first read comes after all it brings.
          return unsent.reduce((all, m) => merge(all, unread ? atEnd(m, all) : m), read);
        });
      } catch (error) {
        if (error instanceof Problem && error.issue === "older") setOlder(true);
      }
    },
    [api, change],
  );
  /** Several things happen at once at a turn's start and end: one read for all of them. */
  const soon = useCallback(
    (id: string) => {
      clearTimeout(pending.current.get(id));
      pending.current.set(
        id,
        setTimeout(() => void load(id), 40),
      );
    },
    [load],
  );
  const key = ids.join();
  useEffect(() => {
    for (const id of key.split(",").filter(Boolean)) void load(id);
  }, [key, load]);
  const watched = useRef(ids);
  watched.current = ids;
  const redial = useRef<() => void>(() => {});
  useEffect(() => {
    if (!credential || older) return;
    const over = new AbortController();
    let line = new AbortController();
    redial.current = () => line.abort();
    void (async () => {
      let wait = 500;
      while (!over.signal.aborted) {
        line = new AbortController();
        const signal = AbortSignal.any([line.signal, over.signal]);
        await follow(credential, signal, (name, { agentId, event }) => {
          wait = 500;
          if (name === "ready") {
            for (const id of watched.current) void load(id);
            return;
          }
          if (event.threadId) return;
          if (name === "message.created" && event.message && !event.message.meta.bodyCode)
            made(agentId, (chat) => merge(chat, event.message as never));
          if (name === "agent.tool")
            change(agentId, (chat) => {
              const tools = chat.tools.map((s) => ({ ...s, done: true }));
              if (event.tool) tools.push({ at: Date.now(), tool: event.tool, detail: event.detail, done: false });
              return { ...chat, tools: tools.slice(-30) };
            });
          else soon(agentId);
        }).catch(() => {});
        if (over.signal.aborted) return;
        if (!line.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          wait = Math.min(wait * 2, 15_000);
        }
      }
    })();
    return () => over.abort();
  }, [credential, older, load, soon, change, made]);

  const line = useRef(api);
  line.current = api;
  /** One message at a time to each agent: the next goes once the one before got there, or didn't. */
  const turns = useRef(new Map<string, Promise<void>>());
  const inTurn = useCallback((id: string, go: () => Promise<void>) => {
    const turn = (turns.current.get(id) ?? Promise.resolve()).then(go, go);
    turns.current.set(id, turn);
    return turn;
  }, []);
  /** The messages that didn't go, by their names: each keeps all it takes to go again. */
  const failed = useRef(new Map<string, () => Promise<void>>());
  const again = useCallback((clientId: string) => {
    const go = failed.current.get(clientId);
    failed.current.delete(clientId);
    void go?.();
  }, []);
  /**
   * One request, to one agent or to several at once, each in their own conversation. It shows at once, with the page
   * it is about; `there` says what each agent has of each page, once they are on it (its tab, or what the app's own
   * shows), and the page as it reads it. `begins`: the server settled what of it is this agent's.
   */
  const send = useCallback(
    (
      to: string[],
      body: string,
      about: PageRef[],
      there: (ids: string[]) => Promise<(id: string) => { has: Pick<PageRef, "tab" | "shows">[]; seen?: string }>,
      begins: (id: string, piece: Piece) => void,
      { files = [], ...extra }: { steer?: "now"; draft?: boolean; files?: File[] } = {},
    ) => {
      const request = crypto.randomUUID();
      const team = to.length > 1 ? to : undefined;
      const names = files.map((file, n) => ({ id: `${request}-${n}`, title: nameOf(file) }));
      const all = there(to);
      const done = Promise.all(
        to.map(async (id, i) => {
          const clientId = team ? `${request}:${i}` : request;
          const attachments: string[] = [];
          const post = async (on: typeof all) => {
            const draft: Omit<ChatMessage, "createdAt"> = {
              id: clientId,
              author: { type: "person", id: null },
              body,
              clientId,
              meta: {
                pages: about,
                ...(team ? { team: team.map((other) => ({ id: other })) } : {}),
                ...(names.length ? { artifacts: names } : {}),
                ...(extra.draft ? { draft: true } : {}),
              },
              sending: "now",
            };
            let first = false;
            change(id, (chat) => {
              first = !chat.channelId;
              return { ...merge(chat, atEnd(draft, chat)), since: Date.now(), tools: [], unanswered: null };
            });
            await inTurn(id, async () => {
              try {
                const api = line.current;
                if (!api) throw new Problem("offline");
                const { has, seen } = (await on)(id);
                const pages = about.map((page, n) => ({ ...page, ...has[n] }));
                // Each conversation has its own copy, as a file attached in the app does. What is up stays up.
                for (const file of files.slice(attachments.length))
                  attachments.push((await api.file(id, await encoded(file))).id);
                const more = attachments.length ? { attachments } : {};
                const sent = await api.say(id, { body, clientId, pages, team, seen, ...more, ...extra });
                if (sent.meta.own) begins(id, sent.meta.own);
                made(id, (chat) => merge(chat, sent));
                // A first message makes the conversation, which the open connection doesn't know.
                if (first) redial.current();
              } catch (error) {
                const issue = error instanceof Problem ? error.issue : "offline";
                failed.current.set(clientId, () => post(there([id])));
                change(id, (chat) => ({
                  ...chat,
                  messages: chat.messages.map((m) =>
                    m.sending && m.clientId === clientId ? { ...atEnd(m, chat), sending: "failed" as const, issue } : m,
                  ),
                }));
              }
              soon(id);
            });
          };
          await post(all);
        }),
      );
      return { id: request, done: done.then(() => {}) };
    },
    [change, inTurn, made, soon],
  );
  const stop = useCallback(
    async (id: string) => {
      const run = workingRun(chats[id]);
      if (!run || !api) return;
      made(id, (chat) => ({ ...chat, runs: chat.runs.filter((r) => r !== run) }));
      void ask({ type: "quiet", agentId: id }).catch(() => {});
      await api.stop(id, run.runId).catch(() => {});
      soon(id);
    },
    [api, chats, made, soon],
  );
  const decide = useCallback(
    async (id: string, approvalId: string, decision: "approve" | "refuse") => {
      if (!api) return;
      try {
        await api.decide(id, approvalId, decision);
      } catch (error) {
        // Decided somewhere else or over by now, its card says that. Else it still waits, and says why it does.
        await load(id);
        throw error;
      }
      const status = decision === "approve" ? "approved" : "refused";
      made(id, (chat) => ({
        ...chat,
        approvals: chat.approvals.map((a) => (a.id === approvalId ? { ...a, status } : a)),
        since: Date.now(),
      }));
      soon(id);
    },
    [api, load, made, soon],
  );
  /** A new subject: all that was said so far, to any of them, is behind the person. */
  const fresh = useCallback(() => {
    anew.current = true;
    const leave = (chat: Chat): Chat => (chat.from === undefined ? chat : { ...chat, from: after(chat), moved: true });
    setChats((all) => Object.fromEntries(Object.entries(all).map(([id, chat]) => [id, leave(chat)])));
  }, []);
  /** Back to all that the panel has of one conversation. */
  const whole = useCallback((id: string) => change(id, (chat) => ({ ...chat, from: 0, moved: true })), [change]);
  const read = useCallback((id: string) => void api?.read(id).catch(() => {}), [api]);
  const said = useRef(new Map<string, number>());
  /** They are writing to these: their computers get ready to answer. Not a word of it leaves the panel before Send. */
  const typing = useCallback(
    (to: string[]) => {
      for (const id of to) {
        if (Date.now() - (said.current.get(id) ?? 0) < TYPING_EVERY_MS) continue;
        said.current.set(id, Date.now());
        void api?.typing(id).catch(() => {});
      }
    },
    [api],
  );
  return { chats, older, send, again, stop, decide, fresh, whole, read, typing };
}
