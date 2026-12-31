import { readFileSync } from "node:fs";
import path from "node:path";
import type { WireBrainEvent } from "@agenteschat/adapters/machine-protocol";
import {
  CODEX_CHAT_CONFIG,
  CODEX_CHAT_OFF,
  CODEX_STANDARD_CONFIG,
  codexChatBreach,
  codexHomeOf,
  codexProblem,
  codexRulesNear,
} from "./brain-codex";
import { CodexAppClient, CodexAppMapper, type TokenUsageBreakdown, type Turn } from "./brain-codex-app";
import { CODEX_EXEC_NO_ANALYTICS } from "./brain-route";
import { codexLaunch } from "./codex-windows";
import { killTree } from "./exec";
import { envValue } from "./executors";
import type { Spawn } from "./scope-gate";

/**
 * A `codex app-server` that speaks in a call (`brain-voice.ts`): one ephemeral thread, a Codex turn per answer. As it
 * hears strangers, its thread is isolated: no tool of Codex's, no MCP server, no instructions but ours, and the answer
 * to `thread/start` must say so. A Codex that doesn't know that starts for each answer instead (`codex exec`).
 */

/** Everything a locked `codex exec` leaves out by a flag the app-server hasn't (`--ignore-user-config`), by name. */
const VOICE_CONFIG = [
  ...CODEX_CHAT_CONFIG,
  ...CODEX_STANDARD_CONFIG,
  CODEX_EXEC_NO_ANALYTICS,
  'model_provider="openai"',
  // Empty is OpenAI's own, whichever layer of its config outside the home sets one.
  'openai_base_url=""',
  // A program of the person's that Codex runs after each turn, with its words.
  "notify=[]",
  'otel.exporter="none"',
  'otel.trace_exporter="none"',
  'otel.metrics_exporter="none"',
  "otel.log_user_prompt=false",
  'history.persistence="none"',
];

const VOICE_ARGS = [
  "app-server",
  ...VOICE_CONFIG.flatMap((c) => ["-c", c]),
  ...CODEX_CHAT_OFF.flatMap((feature) => ["--disable", feature]),
];

/**
 * Whether nothing of the home's own would reach the call: rules, or an endpoint. Its config is parsed, as TOML has many
 * ways to write a key; one that can't be (Node has no parser) counts as having an endpoint.
 */
