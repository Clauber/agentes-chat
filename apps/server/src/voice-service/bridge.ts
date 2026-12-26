import type { z } from "zod";
import type { Logger } from "../logger";
import {
  VoiceContext,
  VoiceControl,
  VoiceEventSchema,
  VoiceHandoff,
  VoiceReply,
  VoiceRoom,
  VoiceWarm,
  VoiceWho,
  VoiceWhoAnswer,
} from "../voice-bridge/schemas";

export type Context = z.infer<typeof VoiceContext>;
export type VoiceEvent = z.infer<typeof VoiceEventSchema>;
export type RoomEvent = z.infer<typeof VoiceRoom>["events"][number];
export class BridgeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly say?: string,
    /** What it says is for the speaker alone. */
    readonly forYou = false,
  ) {
    super(`voice bridge ${status}`);
  }
}
/** An answer that began and broke off. Its message is for the log: no words of the call are in it. */
export class ReplyBroke extends Error {}
export class Bridge {
  private readonly queue: VoiceEvent[] = [];
  private sending?: Promise<void>;
  private readonly stop = new AbortController();
  constructor(
    private readonly options: {
      url: string;
      token: string;
      orgId: string;
      log: Logger;
      fetch?: typeof fetch;
      sleep?: (ms: number) => Promise<void>;
    },
  ) {}
  /** `limitMs`: the whole answer's, its body included. */
  async request(path: string, body?: unknown, signal?: AbortSignal, limitMs = 30_000): Promise<Response> {
    const res = await (this.options.fetch ?? fetch)(`${this.options.url.replace(/\/+$/, "")}/api/voice/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${this.options.token}`,
        "x-agentes-org": this.options.orgId,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(limitMs), ...(signal ? [signal] : [])]),
    });
    if (!res.ok) {
      const error = (await res.json().catch(() => null)) as {
        error?: { code?: string; params?: { say?: string; forYou?: boolean } };
        code?: string;
        params?: { say?: string; forYou?: boolean };
      } | null;
      const params = error?.error?.params ?? error?.params;
      throw new BridgeError(
        res.status,
        error?.error?.code ?? error?.code ?? "bridge_failed",
        params?.say,
        params?.forYou,
      );
    }
    return res;
  }
  async context(callId: string, agentId: string): Promise<Context> {
    return VoiceContext.parse(await (await this.request(`/calls/${callId}/context?agentId=${agentId}`)).json());
  }
  async warm(body: z.infer<typeof VoiceWarm>) {
    await this.request("/warm", VoiceWarm.parse(body));
  }
  async who(body: z.infer<typeof VoiceWho>) {
    return VoiceWhoAnswer.parse(await (await this.request("/who", VoiceWho.parse(body))).json());
  }
  async handoff(body: z.infer<typeof VoiceHandoff>) {
    await this.request("/handoff", VoiceHandoff.parse(body));
  }
  async control(body: z.infer<typeof VoiceControl>) {
    await this.request("/control", VoiceControl.parse(body));
  }
  async chat(body: { callId: string; agentId: string; text: string; speaker?: string }) {
    await this.request("/chat", body);
  }
  async room(callId: string, events: RoomEvent[]) {
    await this.request("/room", VoiceRoom.parse({ callId, events }));
  }
  async *reply(body: z.infer<typeof VoiceReply>, signal: AbortSignal): AsyncGenerator<string> {
    // Core holds its own deadlines, to the first word and between words: this only ends one it forgot.
    const response = await this.request("/reply", VoiceReply.parse(body), signal, 180_000);
    if (!response.body) throw new ReplyBroke("no body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        if (buffer.length > 64_000) throw new ReplyBroke("line too long");
        let end = buffer.indexOf("\n");
        while (end >= 0 || (done && buffer.length)) {
          const line = end >= 0 ? buffer.slice(0, end) : buffer;
          buffer = end >= 0 ? buffer.slice(end + 1) : "";
          if (line.trim()) {
            const item = JSON.parse(line) as { delta?: string; done?: boolean; error?: string };
            if (item.error) throw new ReplyBroke("failed in core");
            if (item.done) return;
            if (typeof item.delta === "string") yield item.delta;
          }
          end = buffer.indexOf("\n");
        }
        if (done) throw new ReplyBroke("cut short");
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  event(event: VoiceEvent) {
    this.queue.push(VoiceEventSchema.parse(event));
    this.sending = (this.sending ?? Promise.resolve()).catch(() => {}).then(() => this.drain());
    // A shutdown with pending events is reported by close(), never as an unhandled rejection.
    void this.sending.catch(() => {});
  }
  private async drain() {
    let attempt = 0;
    while (this.queue.length) {
      const events = this.queue.slice(0, 200);
      try {
        await this.request("/events", { events });
        this.queue.splice(0, events.length);
        attempt = 0;
      } catch {
        if (this.stop.signal.aborted) throw new Error("voice events pending at shutdown");
        this.options.log.warn("voice events retry", {
          orgId: this.options.orgId,
          count: events.length,
          attempt: ++attempt,
        });
        const ms = Math.min(5000, 100 * 2 ** Math.min(attempt, 6));
        if (this.options.sleep) await this.options.sleep(ms);
        else
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              this.stop.signal.removeEventListener("abort", done);
              resolve();
            };
            const timer = setTimeout(done, ms);
            this.stop.signal.addEventListener("abort", done, { once: true });
          });
      }
    }
  }
  async flush() {
    await this.sending;
  }
  async close() {
    const timer = setTimeout(() => this.stop.abort(), 5000);
    try {
      await this.flush();
    } finally {
      clearTimeout(timer);
      this.stop.abort();
    }
  }
}
