import { SERVICE_PROTOCOL, type ServerProof, withoutTrailingSlashes } from "@agenteschat/adapters";
import type { Logger } from "../logger";
import { VOICE_PREFIX } from "./app";

/**
 * The server's end of a call's link (ADR 0298). agentes.chat's voice service can't reach a server at home, so the
 * server opens a WebSocket for each of its calls and answers over it what the voice bridge answers over HTTP. Frames
 * are text, one JSON object each; a frame or a field this server doesn't know is left alone.
 */

const PING_MS = 5_000;
/** Nothing heard for this long, or no answer to the opening: the link is dead, though no close came. */
const SILENT_MS = 12_000;
/** Between one try and the next. A link that lived longer is opened again at once. */
const RETRY_MS = 2_000;
/** Without a link and without a word from the call this long: the service has dropped what waited there. */
const GIVE_UP_MS = 15 * 60_000;
const OVER = 1000;
const BROKE_THE_RULES = 4400;
/** Closed with these, another try is no use, and the log says why. Any other close is one to come back from. */
const FINAL: Record<number, string> = {
  [OVER]: "nothing of the call is there any more",
  [BROKE_THE_RULES]: "a frame of this server broke the link's rules",
  4401: "the proof isn't taken for this call",
  4426: "this server's protocol isn't one the service serves",
};
/** Of an answer in one frame: at its worst, quoted, it stays well under the 1 MiB some WebSocket servers take. */
const PIECE_BYTES = 64 * 1024;
/** Of the requests a link holds, together: the largest there is, a turn's pictures, stays under a quarter of this. */
const HELD_CHARS = 32 * 1024 * 1024;
/** Requests a link holds at once: a call asks a few. */
const ASKS_MAX = 32;

type Frame = { t?: unknown; id?: unknown; method?: unknown; path?: unknown; text?: unknown; last?: unknown } | null;
type Ask = { method: string; path: string; text: string; whole?: boolean; tooLarge?: boolean; stop: AbortController };

const refusal = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

/**
 * The bridge's request, when it is about `callId` and no other call: its address and body, and every event in it.
 * A recording's address names no call, and a call over a link is never recorded.
 */
function requestFor(callId: string, { method, path, text, stop }: Ask, token: string): Request | null {
  // Parsed first: `/calls/<this one>/../<another>` is about the other.
  const url = new URL(`http://bridge${VOICE_PREFIX}${path}`);
  // The bridge decodes a path before it routes it, so `/call%73/<another>` would reach the other: none of its own has one.
  if (url.pathname.includes("%")) return null;
  const [part, id] = url.pathname.slice(VOICE_PREFIX.length + 1).split("/");
  const named: unknown[] = part === "calls" ? [id] : [];
  if (text) {
    const body = JSON.parse(text) as { callId?: unknown; events?: unknown } | null;
    const parts = [body, ...(Array.isArray(body?.events) ? body.events : [])];
    for (const p of parts) if (p && typeof p === "object" && "callId" in p) named.push(p.callId);
  }
  if (part === "recordings" || named.length === 0 || named.some((n) => n !== callId)) return null;
  return new Request(url.href, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: method === "GET" ? undefined : text,
    signal: stop.signal,
  });
}

export type ServerLinks = ReturnType<typeof createServerLinks>;