function plainHome(home: string, cwd: string) {
  if (codexRulesNear(home, cwd)) return false;
  try {
    const config = Bun.TOML.parse(readFileSync(path.join(home, "config.toml"), "utf8"));
    return !/"\w+_base_url":/.test(JSON.stringify(config));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** An app-server's item as `codex exec` names it, so one rule says what is a tool (`codexChatBreach`). */
function breachOf(method: string, params: Record<string, unknown>, threadId: string): string | null {
  if (method !== "item/started" && method !== "item/completed") return null;
  const item = (params.item ?? {}) as Record<string, unknown>;
  if (params.threadId !== threadId) return "Codex started another agent, so the turn stopped.";
  if (item.type === "userMessage") return null;
  const type = typeof item.type === "string" ? item.type.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : item.type;
  return codexChatBreach({ type: method.replace("/", "."), item: { ...item, type } }, false);
}

export type CodexVoiceInput = { type: "text"; text: string; text_elements: never[] } | { type: "image"; url: string };

export interface CodexVoiceAnswer {
  /** None: it was cut, or the process died. */
  final?: WireBrainEvent;
  wrote: string;
  cut: boolean;
  used?: Extract<WireBrainEvent, { type: "usage" }>;
  /** The process is no use after it. */
  gone: boolean;
}

export class CodexVoice {
  /** What it did that no answer may: it is killed, and nothing after it is passed on. */
  breach: string | null = null;
  private total?: TokenUsageBreakdown;
  private hear: ((method: string, params: Record<string, unknown>) => void) | null = null;
  private broke: (() => void) | null = null;

  private constructor(
    private readonly client: CodexAppClient,
    private readonly threadId: string,
    /** The one that answers, chosen by Codex where the request names none. */
    private readonly model: string | undefined,
    private readonly effort: string | undefined,
  ) {
    client.onRequest((method) => {
      this.stop(`Codex asked for ${method.replace(/[^\w/]+/g, "").slice(0, 64)}, so the turn stopped.`);
      // Null: the client refuses it.
      return null;
    });
    client.onNotification((method, params) => {
      if (this.breach) return;
      const breach = breachOf(method, params, threadId);
      if (breach) return this.stop(breach);
      if (params.threadId === threadId) this.hear?.(method, params);
    });
  }

  /** `never`: this Codex can't speak from an open process here, and still won't in a while. `failed`: this start did. */
  static async start(o: {
    system: string;
    cwd: string;
    env: NodeJS.ProcessEnv;
    home?: string;
    model?: string;
    effort?: string;
    spawn?: Spawn;
    /** How long it may take to be ready. */
    startMs: number;
    /** Its place is gone: it closes at once. */
    signal: AbortSignal;
    onRateLimits?: (rateLimits: unknown) => void;
    log: (line: string) => void;
  }): Promise<CodexVoice | "never" | "failed"> {
    if (!plainHome(codexHomeOf(o.home ? { home: o.home } : undefined), o.cwd)) return "never";
    const launch = codexLaunch(VOICE_ARGS, { pathList: envValue(o.env, "PATH", process.platform) ?? "" });
    if ("error" in launch) return "failed";
    let client: CodexAppClient | undefined;
    const close = () => client?.close(0);
    o.signal.addEventListener("abort", close, { once: true });
    try {
      client = new CodexAppClient(launch.file, launch.args, {
        cwd: o.cwd,
        env: launch.env ? { ...o.env, ...launch.env } : o.env,
        ...(o.spawn ? { spawn: o.spawn } : {}),
        ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      client.onNotification((method, params) => {
        if (method === "account/rateLimits/updated") o.onRateLimits?.(params.rateLimits);
      });
      const by = Date.now() + o.startMs;
      const ask = <T>(method: string, params: unknown) =>
        (client as CodexAppClient).request<T>(method, params, Math.max(1, by - Date.now()));
      await ask("initialize", {
        clientInfo: { name: "agentes_runner", title: "agentes.chat runner", version: "1" },
        // What isolates the thread is still experimental in codex-cli 0.180.0.
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
      client.notify("initialized");
      const opened = await ask<{ thread?: { id?: string }; model?: string; isolatedDynamicTools?: boolean }>(
        "thread/start",
        {
          cwd: o.cwd,
          ephemeral: true,
          isolatedDynamicTools: true,
          environments: [],
          sandbox: "read-only",
          approvalPolicy: "never",
          // Codex isolates a thread only with both said.
          baseInstructions: "",
          developerInstructions: o.system,
          ...(o.model ? { model: o.model } : {}),
        },
      );
      if (!opened.thread?.id || opened.isolatedDynamicTools !== true) {
        o.log("codex app-server can't speak: its thread isn't isolated");
        close();
        return "never";
      }
      return new CodexVoice(client, opened.thread.id, opened.model ?? o.model, o.effort);
    } catch (err) {
      o.log(`codex app-server can't speak: ${err instanceof Error ? err.message : String(err)}`);
      close();
      return "failed";
    } finally {
      o.signal.removeEventListener("abort", close);
    }
  }

  get exited() {
    return this.client.exited;
  }

  onExit(handler: () => void) {
    return this.client.onExit(handler);
  }

  close() {
    this.client.close(0);
  }

  private stop(why: string) {
    this.breach ??= why;
    this.broke?.();
    // A refusal on its way goes out first.
    setImmediate(() => killTree(this.client.child, "SIGKILL"));
  }

  /** One answer. An abort interrupts it and keeps the process; one that doesn't stop within `interruptMs` is killed. */
  answer(
    input: CodexVoiceInput[],
    o: { say: (text: string) => void; signal?: AbortSignal; deltaMs: number; interruptMs: number },
  ): Promise<CodexVoiceAnswer> {
    const { client, threadId } = this;
    const mapper = new CodexAppMapper({
      cwd: "",
      ...(this.model ? { model: this.model } : {}),
      ...(this.total ? { base: this.total } : {}),
    });
    return new Promise((resolve) => {
      let turnId = "";
      let wrote = "";
      let buf = "";
      let cut = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let late: ReturnType<typeof setTimeout> | undefined;
      /** Messages about the work on the way to the answer: `codex exec` never passes them on. */
      const asides = new Set<unknown>();
      const flush = () => {
        clearTimeout(timer);
        timer = undefined;
        if (buf) o.say(buf);
        buf = "";
      };
      const finish = (final?: WireBrainEvent, gone = false) => {
        if (settled) return;
        settled = true;
        if (this.breach) buf = "";
        flush();
        clearTimeout(late);
        this.hear = null;
        this.broke = null;
        offExit();
        o.signal?.removeEventListener("abort", onAbort);
        this.total = mapper.total ?? this.total;
        const used = mapper.used();
        resolve({ ...(final ? { final } : {}), wrote, cut, gone, ...(used.input > 0 ? { used } : {}) });
      };
      const interrupt = () =>
        void client.request("turn/interrupt", { threadId, turnId }, o.interruptMs).catch(() => undefined);
      const began = (id: unknown) => {
        if (turnId || typeof id !== "string") return;
        turnId = id;
        if (cut) interrupt();
      };
      const add = (said: string) => {
        // Set apart from an aside nobody heard.
        const text = wrote ? said : said.trimStart();
        wrote += text;
        if (cut || !text) return;
        buf += text;
        timer ??= setTimeout(flush, o.deltaMs);
      };
      const onAbort = () => {
        cut = true;
        buf = "";
        if (turnId) interrupt();
        late = setTimeout(() => {
          killTree(client.child, "SIGKILL");
          finish(undefined, true);
        }, o.interruptMs);
      };
      const failed = (message: string, turnFailed: boolean) =>
        finish(codexProblem(message, turnFailed).at(-1) as WireBrainEvent);
      const offExit = client.onExit(() => finish(undefined, true));
      this.broke = () => finish(undefined, true);
      this.hear = (method, params) => {
        const item = (params.item ?? {}) as Record<string, unknown>;
        if (method === "turn/started") began((params.turn as Turn | undefined)?.id);
        else if (method === "item/started" && item.phase === "commentary") asides.add(item.id);
        else if (method === "item/agentMessage/delta" && !asides.has(params.itemId)) add(mapper.delta(params));
        else if (method === "item/completed") {
          const { text } = mapper.completed(item);
          if (text && !asides.has(item.id)) add(text);
        } else if (method === "thread/tokenUsage/updated") mapper.usage(params.tokenUsage);
        else if (method === "turn/completed") {
          const turn = params.turn as Turn;
          if (turn.id === turnId) finish(cut ? undefined : (mapper.end(turn, threadId, []).at(-1) as WireBrainEvent));
        }
      };
      o.signal?.addEventListener("abort", onAbort, { once: true });
      client
        .request<{ turn?: { id?: string } }>("turn/start", {
          threadId,
          input,
          serviceTier: null,
          ...(this.effort ? { effort: this.effort } : {}),
        })
        .then(
          (r) => began(r?.turn?.id),
          (err: unknown) => {
            if (!client.exited) failed(err instanceof Error ? err.message : String(err), false);
          },
        );
    });
  }
}
