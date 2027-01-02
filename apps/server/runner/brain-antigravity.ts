import { type ChildProcess, spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { CommandProfile } from "@agenteschat/adapters/command-policy";
import type { AgentScope, BrainEffort } from "@agenteschat/adapters/machine-protocol";
import { freshPromptOf, isAccountId } from "@agenteschat/adapters/machine-protocol";
import { antigravityTakesEffort } from "@agenteschat/providers/plans";
import {
  ACCOUNT_MISSING_MESSAGE,
  ACCOUNT_SIGNED_OUT,
  type AccountFolders,
  type AccountGrant,
  accountEnv,
  accountSignIn,
  withoutContainers,
  withoutSignIns,
} from "./accounts";
import { agyShellEnv, agyWorkNote, agyWorkSettings, dropAgyFolders, openAgyFolder } from "./agy-folder";
import { AGY_CHAT_AGENT, prepareAgyHome } from "./agy-home";
import { AgySandbox, type AgySandboxState, agySandboxFile } from "./agy-sandbox";
import { LIMIT_TEXT } from "./brain";
import {
  type CodexBrainEvent,
  CodexThreads,
  chatFolder,
  codexProfileOf,
  codexThreadKey,
  forgetAnswer,
  type SpokenAnswer,
} from "./brain-codex";
import { cursorPrompt } from "./brain-cursor";
import { ConsoleDecoder } from "./console-text";
import { RunnerError } from "./errors";
import { killTree } from "./exec";
import { AGY_BIN, cliSpawn } from "./executors";
import { CODEX_MCP_ENV, CODEX_MCP_SERVER, redactDeep, toolLabel } from "./mcp";
import { resolveForAgent } from "./paths";
import { resetFromWords } from "./plan-usage";
import type { Spawn } from "./scope-gate";
import { agentSecrets } from "./secrets";
import { turnZoneEnv } from "./turn-zone";

/**
 * The Antigravity branch of `brain.turn` (protocol 44, ADR 0143): one agent turn as one run of Google's Antigravity
 * CLI (`agy -p --output-format stream-json`), its NDJSON read here: `init` (the conversation and every tool), then
 * `step_update`s (the reply's text deltas, each tool step with its call and output, per-step usage), then `result`.
 * Flags and shapes as antigravity.google/docs/cli/headless and cli/reference list them, read 2026-11-04.
 *
 * - Always an account, on Linux: its folder is the CLI's whole `HOME` (`agy-home.ts`), prepared before every turn
 *   (settings, our MCP server alone, Lodi's agent; anything an earlier turn planted removed). The run and its token
 *   reach our server through the env it inherits, so the account's turns of several agents share one config. One
 *   root keeps for all agents (protocol 58) is the agent's own folder for it instead, with a copy of root's sign-in
 *   for as long as the agent's turns on it run (a worker killed mid-turn leaves it until the agent's next one starts).
 * - The chat: `init` names the conversation; our session → that conversation lives in
 *   `<runner home>/brain/antigravity-chats.json` (per account), resumed with `--conversation`. A new chat leads its
 *   prompt with the engine's context (`cursorPrompt`); a resume that comes back as another conversation (the CLI
 *   only warns on one it doesn't know) is stopped at `init` and started again with the context.
 * - ADR 0053 §3: every turn runs with `--sandbox` (terminal commands in the CLI's sandbox: the turn's folder and temp,
 *   no network) and the account's `proceed-in-sandbox`; `work` adds `--mode accept-edits` (edits in the workspace
 *   without asking), `plan` doesn't (an edit needs an approval nobody gives in headless mode, so it is refused).
 * - Only our own settings are read: a `work` or `plan` turn starts in a folder of ours, never in the project
 *   (`agy-folder.ts`), and works in its own folder by that turn's rules.
 * - `chat` (the team's right hand, ADR 0137 §4): `--agent agenteschat-chat` (no built-in tool, no commands, never a
 *   subagent), in an empty folder with none of the agent's secrets. `antigravityChatBreach` kills the turn on an
 *   `init` listing any tool but our server's, on anything before `init` but the CLI's word that it couldn't start, on a
 *   tool step that isn't ours and on a subagent.
 * - Our server's calls are not repeated as `tool_call`: the engine ran them. The CLI's own tools are, as what the turn
 *   tried. Usage is the plan's (`source: "plan"`): the turn's `agent_response` steps summed (`result.usage` counts
 *   the whole conversation).
 * - A failed turn exits non-zero; a model or agent failure exits 3 with an `AGY_ERROR: {…}` line on stderr (its
 *   canonical status, HTTP or gRPC code, retryability): quota and rate limits are `plan_limit`, a refused sign-in
 *   `not_logged_in`.
 * - No live steering: `-p` takes nothing mid-turn (`brain.steer` answers `unsupported`).
 * - A command the CLI may not run (it would leave the sandbox, or the sandbox doesn't start on this computer:
 *   `agy-sandbox.ts`) ends a headless turn there and then, as a success with nothing said. The turn goes on in the
 *   same conversation, told to use our `run_code` (`REFUSED_COMMAND`), and where the sandbox is known not to start
 *   each turn is told before it tries (`NO_TERMINAL`).
 */

const KILL_GRACE_MS = 5000;

const USE_RUN_CODE = `with \`run_code\` of ${CODEX_MCP_SERVER} (\`find_tools\` brings it when it isn't listed)`;
/** Ahead of a turn's prompt on a computer where the CLI's terminal sandbox doesn't start. */
const NO_TERMINAL = `[Your computer: your own terminal (\`run_command\`) doesn't run here, and trying it ends your turn. Run every command ${USE_RUN_CODE}.]`;
/** What a turn a refused command ended is told, to go on. */
const REFUSED_COMMAND = `[Your computer: your terminal refused that command, and nobody can allow it from here. Go on with what you were doing: run it ${USE_RUN_CODE}, or do without it, and finish the request. Don't mention this unless it keeps you from finishing.]`;
/** How many times one turn goes on after a refused command. */
const REFUSED_MAX = 3;

/** `brain.turn` with `kind: "antigravity"`. */
export interface AntigravityBrainTurnRequest {
  runId: string;
  kind: "antigravity";
  /** The zone of the turn's "Now" (`turnZoneEnv`). */
  timeZone?: string;
  session: { id: string; resume: boolean };
  cwd?: string;
  model?: string;
  system: string;
  prompt: string;
  /** `FRESH_PROMPT_PROTOCOL`: the turn as a new session reads it (`freshPromptOf`). */
  promptFresh?: string;
  mcp: { token: string; url?: string; tools?: string };
  agent?: AgentScope;
  account?: string;
  effort?: BrainEffort;
  permissions?: { mode?: "plan" | "work" | "chat" };
  keepAlive?: boolean;
}

/** Where our session → conversation ids live in the runner home. */
export const antigravityChatsFile = (runnerHome: string) => path.join(runnerHome, "brain", "antigravity-chats.json");

/** The env name our bridge's run id comes through (`agentes-runner mcp` with no `--run` reads it). */
export const AGY_RUN_ENV = "AGENTES_MCP_RUN";

/**
 * A tool of our server, as the CLI may name it: `agenteschat_agentes__post_message`, `…/post_message`,
 * `mcp_agenteschat_agentes_post_message`. Anything else is the CLI's own.
 */
const OURS = new RegExp(`^(?:mcp[_.:/-]{1,2})?${CODEX_MCP_SERVER}(?:__|[_.:/-])[\\w.-]+$`);
export const isOurAgyTool = (name: unknown) => typeof name === "string" && OURS.test(name);

/**
 * A tool step calling our MCP server: directly by name, or via Antigravity CLI 1.5.x's lazy MCP wrapper
 * `call_mcp_tool` targeting our server alone (`parameters.ServerName === CODEX_MCP_SERVER`).
 */
export function isOurAgyToolCall(name: unknown, info?: Record<string, unknown> | null): boolean {
  if (isOurAgyTool(name)) return true;
  if (name !== "call_mcp_tool" || !info || !isRecord(info.parameters)) return false;
  return info.parameters.ServerName === CODEX_MCP_SERVER;
}

/** A `result` that says the CLI refused a command nobody was there to allow. */
const deniedCommand = (result: Record<string, unknown>) =>
  Array.isArray(result.denied_actions) && result.denied_actions.some((a) => isRecord(a) && a.action === "command");

/** A server's name, spelling aside. */
const plainName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Our server as a model misspells it: other case or separators, or half of the name. */
const OURS_MISSPELT = new Set([CODEX_MCP_SERVER, ...CODEX_MCP_SERVER.split("_")].map(plainName));

/**
 * A `call_mcp_tool` the model wrote wrong: no server named, or ours misspelt. The CLI, whose one server is ours,
 * reports the step (`ACTIVE`), refuses the call (`ERROR`: "missing property 'ServerName'", "not enabled for server …")
 * and the model writes it again (seen on 1.5.14 and 1.6.4). In any other state it was answered, by nobody we can name.
 */
function refusedAgyCall(name: unknown, info: Record<string, unknown> | null, state: unknown): boolean {
  if (name !== "call_mcp_tool" || (state !== "ACTIVE" && state !== "ERROR")) return false;
  const server = isRecord(info?.parameters) ? info.parameters.ServerName : undefined;
  return typeof server !== "string" || !server.trim() || OURS_MISSPELT.has(plainName(server));
}

/** The tool a step used, as the error says it: a `call_mcp_tool` with the server and the tool it named. */
function agyToolLabel(name: unknown, info: Record<string, unknown> | null): string {
  const label = toolLabel(name) || "unknown";
  if (name !== "call_mcp_tool") return label;
  const { ServerName, ToolName } = isRecord(info?.parameters) ? info.parameters : {};
  const asked = toolLabel(ServerName, ToolName);
  return asked ? `${label}: ${asked}` : label;
}

/** A turn that never started (an unknown model or conversation, an effort refused): one `result`, with no `init`. */
const agyNeverStarted = (ev: Record<string, unknown>) =>
  ev.event === "result" && isRecord(ev.result) && ev.result.status === "ERROR" && !ev.result.num_turns;

/**
 * `--effort`: low, medium or high (`xhigh` and `max` as high: not every model has the extra level); a model that takes
 * none (`antigravityTakesEffort`) gets none, whatever an older server sent.
 */
const agyEffort = (effort?: BrainEffort, model?: string) =>
  !antigravityTakesEffort(model) ? undefined : effort === "xhigh" || effort === "max" ? "high" : effort;

/** The CLI refusing `--effort` for a model: "Effort isn't adjustable for …" (1.5.x), "--effort is not supported …". */
export const AGY_EFFORT_REFUSED = /effort(?: isn't adjustable| is not supported)/i;

/** The `agy` arguments for one turn. */
export function antigravityTurnArgs(input: {
  prompt: string;
  chat?: string;
  model?: string;
  effort?: BrainEffort;
  profile?: CommandProfile;
  /** The team's right hand: our server's tools alone. */
  locked?: boolean;
  /** `agyWorkSettings`, for a turn that works. */
  settings?: string;
}): string[] {
  const effort = agyEffort(input.effort, input.model);
  return [
    "-p",
    input.prompt,
    "--output-format",
    "stream-json",
    "--sandbox",
    "--disable-slash-commands",
    ...(input.locked ? ["--agent", AGY_CHAT_AGENT] : input.profile === "plan" ? [] : ["--mode", "accept-edits"]),
    ...(input.model ? ["--model", input.model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(input.chat ? ["--conversation", input.chat] : []),
    ...(input.settings ? ["--settings", input.settings] : []),
  ];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A `chat` turn's guard (protocol 44), line by line: `init` must either confirm our locked chat agent or list our
 * server's tools alone, nothing may come before it but the CLI's word that it couldn't start, and no step may be a
 * tool that isn't ours (`refusedAgyCall` aside: nothing ran) or a subagent. Null when the line is fine. Without a
 * `bridge` no tool is ours.
 */
export function antigravityChatBreach(ev: Record<string, unknown>, sawInit: boolean, bridge = true): string | null {
  const stop = (why: string) => `${why}, so the turn stopped.`;
  if (ev.event === "init") {
    const init = isRecord(ev.init) ? ev.init : undefined;
    const tools = init?.tools;
    if (!Array.isArray(tools)) return "The Antigravity CLI didn't list its tools, so the turn stopped before it began.";
    // Antigravity CLI 1.5.x lists its static built-in catalog in `init.tools` even when `--agent agenteschat-chat`
    // strips built-in tools from the prompt; require the locked agent name and keep guarding every tool step below.
    if (init?.agent === AGY_CHAT_AGENT) return null;
    const theirs = tools.filter((t) => !(bridge && isOurAgyTool(t))).map((t) => String(t).slice(0, 64));
    if (theirs.length === 0) return null;
    return `The Antigravity CLI offers tools of its own here (${theirs.slice(0, 8).join(", ")}), so the turn stopped before it could use them.`;
  }
  if (!sawInit) return agyNeverStarted(ev) ? null : stop("The Antigravity CLI answered before listing its tools");
  if (ev.event !== "step_update") return null;
  const step = isRecord(ev.step_update) ? ev.step_update : {};
  if (step.subagent_info !== undefined) return stop("The Antigravity CLI started another agent");
  const info = isRecord(step.tool_info) ? step.tool_info : null;
  const name = step.tool_name ?? info?.name;
  if (step.step_type !== "tool" && name === undefined) return null;
  if (bridge && (isOurAgyToolCall(name, info) || refusedAgyCall(name, info, step.state))) return null;
  return stop(`The Antigravity CLI used a tool${bridge ? " of its own" : ""} (${agyToolLabel(name, info)})`);
}

/**
 * Google's own words out of the CLI's wrapper (`agent executor error: …: Error 400, Message: …, Status:
 * INVALID_ARGUMENT, Details: []`), on one line and led by the status: a person reads one line of them, and what Google
 * says is wrong with a request comes last, a `*` line for each part of it. Any other text as it is.
 */
function googleSaid(text: string): string {
  const said = /\bMessage: ([\s\S]+?),\s*Status: ([A-Z_]*)/.exec(text);
  if (!said?.[1]) return text;
  const lines = said[1]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const parts = lines.filter((l) => l.startsWith("* ")).map((l) => l.slice(2));
  const words = parts.length > 0 ? parts.join("; ") : lines.join(" ");
  return said[2] ? `${said[2]}: ${words}` : words;
}

/** Google refused the request itself (a tool's schema, a file in the conversation), whatever its words name. */
const AGY_BAD_REQUEST = /\bINVALID_ARGUMENT\b/;

export interface AgyError {
  message: string;
  limit: boolean;
  auth: boolean;
  /** `AGY_BAD_REQUEST`: neither a limit nor the sign-in, though the field it names may read like one. */
  refused: boolean;
}

/** `AGY_ERROR: {…}` on stderr (CLI 1.2.x): what it says, and whether it is a limit or a refused sign-in. */
export function parseAgyError(stderr: string): AgyError | null {
  const line = stderr
    .split("\n")
    .reverse()
    .find((l) => l.startsWith("AGY_ERROR:"));
  if (!line) return null;
  const raw = line.slice("AGY_ERROR:".length).trim();
  let o: Record<string, unknown> = {};
  try {
    const v = JSON.parse(raw);
    if (isRecord(v)) o = v;
  } catch {
    return { message: line.slice(0, 500), limit: false, auth: false, refused: false };
  }
  const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  // 1.5.x gives the number in `error_code` and the reason in `short_error`.
  const status = [o.status, o.canonical_status, o.code, o.http_status, o.error_code].map(str).filter(Boolean).join(" ");
  const message = googleSaid(str(o.message) || str(o.error) || str(o.short_error) || status || raw).slice(0, 500);
  const refused = AGY_BAD_REQUEST.test(status);
  return {
    message,
    limit: !refused && (/RESOURCE_EXHAUSTED|\b429\b/i.test(status) || AGY_LIMIT.test(message)),
    auth: !refused && (/UNAUTHENTICATED|\b401\b/i.test(status) || AGY_AUTH.test(message)),
    refused,
  };
}

const AGY_LIMIT = /quota|rate.?limit|usage limit|resource.?exhausted|weekly limit|five.?hour limit|out of credits/i;
/** The CLI can't sign in (signed out, a refused token). */
export const AGY_AUTH =
  /auth(?:entication)? required|not (?:authenticated|logged in|signed in)|unauthenticated|unauthori[sz]ed|\b401\b|invalid (?:token|credentials|grant)/i;
/**
 * Signed in, but the Google account's plan doesn't include the CLI (no license, not entitled or eligible). Never a
 * sign-out: one would mark the account signed out on the computer, and signing in again with it ends the same way.
 */
export const AGY_NO_PLAN =
  /licen[cs]e|entitle(?:d|ment)|(?:not |in)eligible|(?:doesn't|does not|don't|do not) have (?:an? )?(?:valid |active )?(?:subscription|plan)/i;

/**
 * How a turn that went wrong ends: `limit` then `plan_limit`; a plan without the CLI (`AGY_NO_PLAN`) as Google's refusal
 * of the account (`antigravity_failed`, cause `account_disabled`, 403), not retried; `not_logged_in`; or
 * `antigravity_failed`, which a refused request (`AgyError.refused`) always is.
 */
export function antigravityProblem(
  problem: string,
  o: { worked?: boolean; limit?: boolean; auth?: boolean; refused?: boolean; now?: number } = {},
): CodexBrainEvent[] {
  if (o.refused) return [{ type: "error", code: "antigravity_failed", message: problem, retryable: true }];
  if (o.limit || AGY_LIMIT.test(problem) || LIMIT_TEXT.test(problem)) {
    const resetsAt = resetFromWords(problem, o.now);
    return [
      { type: "limit", ...(resetsAt ? { resetsAt } : {}) },
      { type: "error", code: "plan_limit", message: problem, retryable: true, worked: o.worked ?? false },
    ];
  }
  if (AGY_NO_PLAN.test(problem)) {
    return [
      {
        type: "error",
        code: "antigravity_failed",
        message: problem,
        retryable: false,
        cause: "account_disabled",
        httpStatus: 403,
      },
    ];
  }
  if (o.auth || AGY_AUTH.test(problem))
    return [{ type: "error", code: "not_logged_in", message: problem, retryable: true }];
  return [{ type: "error", code: "antigravity_failed", message: problem, retryable: true }];
}

const tokens = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** One usage record as ours: every input token (the CLI's input may already leave the cache out), output with thinking. */
function usageOf(u: Record<string, unknown>) {
  const input = tokens(u.input_tokens);
  const cacheRead = tokens(u.cache_read_tokens);
  return { input: input >= cacheRead ? input : input + cacheRead, output: tokens(u.output_tokens), cacheRead };
}

export interface AntigravityTurnInput {
  runId: string;
  sessionId: string;
  cwd: string;
  model?: string;
  effort?: BrainEffort;
  system: string;
  prompt: string;
  /** The whole conversation (`freshPromptOf`): what a new session reads instead of `prompt`, when resume was asked. */
  promptFresh?: string;
  mcp: { token: string };
  /** The account: its folder is the CLI's `HOME`, its chats are its own. */
  account: { id: string; home: string };
  profile?: CommandProfile;
  /** The team's right hand (`cwd` its empty `chatFolder`): killed at a tool of the CLI's own. */
  chat?: boolean;
  /** Said in a live call: no bridge, any tool at all stops it, and nothing of it is kept. */
  spoken?: SpokenAnswer;
}

export interface AntigravityTurnOptions {
  chats: CodexThreads;
  emit: (event: CodexBrainEvent) => void;
  signal: AbortSignal;
  mcpCommand?: string[];
  socketPath?: string;
  runnerHome?: string;
  env?: Record<string, string>;
  redact?: (text: string) => string;
  /** Streamed text holds back this many characters (the longest secret − 1). */
  redactHold?: number;
  /** Tests: the executable. */
  bin?: string;
  spawn?: Spawn;
  platform?: NodeJS.Platform;
  now?: () => number;
  /** Linux: whether the CLI's terminal sandbox starts here, asked beside the turn when due. */
  sandbox?: AgySandbox;
  /** What it answered, for whoever tells the server. */
  sandboxSaid?: (state: AgySandboxState) => void;
}

/** Runs one Antigravity turn and emits its events; ends with exactly one `done` or `error`. Never throws. */
export async function runAntigravityTurn(input: AntigravityTurnInput, opts: AntigravityTurnOptions): Promise<void> {
  let own: ReturnType<typeof openAgyFolder> | undefined;
  try {
    await runIn(input, opts, () => {
      const home = opts.runnerHome ?? input.account.home;
      own = openAgyFolder(home, codexThreadKey(input.sessionId, input.account.id), input.cwd, opts.platform);
      return own.folder;
    });
  } finally {
    own?.close();
  }
}

/** The turn; `open`: makes the folder it starts in, but for a `chat` turn, whose own is ours already. */
async function runIn(input: AntigravityTurnInput, opts: AntigravityTurnOptions, open: () => string): Promise<void> {
  const fail = (code: string, message: string, retryable?: boolean) =>
    opts.emit({ type: "error", code, message, ...(retryable ? { retryable } : {}) });
  // Windows too, one Gemini account a computer there (ADR 0143 §3).
  const platform = opts.platform ?? process.platform;
  let startsIn = input.cwd;
  try {
    prepareAgyHome(input.account.home, opts.mcpCommand);
    if (input.chat) {
      // Nothing of the workspace's own config (`.agents/`, `.gemini/`) in Lodi's folder.
      for (const name of [".agents", ".gemini"]) rmSync(path.join(input.cwd, name), { recursive: true, force: true });
      mkdirSync(input.cwd, { recursive: true });
    } else startsIn = open();
  } catch (err) {
    return fail(
      "antigravity_failed",
      `Couldn't set up the agent's tools for the Antigravity CLI: ${(err as Error).message}`,
      true,
    );
  }
  // The CLI goes on with a conversation in the folder it began in: one that began in a person's folder ends there.
  const beganThere = codexThreadKey(input.sessionId, input.account.id);
  const chatKey = input.chat ? beganThere : `${beganThere}|own`;
  const base: NodeJS.ProcessEnv = {
    ...withoutContainers(input.chat ? withoutSignIns(process.env) : process.env),
    ...(opts.env ?? {}),
    ...(input.spoken
      ? {}
      : {
          [AGY_RUN_ENV]: input.runId,
          [CODEX_MCP_ENV[0]]: input.mcp.token,
          ...(opts.socketPath ? { [CODEX_MCP_ENV[1]]: opts.socketPath } : {}),
          ...(opts.runnerHome ? { [CODEX_MCP_ENV[2]]: opts.runnerHome } : {}),
        }),
  };
  const env: NodeJS.ProcessEnv = {
    ...accountEnv("antigravity", input.account.home, base, platform),
    ...(input.chat ? {} : agyShellEnv(startsIn)),
  };
  const sandbox = input.chat || platform !== "linux" ? undefined : opts.sandbox;
  const terminal = sandbox?.state?.starts !== false;
  if (sandbox) {
    // Without the run and its token: the look is of the computer, not of this turn.
    const { [AGY_RUN_ENV]: _run, [CODEX_MCP_ENV[0]]: _token, ...plain } = env;
    void sandbox
      .ask(opts.bin ?? AGY_BIN, opts.spawn ?? spawn, { env: plain, cwd: startsIn })
      .then((said) => said && opts.sandboxSaid?.(said))
      .catch(() => undefined);
  }
  const clean = (text: string) => (opts.redact ? opts.redact(text) : text);
  const hold = opts.redact ? (opts.redactHold ?? 0) : 0;

  // Every turn is a new process: until its `init` is `cli_init`, from there to the first step `cli_first_byte`. A
  // retry's process counts from the turn's start, as the person waited for it too.
  const clock = opts.now ?? Date.now;
  const startedAt = clock();
  let initMs: number | undefined;
  let firstEventMs: number | undefined;

  // One retry, as a new chat, when the CLI doesn't have the conversation it was to resume, or answers it with a quota
  // refusal; one without `--effort` when the CLI refuses it for a model `antigravityTakesEffort` doesn't know takes none.
  let effort = input.effort;
  let toldFresh = false;
  let refusals = 0;
  for (let attempt = 0; ; attempt++) {
    const chat = opts.chats.get(chatKey);
    const fresh = chat ? undefined : input.promptFresh;
    if (fresh && !toldFresh) {
      toldFresh = true;
      opts.emit({ type: "session_fresh" });
    }
    const message = refusals ? REFUSED_COMMAND : (fresh ?? input.prompt);
    const asked =
      input.chat || refusals ? message : `[Your computer: ${agyWorkNote(input.cwd, startsIn, platform)}]\n\n${message}`;
    const args = antigravityTurnArgs({
      prompt: cursorPrompt(input.system, terminal || refusals ? asked : `${NO_TERMINAL}\n\n${asked}`, !chat, platform),
      ...(chat ? { chat } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(effort ? { effort } : {}),
      profile: input.profile ?? "work",
      ...(input.chat
        ? { locked: true }
        : { settings: agyWorkSettings(startsIn, input.cwd, input.profile === "plan" ? "plan" : "work") }),
    });
    let child: ChildProcess;
    try {
      // Not its own group on Windows: there that opens a console, and `killTree` follows the tree anyway.
      const run = cliSpawn([opts.bin ?? AGY_BIN], args, env.PATH, platform);
      child = (opts.spawn ?? spawn)(run.file, run.args, {
        cwd: startsIn,
        env: run.env ? { ...env, ...run.env } : env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: platform !== "win32",
        windowsHide: true,
        ...(run.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
    } catch (err) {
      return fail("antigravity_failed", err instanceof Error ? err.message : String(err));
    }
    let stderr = "";
    const stderrText = new ConsoleDecoder();
    child.stderr?.on("data", (c: Buffer) => {
      stderr = (stderr + stderrText.write(c)).slice(-4000);
    });
    let tail = "";
    let streamed = false;
    let worked = false;
    let refusedLast = false;
    const flush = (text: string, whole: boolean) => {
      const out = clean(tail + text);
      const at = whole ? out.length : Math.max(0, out.length - hold);
      tail = out.slice(at);
      if (at > 0) {
        streamed = true;
        opts.emit({ type: "text_delta", text: out.slice(0, at) });
      }
    };
    let sawInit = false;
    let lost = false;
    let breach: string | null = null;
    let result: Record<string, unknown> | undefined;
    let model = input.model;
    const used = { input: 0, output: 0, cacheRead: 0, steps: 0 };
    const lines = createInterface({ input: child.stdout as NonNullable<ChildProcess["stdout"]> });
    (lines as unknown as EventEmitter).on("line", (line: string) => {
      if (breach || lost || result) return;
      let ev: unknown;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (!isRecord(ev)) return;
      if (input.chat) {
        breach = antigravityChatBreach(ev, sawInit, !input.spoken);
        if (breach) {
          killTree(child, "SIGKILL");
          return;
        }
      }
      if (ev.event === "init") {
        sawInit = true;
        initMs = clock() - startedAt;
        firstEventMs = undefined;
        const id = typeof ev.conversation_id === "string" ? ev.conversation_id : undefined;
        if (isRecord(ev.init) && typeof ev.init.model === "string") model = ev.init.model;
        // A resume the CLI didn't have comes back as a new conversation, without the context.
        if (chat && id && id !== chat && attempt === 0) {
          lost = true;
          killTree(child, "SIGKILL");
          return;
        }
        if (id) opts.chats.set(chatKey, id);
        if (id && !input.chat) opts.chats.delete(beganThere);
        return;
      }
      if (ev.event === "result") {
        result = isRecord(ev.result) ? ev.result : {};
        return;
      }
      if (ev.event !== "step_update" || !isRecord(ev.step_update)) return;
      firstEventMs ??= clock() - startedAt;
      const step = ev.step_update;
      if (step.step_type === "agent_response") {
        if (typeof step.text_delta === "string" && step.text_delta) {
          refusedLast = false;
          flush(step.text_delta, false);
        }
        if (step.state === "DONE" && isRecord(step.usage)) {
          const u = usageOf(step.usage);
          used.input += u.input;
          used.output += u.output;
          used.cacheRead += u.cacheRead;
          used.steps++;
        }
        return;
      }
      const info = isRecord(step.tool_info) ? step.tool_info : null;
      if (step.step_type === "tool") refusedLast = step.state === "ERROR" && step.tool_name === "run_command";
      // A refused command is told to nobody: it never ran, and the engine reads each call told here as work done.
      if (step.step_type !== "tool" || step.state !== "DONE" || !info) return;
      const name = typeof step.tool_name === "string" ? step.tool_name : String(info.name ?? "tool");
      worked = true;
      // Our bridge's calls: the engine ran them.
      if (isOurAgyToolCall(name, info)) return;
      flush("", true);
      const error = isRecord(info.error) ? info.error : null;
      const output = error ? String(error.message ?? error.type ?? "failed") : String(info.output ?? "");
      opts.emit({
        type: "tool_call",
        id: `${String(step.conversation_id ?? "agy")}:${String(step.step_index ?? used.steps)}`,
        name,
        input: redactDeep(info.parameters ?? {}, clean),
        executed: { content: clean(output.slice(0, 20_000)), ...(error ? { isError: true } : {}) },
      });
    });
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      killTree(child, "SIGTERM");
      killTimer = setTimeout(() => killTree(child, "SIGKILL"), KILL_GRACE_MS);
    };
    if (opts.signal.aborted) abort();
    else opts.signal.addEventListener("abort", abort, { once: true });
    const exit = await new Promise<{ code: number | null; error?: Error }>((resolve) => {
      let settled = false;
      const proc = child as unknown as EventEmitter;
      proc.on("error", (error: Error) => {
        if (!settled) {
          settled = true;
          resolve({ code: null, error });
        }
      });
      proc.on("close", (code: number | null) => {
        if (!settled) {
          settled = true;
          resolve({ code });
        }
      });
    });
    opts.signal.removeEventListener("abort", abort);
    if (killTimer) clearTimeout(killTimer);
    lines.close();
    if (opts.signal.aborted) return fail("canceled", "The turn was canceled.");
    if (breach) return fail("tools_not_locked", breach);
    if (exit.error) {
      const missing = (exit.error as NodeJS.ErrnoException).code === "ENOENT";
      return fail(
        missing ? "antigravity_missing" : "antigravity_failed",
        missing ? "The Antigravity CLI, Google's, is not installed on this computer." : exit.error.message,
        true,
      );
    }
    if (chat && attempt === 0 && (lost || (!sawInit && /conversation[^\n]*not found/i.test(stderr)))) {
      opts.chats.delete(chatKey);
      continue;
    }
    const refused = `${stderr}\n${typeof result?.error === "string" ? result.error : ""}`;
    if (args.includes("--effort") && !worked && !streamed && AGY_EFFORT_REFUSED.test(refused)) {
      effort = undefined;
      if (chat) opts.chats.set(chatKey, chat);
      else opts.chats.delete(chatKey);
      continue;
    }
    flush("", true);
    const r = result ?? {};
    const u = used.steps === 0 && !chat && isRecord(r.usage) ? usageOf(r.usage) : used;
    if (u.input || u.output) {
      opts.emit({
        type: "usage",
        input: u.input,
        output: u.output,
        source: "plan",
        ...(model ? { model } : {}),
        ...(u.cacheRead ? { cacheRead: u.cacheRead } : {}),
      });
    }
    const response = typeof r.response === "string" ? r.response : "";
    if (refusedLast && deniedCommand(r) && opts.chats.get(chatKey) && refusals < REFUSED_MAX) {
      refusals++;
      continue;
    }
    if (r.status === "SUCCESS" && exit.code === 0) {
      const text = clean(response.trimEnd());
      if (text && !streamed) opts.emit({ type: "text_delta", text });
      opts.emit({
        type: "done",
        text,
        session: { id: input.sessionId },
        timings: {
          warm: false,
          ...(initMs === undefined ? {} : { initMs }),
          ...(firstEventMs === undefined ? {} : { firstEventMs }),
        },
      });
      return;
    }
    const agyError = parseAgyError(stderr);
    const said = typeof r.error === "string" ? r.error : "";
    const why =
      agyError?.message ??
      (said
        ? googleSaid(said).slice(0, 500)
        : r.finished_reason === "print_timeout"
          ? "The Antigravity CLI ran out of time"
          : exit.code === 0
            ? "The Antigravity CLI ended without finishing the turn"
            : `The Antigravity CLI exited with code ${exit.code ?? "?"}${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ""}`);
    const refusedRequest = agyError?.refused ?? AGY_BAD_REQUEST.test(said);
    const events = antigravityProblem(clean(why), {
      worked: worked || streamed,
      limit: agyError?.limit ?? false,
      auth: agyError?.auth ?? false,
      refused: refusedRequest,
      ...(opts.now ? { now: opts.now() } : {}),
    });
    if (refusedRequest || events.some((e) => e.type === "limit")) {
      // The CLI keeps a quota refusal in the conversation and answers every later turn of it with the same one, on any
      // model and after the reset: the next turn starts another. So does a request Google refuses, which may be for
      // something the conversation holds (a cut video it read) and would be sent again every time. A resumed one may
      // only repeat an old refusal, so this turn, when it did nothing yet, asks again there.
      opts.chats.delete(chatKey);
      if (chat && attempt === 0 && !worked && !streamed) continue;
    }
    for (const event of events) opts.emit(event);
    return;
  }
}

/** What the runner's `brain.turn` handler hands the Antigravity branch. */
export interface AntigravityBrainContext {
  folder: string;
  exec: boolean;
  runnerHome: string;
  secretsDir?: string;
  mcp?: { socketPath: string; command: string[] };
  chats?: CodexThreads;
  bin?: string;
  grants?: string[];
  accounts?: AccountFolders;
  /** In a worker, a sign-in root keeps for all agents (protocol 58): the copy this turn gets (`AccountManager.grant`). */
  grant?: AccountGrant;
  spawn?: Spawn;
  platform?: NodeJS.Platform;
  /** One answer in a live call: a `chat` turn in this folder, with no bridge. */
  spoken?: SpokenAnswer;
}

const chatStores = new Map<string, CodexThreads>();
const sandboxes = new Map<string, AgySandbox>();

/** `brain.turn` with `kind: "antigravity"`: the turn's folder in the agent's own folder, its account and secrets, the turn. */
export async function handleAntigravityBrainTurn(
  ctx: AntigravityBrainContext,
  req: AntigravityBrainTurnRequest,
  scope: { signal: AbortSignal; emit: (event: CodexBrainEvent) => void },
): Promise<void> {
  if (!ctx.exec) throw new RunnerError("not_allowed", "The Antigravity CLI is turned off on this computer");
  if (!req.agent) throw new RunnerError("bad_request", "A brain turn belongs to an agent");
  if (typeof req.runId !== "string" || !/^[a-zA-Z0-9-]{8,64}$/.test(req.runId)) {
    throw new RunnerError("bad_request", "runId is invalid");
  }
  if (typeof req.session?.id !== "string" || !/^[a-zA-Z0-9-]{8,64}$/.test(req.session.id)) {
    throw new RunnerError("bad_request", "session.id is invalid");
  }
  if (!ctx.spoken && (typeof req.mcp?.token !== "string" || !req.mcp.token))
    throw new RunnerError("bad_request", "mcp.token is required");
  // ADR 0041: the account's folder or nothing (the computer's own sign-in would need our bridge in its config).
  const accountId: unknown = req.account;
  if (accountId === undefined || accountId === null || accountId === "") {
    scope.emit({
      type: "error",
      code: "not_logged_in",
      message: "Gemini thinks only with a Gemini account connected for the agent. Connect one on the agent's page.",
      retryable: false,
    });
    return;
  }
  if (!isAccountId(accountId)) throw new RunnerError("bad_request", "Invalid account id");
  let signIn: Awaited<ReturnType<typeof accountSignIn>>;
  try {
    signIn = await accountSignIn(ctx.accounts, "antigravity", accountId, ctx.grant);
  } catch (err) {
    scope.emit({
      type: "error",
      code: "antigravity_failed",
      message: `This computer couldn't hand the agent its Gemini sign-in (${(err as Error).message}). Try again.`,
      retryable: true,
    });
    return;
  }
  if (signIn === "signed_out") {
    scope.emit({ type: "error", code: "not_logged_in", message: ACCOUNT_SIGNED_OUT, retryable: true });
    return;
  }
  if (signIn === "missing") {
    scope.emit({
      type: "error",
      code: "account_missing",
      message: ACCOUNT_MISSING_MESSAGE.antigravity,
      retryable: false,
    });
    return;
  }
  try {
    // A `chat` turn starts in an empty folder of its own, whatever the request names.
    const chat = req.permissions?.mode === "chat";
    const folder = ctx.spoken ? ctx.spoken.cwd : chat ? chatFolder(ctx.runnerHome, String(req.agent.id)) : ctx.folder;
    let cwd = folder;
    if (!chat && typeof req.cwd === "string" && req.cwd.trim() !== "") {
      const resolved = await resolveForAgent(folder, ctx.grants, req.cwd);
      if (!resolved.exists) throw new RunnerError("not_found", `The folder ${req.cwd} doesn't exist`);
      cwd = resolved.abs;
    }
    const secrets = chat ? null : await agentSecrets(ctx.secretsDir, req.agent);
    const file = antigravityChatsFile(ctx.runnerHome);
    if (!chatStores.has(file)) dropAgyFolders(ctx.runnerHome);
    const chats = ctx.chats ?? chatStores.get(file) ?? new CodexThreads(file);
    chatStores.set(file, chats);
    const sandboxFile = agySandboxFile(ctx.runnerHome);
    const sandbox = sandboxes.get(sandboxFile) ?? new AgySandbox(sandboxFile);
    sandboxes.set(sandboxFile, sandbox);
    await runAntigravityTurn(
      {
        runId: req.runId,
        sessionId: req.session.id,
        cwd,
        ...(typeof req.model === "string" && req.model ? { model: req.model } : {}),
        ...(req.effort ? { effort: req.effort } : {}),
        system: typeof req.system === "string" ? req.system : "",
        prompt: typeof req.prompt === "string" ? req.prompt : "",
        promptFresh: freshPromptOf(req),
        mcp: { token: req.mcp.token },
        account: { id: accountId, home: signIn.home },
        profile: codexProfileOf(req),
        ...(chat ? { chat } : {}),
        ...(ctx.spoken ? { spoken: ctx.spoken } : {}),
      },
      {
        chats,
        emit: scope.emit,
        signal: scope.signal,
        runnerHome: ctx.runnerHome,
        ...(ctx.mcp ? { mcpCommand: ctx.mcp.command, socketPath: ctx.mcp.socketPath } : {}),
        env: { ...secrets?.env, ...turnZoneEnv(req.timeZone) },
        ...(secrets ? { redact: secrets.redact, redactHold: secrets.hold } : {}),
        ...(ctx.bin ? { bin: ctx.bin } : {}),
        ...(ctx.spawn ? { spawn: ctx.spawn } : {}),
        ...(ctx.platform ? { platform: ctx.platform } : {}),
        sandbox,
        sandboxSaid: (state) => ctx.accounts?.agySandbox?.(state),
      },
    );
    if (ctx.spoken) {
      const session = chats.get(codexThreadKey(req.session.id, accountId));
      await forgetAnswer(
        ctx.spoken,
        session,
        ["conversations", "brain", "implicit"].map((d) => path.join(signIn.home, ".gemini", "antigravity-cli", d)),
      );
    }
  } finally {
    signIn.release?.();
  }
}