export function createServerLinks(options: {
  /** The voice service's address. */
  url: string;
  proof: () => Promise<ServerProof | null>;
  /** The voice bridge of this process, and the token that opens it. */
  bridge: { fetch: (request: Request) => Response | Promise<Response> };
  token: string;
  log: Pick<Logger, "info" | "warn">;
}) {
  const { proof, bridge, token, log } = options;
  const base = withoutTrailingSlashes(options.url).replace(/^http/, "ws");
  const links = new Map<string, { told: () => void; close: () => void }>();
  let stopped = false;

  /** Answers one request, piece by piece as the bridge writes it; nothing more once whoever asked is gone. */
  const answer = async (callId: string, ask: Ask, send: (frame: object) => void) => {
    const gone = ask.stop.signal;
    const say = (frame: object) => {
      if (!gone.aborted) send(frame);
    };
    let begun = false;
    const give = async (res: Response) => {
      if (gone.aborted) return void res.body?.cancel().catch(() => {});
      say({ t: "res", status: res.status, type: res.headers.get("content-type") ?? "application/json" });
      begun = true;
      const reader = res.body?.getReader();
      gone.addEventListener("abort", () => void reader?.cancel().catch(() => {}), { once: true });
      const decoder = new TextDecoder(); // keeps a character cut between two pieces for the next
      for (let read = await reader?.read(); read && !read.done; read = await reader?.read())
        for (let from = 0; from < read.value.length; from += PIECE_BYTES) {
          const text = decoder.decode(read.value.subarray(from, from + PIECE_BYTES), { stream: true });
          if (text) say({ t: "body", text, last: false });
        }
      say({ t: "body", text: decoder.decode(), last: true });
    };
    try {
      if (ask.tooLarge) return await give(refusal(413, "too_large", "Request too large"));
      let request: Request | null = null;
      try {
        request = requestFor(callId, ask, token);
      } catch {
        // No JSON, no address or no method: as good as naming no call.
      }
      await give(request ? await bridge.fetch(request) : refusal(400, "call.not_this", "Not about this link's call"));
    } catch (error) {
      if (gone.aborted) return;
      log.warn("a call's request over its link failed", { callId, error: String(error) });
      if (!begun) await give(refusal(500, "internal_error", "Something went wrong on our side"));
      // The answer has begun: without this line its half would pass for a whole one.
      else say({ t: "body", text: '\n{"error":"internal_error"}\n', last: true });
    }
  };

  const link = (callId: string) => {
    let told = Date.now();
    let tried = 0;
    let warned = false;
    let over = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let hangUp = () => {};
    const end = () => {
      over = true;
      clearTimeout(retry);
      links.delete(callId);
      hangUp();
    };
    const again = (why: Record<string, unknown>) => {
      if (over) return;
      if (Date.now() - told > GIVE_UP_MS) return end();
      if (!warned) log.warn("a call's link to the voice service is away: trying again", { callId, ...why });
      warned = true;
      retry = setTimeout(() => void open(), Math.max(0, tried + RETRY_MS - Date.now()));
    };

    const open = async () => {
      tried = Date.now();
      const shown = await proof().catch((error: unknown) => ({ error: String(error) }));
      if (over) return;
      if (shown && "error" in shown) return again(shown);
      if (!shown?.granted) return end();
      const headers = {
        authorization: `Bearer ${shown.id}.${shown.secret}`,
        "x-agentes-protocol": String(SERVICE_PROTOCOL),
      };
      const socket = new WebSocket(`${base}/v1/calls/${callId}/link`, { headers } as unknown as string[]);
      const asks = new Map<number, Ask>();
      const send = (frame: object) => void socket.send(JSON.stringify(frame));
      const drop = () => {
        clearTimeout(silence);
        clearInterval(pings);
        hangUp = () => {};
        for (const ask of asks.values()) ask.stop.abort();
        asks.clear();
      };
      let lost = false;
      const lose = (why: { code?: number; reason?: string }) => {
        if (lost) return;
        lost = true;
        drop();
        const { code = 0 } = why;
        const final = FINAL[code];
        if (!final) return again(why);
        const level = code === OVER ? "info" : "warn";
        log[level]("the voice service closed a call's link for good", { callId, code, reason: final });
        end();
        // The call takes no other link, though its people go on and each of their steps asks for one: this one stays
        // in its place, closed.
        if (code === BROKE_THE_RULES) links.set(callId, { told: () => {}, close: () => {} });
      };
      // A close waits for the other side, which is the one that is gone.
      const silence = setTimeout(() => {
        lose({ reason: "silent" });
        socket.terminate();
      }, SILENT_MS);
      const pings = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) send({ t: "ping" });
      }, PING_MS);
      hangUp = () => {
        lost = true;
        drop();
        socket.close();
      };
      socket.addEventListener("close", ({ code, reason }) => lose({ code, reason }));
      socket.addEventListener("error", () => {}); // a close follows
      socket.addEventListener("message", ({ data }) => {
        if (lost) return;
        silence.refresh();
        told = Date.now();
        let frame: Frame;
        try {
          frame = JSON.parse(String(data));
        } catch {
          return;
        }
        const id = frame?.id;
        if (!frame || typeof id !== "number") return;
        if (frame.t === "req") {
          const { method, path } = frame;
          if (typeof method !== "string" || typeof path !== "string" || asks.has(id)) return;
          if (asks.size < ASKS_MAX) return void asks.set(id, { method, path, text: "", stop: new AbortController() });
          send({ id, t: "res", status: 429, type: "application/json" });
          return send({ id, t: "body", text: '{"error":{"code":"too_many"}}', last: true });
        }
        const ask = asks.get(id);
        if (!ask) return;
        if (frame.t === "cancel") {
          asks.delete(id);
          ask.stop.abort();
        } else if (frame.t === "body" && !ask.whole) {
          send({ t: "more", id });
          if (typeof frame.text === "string" && !ask.tooLarge) {
            const held = [...asks.values()].reduce((sum, { text }) => sum + text.length, frame.text.length);
            ask.tooLarge = held > HELD_CHARS;
            ask.text = ask.tooLarge ? "" : ask.text + frame.text;
          }
          if (!frame.last) return;
          ask.whole = true; // a second end would run it twice
          void answer(callId, ask, (piece) => send({ id, ...piece })).finally(() => asks.delete(id));
        }
      });
    };
    void open();
    return {
      told: () => {
        told = Date.now();
      },
      close: end,
    };
  };

  return {
    /** Makes sure this call has its link: nothing when it is there, or on its way. */
    open(callId: string) {
      if (stopped) return;
      const there = links.get(callId);
      if (there) there.told();
      else links.set(callId, link(callId));
    },
    /** The server is going: every link closes, what they still asked stops, and none opens again. */
    stop() {
      stopped = true;
      for (const { close } of [...links.values()]) close();
    },
  };
}
