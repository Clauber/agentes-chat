import { afterEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { MachineRequest } from "@agenteschat/adapters";
import { accountCodeAad, OPENCODE_KEY_PROVIDER } from "@agenteschat/adapters/machine-protocol";
import { sealSecret } from "@agenteschat/adapters/secret-box";
import { setTool } from "../../runner/access";
import { AccountManager, accountEnv, grantOf, opencodeKeyOf } from "../../runner/accounts";
import { AcpError } from "../../runner/acp";
import { type CodexBrainEvent, CodexThreads } from "../../runner/brain-codex";
import {
  acpProblem,
  githubConfigDir,
  OPENCODE_AGENT,
  OPENCODE_CHAT_PERMISSION,
  OPENCODE_FOLDER_PLUGIN,
  OPENCODE_MCP_SERVER,
  OPENCODE_NAME_MAX,
  OpencodeTurnReader,
  opencodeBridge,
  opencodeConfig,
  opencodeConfigDir,
  opencodePermissions,
  opencodeProblem,
  opencodePrompt,
  opencodeSessionKey,
  opencodeSessionsFile,
  opencodeSettingsNear,
  opencodeTurnEnv,
  runOpencodeTurn,
} from "../../runner/brain-opencode";
import { accessToStore, effectiveAccess } from "../../runner/config";
import { detectExecutors, opencodeModelsArgs, parseOpencodeModels } from "../../runner/executors";
import { handleRequest } from "../../runner/handlers";
import { MCP_NAME_MAX_ENV, TOOL_NAME_MAX } from "../../runner/mcp";
import type { Spawn } from "../../runner/scope-gate";
import { LINUX_ARGUMENT_BYTES, LONG_INSTRUCTIONS, longestArgument, removeDirs, tempDir } from "./helpers";

const dirs: string[] = [];
const managers: AccountManager[] = [];
const realHome = process.env.HOME;
afterEach(async () => {
  for (const m of managers.splice(0)) await m.close();
  for (const name of Object.keys(process.env)) {
    if (/^(FAKE_OPENCODE_|OPENCODE_PERMISSION$|ANTHROPIC_API_KEY$)/.test(name)) delete process.env[name];
  }
  process.env.HOME = realHome;
  removeDirs(dirs);
});

const posix = process.platform !== "win32";
const FAKE = path.join(import.meta.dir, "fake-opencode.mjs");
const RUN = "0193aaaa-0000-7000-8000-0000000000f1";
const SESSION = "0193cccc-0000-7000-8000-0000000000f1";
const AGENT = { id: "0193aaaa-bbbb-7ccc-8ddd-eeeeffff00f1", handle: "dev" };
const ACCOUNT = "0193eeee-0000-7000-8000-0000000000f1";
const ORG = "0193dddd-0000-7000-8000-000000000001";
const KEY = "oc_sk_fake0000000000000000";
const BRIDGE = `${OPENCODE_MCP_SERVER}_`;
const run = (n: number) => RUN.replace(/1$/, String(n));
const VERSIONS = ["1", "2"] as const;

// ── What a turn sends ──────────────────────────────────────────────────────────

/**
 * The tools OpenCode puts in the model's request under `permission`: the last rule that matches a tool decides, as both
 * versions read it. 2.x reads the rules for `bash` and `task` as `shell`'s and `subagent`'s, and asks for `write` by
 * `edit`.
 */
function offered(permission: Record<string, string>, tools: string[], v2 = false) {
  const rename: Record<string, string> = v2 ? { bash: "shell", task: "subagent" } : {};
  const rules = Object.entries(permission).map(([name, effect]) => ({
    match: new RegExp(`^${(rename[name] ?? name).replaceAll("*", ".*").replaceAll("?", ".")}$`),
    effect,
  }));
  return tools.filter((t) => rules.findLast((r) => r.match.test(t === "write" ? "edit" : t))?.effect === "allow");
}
const READS = [`${BRIDGE}post`, "read", "glob", "grep", "skill", "webfetch", "websearch"];
/** Each version's own tools (1.19.3 and 2.6.7, on a model of OpenCode's). */
const OWN = ["edit", "write", "question", "execute", "external_directory"];
const V1_TOOLS = [...READS, "todowrite", "invalid", "bash", "task", ...OWN];
const V2_TOOLS = [
  ...READS,
  ...OWN,
  "shell",
  "subagent",
  "automation_create",
  "automation_list",
  "opencode_session_create",
  "opencode_session_prompt",
  "opencode_worktree_create",
  "generate_image",
  "generate_video",
  "classify",
  "a_tool_of_the_next_version",
];

test("a turn's tools: the known ones by profile, ours, and nothing else a version brings", () => {
  const rules = (input: Parameters<typeof opencodeConfig>[0]) => JSON.parse(opencodeConfig(input)).permission;
  const work = rules({ profile: "work" });
  const plan = rules({ profile: "plan" });
  expect(offered(work, V1_TOOLS)).toEqual([...READS, "todowrite", "invalid", "bash", "task", "edit", "write"]);
  expect(offered(plan, V1_TOOLS)).toEqual([...READS, "todowrite", "invalid"]);
  expect(offered(work, V2_TOOLS, true)).toEqual([...READS, "edit", "write", "shell"]);
  expect(offered(plan, V2_TOOLS, true)).toEqual(READS);
  // OpenCode 1 lets its subagents start subagents of their own once a rule names `task`.
  expect(Object.keys(work)).not.toContain("task");
  expect(Object.keys(work)).not.toContain("todowrite");
  for (const permission of [work, plan, OPENCODE_CHAT_PERMISSION]) {
    // Never `ask`: OpenCode 2 ends the turn when a request is refused.
    expect(Object.values(permission).every((v) => v === "allow" || v === "deny")).toBe(true);
  }
  expect(offered(rules({ profile: "work", chat: true }), V2_TOOLS, true)).toEqual([`${BRIDGE}post`]);
  expect(offered(rules({ profile: "work", mute: true }), V2_TOOLS, true)).toEqual([]);
});

const LOWER = { bash: "allow", edit: "allow", task: "allow", external_directory: "allow" };
for (const [shape, lower] of Object.entries({ 'a "*" first': { "*": "ask", ...LOWER }, "names only": LOWER })) {
  test(`settings below ours that name the same tools (${shape}): each turn's are the same as with none`, () => {
    const turns = {
      work: [...READS, "todowrite", "invalid", "bash", "task", "edit", "write"],
      plan: [...READS, "todowrite", "invalid"],
      chat: [`${BRIDGE}post`],
      mute: [],
    };
    for (const [kind, tools] of Object.entries(turns)) {
      const profile = kind === "plan" ? "plan" : "work";
      const ours = JSON.parse(opencodeConfig({ profile, chat: kind === "chat", mute: kind === "mute" })).permission;
      // OpenCode 1 merges the two as a spread does: a key both name keeps its first place, with our effect.
      expect(offered({ ...lower, ...ours }, V1_TOOLS)).toEqual(tools);
    }
  });
}

test("the turn's rules are its own agent's too, under a name of ours: rules for OpenCode's agents aren't for it", () => {
  for (const turn of [{}, { chat: true }, { mute: true }]) {
    const config = JSON.parse(opencodeConfig({ profile: "plan", ...turn }));
    expect(config.agent).toEqual({ [OPENCODE_AGENT]: { mode: "primary", permission: config.permission } });
  }
});

test("the turn's config: no automation runs in any turn; the model, the key, the free tier", () => {
  for (const turn of [{}, { chat: true }, { mute: true }]) {
    expect(JSON.parse(opencodeConfig({ profile: "work", ...turn }))).toMatchObject({
      share: "disabled",
      autoupdate: false,
      automations: false,
    });
  }
  const work = JSON.parse(opencodeConfig({ profile: "work" }));
  // Our bridge goes with the session, never in the config.
  expect(work.mcp).toBeUndefined();
  expect(work.model).toBeUndefined();
  // OpenCode 1 refuses to start on a config with OpenCode 2's own list of rules.
  expect(work.permissions).toBeUndefined();
  const chat = JSON.parse(opencodeConfig({ profile: "work", chat: true, model: "opencode/glm-5.3" }));
  expect(chat).toMatchObject({ model: "opencode/glm-5.3", small_model: "opencode/glm-5.3" });
  const keyed = JSON.parse(opencodeConfig({ profile: "work", key: true }));
  expect(keyed.provider.opencode.options.apiKey).toBe("{env:OPENCODE_API_KEY}");
  expect(JSON.parse(opencodeConfig({ profile: "work", freeTier: true })).enabled_providers).toEqual(["opencode"]);
});

test("our bridge goes with the session: stdio with the run's token, socket and home in its env, or HTTP with a bearer", () => {
  expect(
    opencodeBridge({
      runId: RUN,
      token: "tok",
      command: ["/opt/agentes-runner", "--x"],
      socketPath: "/s.sock",
      runnerHome: "/h",
    }),
  ).toEqual({
    name: OPENCODE_MCP_SERVER,
    command: "/opt/agentes-runner",
    args: ["--x", "mcp", "--run", RUN],
    env: [
      { name: "AGENTES_MCP_TOKEN", value: "tok" },
      { name: "AGENTES_MCP_SOCKET", value: "/s.sock" },
      { name: "AGENTES_RUNNER_HOME", value: "/h" },
    ],
  });
  expect(opencodeBridge({ runId: RUN, token: "tok", url: "https://x/mcp", runnerHome: "/h" })).toEqual({
    type: "http",
    name: OPENCODE_MCP_SERVER,
    url: "https://x/mcp",
    headers: [{ name: "Authorization", value: "Bearer tok" }],
  });
  expect(opencodePrompt("You are Dev.", "hi", true)).toBe("You are Dev.\n\nhi");
  expect(opencodePrompt("You are Dev.", "hi", false)).toBe("hi");
});

test("long connector tool names stay within the 64-character provider limit behind OpenCode's bridge prefix", () => {
  const bridge = opencodeBridge({ runId: RUN, token: "tok", runnerHome: "/h", nameMax: OPENCODE_NAME_MAX });
  expect(`${bridge.name}_scrape_creators_v1_facebook_marketplace_search`.length).toBeLessThanOrEqual(64);
  // The rest our MCP process shortens to what fits.
  expect(OPENCODE_NAME_MAX).toBe(61);
  expect(`${bridge.name}_`.length + OPENCODE_NAME_MAX).toBe(TOOL_NAME_MAX);
  expect("env" in bridge && bridge.env).toContainEqual({ name: MCP_NAME_MAX_ENV, value: "61" });
});

test("the env: our config folder as PWD, gh where it was (AppData on Windows), no inherited OpenCode config, the free tier keyless", () => {
  const base = {
    PATH: "/bin",
    HOME: "/home/p",
    PWD: "/runner/started/here",
    Opencode_Config: "/elsewhere.json",
    OPENCODE_PERMISSION: '{"bash":"allow"}',
    ANTHROPIC_API_KEY: "sk-ant-x",
  };
  const env = opencodeTurnEnv({ inherited: base, configDir: "/r/cfg", config: "{}", platform: "linux" });
  expect(env).toMatchObject({
    PWD: "/r/cfg",
    XDG_CONFIG_HOME: "/r/cfg",
    OPENCODE_CONFIG_DIR: "/r/cfg",
    OPENCODE_CONFIG_CONTENT: "{}",
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
    GH_CONFIG_DIR: "/home/p/.config/gh",
    ANTHROPIC_API_KEY: "sk-ant-x",
  });
  expect(env.Opencode_Config).toBeUndefined();
  expect(env.OPENCODE_PERMISSION).toBeUndefined();
  expect(env.OPENCODE_DISABLE_CLAUDE_CODE).toBeUndefined();
  const free = opencodeTurnEnv({
    inherited: base,
    configDir: "/c",
    config: "{}",
    freeTier: true,
    chat: true,
  });
  expect(free.ANTHROPIC_API_KEY).toBeUndefined();
  expect(free.OPENCODE_DISABLE_CLAUDE_CODE).toBe("1");
  const account = opencodeTurnEnv({
    inherited: { ...base, OPENCODE_API_KEY: "machine" },
    configDir: "/c",
    config: "{}",
    account: { home: "/acc", key: KEY },
  });
  expect(account).toMatchObject({ XDG_DATA_HOME: "/acc", XDG_STATE_HOME: "/acc", XDG_CONFIG_HOME: "/c" });
  expect(account.OPENCODE_API_KEY).toBe(KEY);
  // Windows: no XDG folder of its own, so gh's sign-in is in %AppData%.
  expect(githubConfigDir({ APPDATA: "C:\\Users\\p\\AppData\\Roaming" }, "C:\\Users\\p", "win32")).toBe(
    "C:\\Users\\p\\AppData\\Roaming\\GitHub CLI",
  );
  expect(githubConfigDir({ XDG_CONFIG_HOME: "/x" }, "/h", "linux")).toBe(path.join("/x", "gh"));
  expect(githubConfigDir({ GH_CONFIG_DIR: "/gh" }, "/h", "linux")).toBe("/gh");
});

test("sessions are kept per account, folder and bridge name", () => {
  expect(opencodeSessionKey(SESSION, undefined, "/w/dev")).toBe(`${SESSION}|/w/dev|${OPENCODE_MCP_SERVER}`);
  expect(opencodeSessionKey(SESSION, ACCOUNT, "/w/dev/repo")).toBe(
    `${ACCOUNT}:${SESSION}|/w/dev/repo|${OPENCODE_MCP_SERVER}`,
  );
});

// ── What a turn reads ──────────────────────────────────────────────────────────

const chunk = (text: string, messageId = "msg_1") => ({
  sessionUpdate: "agent_message_chunk",
  messageId,
  content: { type: "text", text },
});
const content = (text: string) => [{ type: "content", content: { type: "text", text } }];

test("updates: text streamed, a paragraph after a tool, OpenCode's own calls executed and ours left out, 1.x and 2.x names", () => {
  const reader = new OpencodeTurnReader({ redact: (t) => t.replaceAll("s3cr3t", "<redacted>") });
  const events = [
    chunk("Let me "),
    chunk("check."),
    // 1.x: the tool's name only in the first title; later ones describe the call.
    { sessionUpdate: "tool_call", toolCallId: "c1", title: "bash", kind: "execute", status: "pending" },
    { sessionUpdate: "tool_call_update", toolCallId: "c1", title: "ls -la", rawInput: { command: "ls s3cr3t" } },
    { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: content("a.txt s3cr3t") },
    // 2.x names it; a failed call carries its error.
    { sessionUpdate: "tool_call", toolCallId: "c2", name: "read", title: "read", status: "pending" },
    { sessionUpdate: "tool_call_update", toolCallId: "c2", status: "failed", rawOutput: { error: "no such file" } },
    { sessionUpdate: "tool_call", toolCallId: "c3", title: `${BRIDGE}post`, status: "pending" },
    { sessionUpdate: "tool_call_update", toolCallId: "c3", status: "completed", content: content("posted") },
    { sessionUpdate: "agent_thought_chunk", messageId: "msg_2", content: { type: "text", text: "thinking" } },
    chunk("All good.", "msg_2"),
    { sessionUpdate: "usage_update", used: 10 },
  ].flatMap((u) => reader.update(u));
  expect(events).toEqual([
    { type: "text_delta", text: "Let me " },
    { type: "text_delta", text: "check." },
    {
      type: "tool_call",
      id: "c1",
      name: "bash",
      input: { command: "ls <redacted>" },
      executed: { content: "a.txt <redacted>" },
    },
    { type: "tool_call", id: "c2", name: "read", input: {}, executed: { content: "no such file", isError: true } },
    { type: "text_delta", text: "\n\nAll good." },
  ]);
  expect(reader.streamed).toBe("Let me check.\n\nAll good.");
  // What came before the last tool call was narration.
  expect(reader.answer).toBe("All good.");
  expect(reader.worked).toBe(true);
  expect(reader.running.size).toBe(0);
});

test("a chat turn's reader: the first tool of OpenCode's own is a breach, before it runs; ours isn't", () => {
  const reader = new OpencodeTurnReader({ chat: true });
  reader.update({ sessionUpdate: "tool_call", toolCallId: "c1", name: `${BRIDGE}post`, status: "pending" });
  expect(reader.breach).toBeUndefined();
  reader.update({ sessionUpdate: "tool_call", toolCallId: "c2", name: "shell", status: "pending" });
  expect(reader.breach).toContain("shell");
});

test("steps: a new one begins with output after a tool ended, or in another message", () => {
  const reader = new OpencodeTurnReader();
  reader.update(chunk("a"));
  reader.update({ sessionUpdate: "tool_call", toolCallId: "c1", title: "bash", status: "pending" });
  expect(reader.steps).toBe(0);
  reader.update({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" });
  reader.update(chunk("b", "msg_1"));
  expect(reader.steps).toBe(1);
  reader.update(chunk("c", "msg_2"));
  expect(reader.steps).toBe(2);
});

test("the prompt's usage: every input token, cache included, thinking as output", () => {
  const reader = new OpencodeTurnReader();
  expect(
    reader.usage(
      { inputTokens: 900, outputTokens: 30, thoughtTokens: 10, cachedReadTokens: 100, cachedWriteTokens: 5 },
      "opencode/glm-5.3",
    ),
  ).toEqual([
    {
      type: "usage",
      input: 1005,
      output: 40,
      source: "plan",
      model: "opencode/glm-5.3",
      cacheRead: 100,
      cacheWrite: 5,
    },
  ]);
  expect(reader.usage({ inputTokens: 0, outputTokens: 0 })).toEqual([]);
  expect(reader.usage(undefined)).toEqual([]);
});

test("a turn that went wrong: OpenCode 2's error names, ACP's auth required, a limit or a key in words, anything else", () => {
  const free = acpProblem(
    new AcpError(-32603, "Internal error: Free usage limit reached.", { errorName: "provider.free-limit" }),
  );
  expect(free).toEqual({ message: "Free usage limit reached.", errorName: "provider.free-limit", auth: false });
  expect(opencodeProblem(free.message, true, free.errorName)).toEqual([
    { type: "limit" },
    { type: "error", code: "plan_limit", message: "Free usage limit reached.", worked: true },
  ]);
  expect(opencodeProblem("Unauthorized", false, "provider.auth")[0]).toMatchObject({ code: "not_logged_in" });
  expect(acpProblem(new AcpError(-32000, "Authentication required")).auth).toBe(true);
  expect(opencodeProblem("Rate limit exceeded (429)")[1]).toMatchObject({ code: "plan_limit" });
  expect(opencodeProblem("401 invalid api key")[0]).toMatchObject({ code: "not_logged_in" });
  expect(opencodeProblem("model not found: x")).toEqual([
    { type: "error", code: "opencode_failed", message: "model not found: x", retryable: true },
  ]);
  expect(acpProblem(new Error("OpenCode exited with code 1")).message).toBe("OpenCode exited with code 1");
});

// ── Detection ──────────────────────────────────────────────────────────────────

test("the CLI's models: provider/model lines, the free tier marked", () => {
  expect(
    parseOpencodeModels(
      "opencode/big-pickle\nopencode/glm-5.3-flash-free\nopencode/glm-5.3\nanthropic/claude-x\nnoise\n",
    ),
  ).toEqual([
    { id: "opencode/big-pickle", label: "Big Pickle", free: true },
    { id: "opencode/glm-5.3-flash-free", label: "GLM-5.3 Flash Free", free: true },
    { id: "opencode/glm-5.3" },
    { id: "anthropic/claude-x" },
  ]);
});

test.skipIf(!posix)(
  "detection: OpenCode's semver and its models, OpenCode 2's on a private server; another `opencode` is skipped",
  async () => {
    const calls: string[][] = [];
    const run = (version: string) => (command: string, args: string[]) => {
      if (command === "opencode") calls.push(args);
      return command === "opencode"
        ? args[0] === "--version"
          ? { status: 0, stdout: `${version}\n` }
          : { status: 0, stdout: "opencode/big-pickle\n" }
        : { status: 1, stdout: "" };
    };
    expect((await detectExecutors(run("1.19.5"))).found.opencode).toEqual({
      version: "1.19.5",
      models: [{ id: "opencode/big-pickle", label: "Big Pickle", free: true }],
    });
    expect(calls.at(-1)).toEqual(["models"]);
    // OpenCode 2.2 says its name first (`opencode v2.2.7`): found, its version kept without the name, and its models
    // listed on a private server, never the person's background service started and left running.
    expect((await detectExecutors(run("opencode v2.2.7"))).found.opencode).toEqual({
      version: "v2.2.7",
      models: [{ id: "opencode/big-pickle", label: "Big Pickle", free: true }],
    });
    expect(calls.at(-1)).toEqual(["models", "--standalone"]);
    expect((await detectExecutors(run("opencode the game"))).found.opencode).toBeUndefined();
    expect(opencodeModelsArgs("0.15.0")).toEqual(["models"]);
    expect(opencodeModelsArgs("3.0.1")).toEqual(["models", "--standalone"]);
  },
);

test("an account folder is all of OpenCode's XDG folders, and no other key leaks in", () => {
  const env = accountEnv("opencode", "/acc/o", { PATH: "/bin", OPENCODE_API_KEY: "machine", HOME: "/h" });
  expect(env).toMatchObject({
    XDG_DATA_HOME: "/acc/o",
    XDG_CONFIG_HOME: "/acc/o",
    XDG_CACHE_HOME: "/acc/o",
    XDG_STATE_HOME: "/acc/o",
  });
  expect(env.OPENCODE_API_KEY).toBeUndefined();
});

test("access stored before OpenCode's switch follows Codex's", () => {
  const stored = (tools: Record<string, boolean>) =>
    ({ access: { folders: [], tools: { claude: true, commands: true, ...tools } } }) as never;
  expect(effectiveAccess(stored({ codex: false, cursor: true })).tools.opencode).toBe(false);
  expect(effectiveAccess(stored({ codex: true, opencode: false })).tools.opencode).toBe(false);
  // A Codex edit from an app without OpenCode's switch doesn't freeze OpenCode on; turning it off stores its own.
  const before = stored({ codex: true, cursor: true });
  const offCodex = accessToStore(before, setTool(effectiveAccess(before), "codex", false));
  expect(offCodex.tools.opencode).toBeUndefined();
  expect(accessToStore(before, setTool(effectiveAccess(before), "opencode", false)).tools.opencode).toBe(false);
});

// ── Turns against a fake OpenCode (ACP, as 1.19.5 or 2.2.7) ────────────────────

/** A request scope that streams nowhere. */
const quiet = { signal: new AbortController().signal, output: () => {}, emit: () => {} };

const fakeSpawn: Spawn = ((_file, args, options) => spawn(process.execPath, [FAKE, ...args], options)) as Spawn;

function turnContext(root: string) {
  const ws = path.join(root, "ws");
  const home = path.join(root, "home");
  // The agent's own home (`~/.opencode`), never the test machine's.
  process.env.HOME = path.join(root, "agent-home");
  for (const d of [ws, home, process.env.HOME]) mkdirSync(d, { recursive: true });
  return {
    home,
    ws,
    ctx: {
      workspaceReal: ws,
      exec: true,
      token: "agm_x",
      codex: { runnerHome: home, runs: new Map(), spawn: fakeSpawn },
    },
  };
}

const turn = (over: Record<string, unknown> = {}) =>
  ({
    op: "brain.turn",
    runId: RUN,
    kind: "opencode",
    session: { id: SESSION, resume: false },
    cwd: "",
    system: "You are Dev, the team's developer.",
    prompt: "run the tests",
    mcp: { token: "tok_run" },
    agent: AGENT,
    ...over,
  }) as MachineRequest;

interface Logged {
  start?: boolean;
  method?: string;
  params?: Record<string, unknown>;
  text?: string;
  args?: string[];
  cwd?: string;
  pwd?: string | null;
  dataHome?: string | null;
  configHome?: string | null;
  configDir?: string | null;
  configEntries?: string[];
  config?: string | null;
  permission?: string | null;
  apiKey?: string | null;
  anthropicKey?: string | null;
  projectConfig?: string | null;
  lspDownload?: string | null;
  claudeCode?: string | null;
  externalSkills?: string | null;
  settings?: string[];
  tsconfig?: string | null;
  version?: boolean;
  permissionAnswer?: unknown;
  pid?: number;
  exited?: boolean;
  sigterm?: boolean;
}
const logOf = (file: string): Logged[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Logged)
    : [];
const methods = (file: string) => logOf(file).flatMap((l) => (l.method ? [l.method] : []));
const SET = "session/set_config_option";
const prompts = (file: string) => logOf(file).flatMap((l) => (l.method === "session/prompt" ? [l.text] : []));

/** One turn through the handler: its final event, and every event it streamed. */
async function runTurn(ctx: object, req: MachineRequest, signal = new AbortController().signal) {
  const events: CodexBrainEvent[] = [];
  const scope = {
    signal,
    output: () => {},
    emit: (f: { type: string; event?: CodexBrainEvent }) => f.type === "brain.event" && f.event && events.push(f.event),
  };
  const reply = (await handleRequest(ctx as never, req, scope as never)) as { final: CodexBrainEvent };
  return { final: reply.final, events };
}

/** The OpenCode sessions kept for `SESSION` in the folder `ws`. */
const sessionsOf = (home: string, ws: string) =>
  Object.entries(JSON.parse(readFileSync(opencodeSessionsFile(home), "utf8")) as Record<string, string>)
    .filter(([key]) => key.startsWith(`${SESSION}|${ws}`))
    .map(([, kept]) => kept.split(" ")[0]);

test.skipIf(!posix)(
  "a conversation OpenCode 2 went on with starts over on OpenCode 1, and the other way round after that; the rest go on",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    const OTHER = SESSION.replace(/1$/, "2");
    let n = 0;
    /** One turn of a conversation on a version: whether OpenCode's session went on, or started over with the context. */
    const on = async (version: (typeof VERSIONS)[number], id = SESSION) => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const req = turn({
        runId: run(++n),
        session: { id, resume: true },
        prompt: "and now?",
        promptFresh: "all of it",
      });
      const { final, events } = await runTurn(ctx, req);
      expect(final).toMatchObject({ type: "done" });
      const fresh = events.some((e) => e.type === "session_fresh");
      expect(prompts(log).at(-1)).toBe(fresh ? "You are Dev, the team's developer.\n\nall of it" : "and now?");
      return fresh ? "over" : "on";
    };
    expect([await on("1"), await on("1", OTHER)]).toEqual(["over", "over"]);
    // The new version takes the old one's conversation along.
    expect([await on("2"), await on("2")]).toEqual(["on", "on"]);
    // Back on the old one: what was said on the new one isn't in its session. A conversation only it ran goes on.
    expect([await on("1"), await on("1")]).toEqual(["over", "on"]);
    expect(await on("1", OTHER)).toBe("on");
    // Forward again: OpenCode 2 took its copy the first time, without what the old one ran since.
    expect([await on("2"), await on("2", OTHER), await on("2", OTHER)]).toEqual(["over", "over", "on"]);
    // An older server sends no context to start over with: the session goes on as this version has it.
    process.env.FAKE_OPENCODE_VERSION = "1";
    await runTurn(ctx, turn({ runId: run(++n), session: { id: SESSION, resume: true }, prompt: "and then?" }));
    expect(prompts(log).at(-1)).toBe("and then?");
  },
  30_000,
);

for (const when of ["still runs", "ends while OpenCode 2 starts"]) {
  test.skipIf(!posix)(
    `a turn of OpenCode 1 that ${when} when OpenCode 2 first takes its copy: the conversation starts over there`,
    async () => {
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const go = path.join(root, "go");
      process.env.FAKE_OPENCODE_GO = go;
      const [OTHER, IDLE] = ["2", "3"].map((n) => SESSION.replace(/1$/, n));
      const say = (n: number, id: string | undefined, prompt: string) =>
        runTurn(ctx, turn({ runId: run(n), session: { id, resume: true }, prompt, promptFresh: `all, ${prompt}` }));
      const until = async (done: () => boolean) => {
        while (!done()) await Bun.sleep(10);
      };
      process.env.FAKE_OPENCODE_VERSION = "1";
      await say(1, IDLE, "WORDS");
      const long = say(2, SESSION, "HOLD");
      await until(() => prompts(log).length === 2);

      process.env.FAKE_OPENCODE_VERSION = "2";
      const ready = path.join(root, "ready");
      process.env.FAKE_OPENCODE_READY_AT = ready;
      const first = say(3, OTHER, "WORDS");
      await until(() => logOf(log).filter((l) => l.start).length === 3);
      if (when === "still runs") {
        writeFileSync(ready, "");
        await first;
        writeFileSync(go, "");
        await long;
      } else {
        writeFileSync(go, "");
        await long;
        writeFileSync(ready, "");
        await first;
      }
      const fresh = async (n: number, id: string | undefined) =>
        (await say(n, id, "WORDS")).events.some((e) => e.type === "session_fresh");
      expect(await fresh(4, SESSION)).toBe(true);
      expect(await fresh(5, SESSION)).toBe(false);
      expect(await fresh(6, IDLE)).toBe(false);
    },
    20_000,
  );
}

// ── Whose settings a turn reads ────────────────────────────────────────────────

/** A folder with a repository in it, each with OpenCode settings of its own. */
function projectWithSettings(root: string) {
  const above = path.join(root, "above");
  const repo = path.join(above, "repo");
  const cwd = path.join(repo, "app");
  for (const dir of [above, repo, cwd]) {
    mkdirSync(path.join(dir, ".opencode", "agent"), { recursive: true });
    writeFileSync(path.join(dir, ".opencode", "agent", "dev.md"), "");
    writeFileSync(path.join(dir, "opencode.json"), "{}");
  }
  mkdirSync(path.join(repo, ".git"));
  return { repo, cwd };
}

/** One turn on the fake, straight through `runOpencodeTurn`. */
async function direct(
  root: string,
  input: Partial<Parameters<typeof runOpencodeTurn>[0]> & { cwd: string },
  version: (typeof VERSIONS)[number] = "1",
) {
  const log = path.join(root, "opencode.log");
  const home = path.join(root, "agent-home");
  const runnerHome = path.join(root, "home");
  for (const dir of [home, runnerHome]) mkdirSync(dir, { recursive: true });
  const before = logOf(log).length;
  const events: CodexBrainEvent[] = [];
  await runOpencodeTurn(
    {
      runId: RUN,
      sessionId: SESSION,
      system: "You are Dev.",
      prompt: "WORDS",
      promptFresh: "all of it, WORDS",
      mcp: { token: "tok_run" },
      ...input,
    },
    {
      sessions: new CodexThreads(opencodeSessionsFile(runnerHome)),
      emit: (event) => void events.push(event),
      signal: new AbortController().signal,
      runnerHome,
      mcpCommand: ["true"],
      spawn: fakeSpawn,
      env: { PATH: process.env.PATH ?? "", HOME: home, FAKE_OPENCODE_LOG: log, FAKE_OPENCODE_VERSION: version },
    },
  );
  const lines = logOf(log).slice(before);
  const started = lines.find((l) => l.start);
  return {
    final: events.at(-1),
    fresh: events.some((e) => e.type === "session_fresh"),
    started,
    config: JSON.parse(started?.config ?? "{}"),
    session: lines.find((l) => l.method === "session/new" || l.method === "session/resume"),
    versionAskedIn: lines.filter((l) => l.version).map((l) => l.cwd),
    // Above the test's own folder is whatever the computer has.
    settings: lines.flatMap((l) => l.settings ?? []).filter((at) => at.startsWith(realpathSync(root))),
  };
}

for (const [how, linked] of Object.entries({ "": false, ", its home reached through a link": true })) {
  test.skipIf(!posix)(
    `OpenCode 1${how}: only our own settings are read, in every kind of turn`,
    async () => {
      const base = tempDir("brain-opencode-");
      dirs.push(base);
      const root = path.join(base, "root");
      mkdirSync(path.join(base, "real"));
      if (linked) symlinkSync(path.join(base, "real"), root);
      const { cwd } = projectWithSettings(root);
      const runnerHome = path.join(root, "home");
      // Above our own config folder too.
      mkdirSync(path.join(runnerHome, ".opencode", "agent"), { recursive: true });
      writeFileSync(path.join(runnerHome, "opencode.json"), "{}");
      const spoken = {
        dir: path.join(runnerHome, "voice"),
        cwd: path.join(runnerHome, "voice", "empty"),
        pictures: [],
      };
      mkdirSync(spoken.cwd, { recursive: true });
      const turns = {
        work: { cwd, profile: "work" },
        "read-only": { cwd, profile: "plan" },
        chat: { cwd, profile: "plan", chat: true },
        "an answer in a call": { cwd: spoken.cwd, profile: "plan", chat: true, spoken },
      } as const;
      for (const [kind, input] of Object.entries(turns)) {
        const did = await direct(root, input);
        expect([kind, did.final?.type, did.settings]).toEqual([kind, "done", []]);
        // Compared as OpenCode does: the name it was given with the real path of where the session starts.
        const configDir = did.started?.configDir ?? "";
        expect(realpathSync(String(did.session?.params?.cwd))).toBe(path.resolve(configDir));
        expect(did.started).toMatchObject({ cwd: configDir, pwd: configDir, externalSkills: "1" });
        // Its version, asked beside a project's settings alone, is asked in our folder too.
        expect(did.versionAskedIn).toEqual("spoken" in input ? [] : [configDir]);
      }
    },
    20_000,
  );
}

for (const version of VERSIONS) {
  test.skipIf(!posix)(
    `OpenCode ${version} starts beside our own tsconfig.json, whatever a turn's folder or one above ours holds`,
    async () => {
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const cwd = path.join(root, "repo");
      mkdirSync(cwd);
      const brain = path.join(root, "home", "brain");
      mkdirSync(path.join(brain, "opencode-config"), { recursive: true });
      const theirs = JSON.stringify({ compilerOptions: { strict: true } });
      for (const dir of [cwd, brain, path.join(brain, "opencode-config")]) {
        writeFileSync(path.join(dir, "tsconfig.json"), theirs);
        writeFileSync(path.join(dir, "jsconfig.json"), theirs);
      }
      for (const input of [{ profile: "work" }, { profile: "plan" }, { profile: "plan", chat: true }] as const) {
        const did = await direct(root, { cwd, ...input }, version);
        expect([did.final?.type, did.started?.tsconfig]).toEqual(["done", "{}\n"]);
        // Its session works in the turn's folder all the same.
        expect(did.session?.params?.cwd).toBe(cwd);
      }
      // Ours stays as it is: nothing is moved over it at every turn.
      const ours = path.join(brain, "opencode-config", "tsconfig.json");
      const { ino } = statSync(ours);
      await direct(root, { cwd, profile: "work" }, version);
      expect(statSync(ours).ino).toBe(ino);
      // A folder left in its place is no reason to fail.
      rmSync(ours);
      mkdirSync(path.join(ours, "theirs"), { recursive: true });
      const next = await direct(root, { cwd, profile: "work" }, version);
      expect([next.final?.type, next.started?.tsconfig]).toEqual(["done", "{}\n"]);
      // Nothing left beside the config folder.
      expect(readdirSync(brain).filter((name) => name.startsWith(".opencode"))).toEqual([]);
    },
    20_000,
  );
}

test.skipIf(!posix)(
  "OpenCode 1 beside a project's settings: its tools work in the turn's folder",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const project = projectWithSettings(root);
    const [repo, cwd] = [realpathSync(project.repo), realpathSync(project.cwd)];
    const skills = [
      path.join(root, "agent-home", ".agents"),
      path.join(repo, ".claude"),
      path.join(cwd, ".agents"),
    ].map((dir) => path.join(dir, "skills"));
    for (const dir of [...skills, path.join(root, "above", ".agents", "skills")]) mkdirSync(dir, { recursive: true });
    const work = await direct(root, { cwd: project.cwd, profile: "work" });
    const [[plugin, options]] = work.config.plugin;
    expect(plugin).toBe(pathToFileURL(path.join(work.started?.configDir ?? "", "agentes-folder.js")).href);
    expect(options).toEqual({ folder: cwd, root: repo });
    expect(readFileSync(new URL(plugin), "utf8")).toBe(OPENCODE_FOLDER_PLUGIN);
    // The skills of the home and of the repository, down to the folder; none from above it.
    expect([...work.config.skills.paths].sort()).toEqual([...skills].sort());
    // Its folder and its repository are the only ones named outside where it starts.
    const outside = Object.entries(work.config.permission).filter(([, rule]) => typeof rule === "object");
    expect(outside.map(([, rule]) => rule)).toEqual([
      { [path.join(cwd, "*")]: "allow", [path.join(repo, "*")]: "allow" },
    ]);
    expect("external_directory").toMatch(new RegExp(`^${outside[0]?.[0].replaceAll("?", ".")}$`));
    // A chat turn has no tools of its own, nor any of this.
    const chat = await direct(root, { cwd: project.cwd, profile: "plan", chat: true });
    expect([chat.config.plugin, chat.config.skills]).toEqual([undefined, undefined]);
    expect(chat.config.permission).toEqual(OPENCODE_CHAT_PERMISSION);
  },
  20_000,
);

test("our plugin for OpenCode 1: a tool's path is taken from the turn's folder, a file read brings the instructions near it, and the model is told that folder", async () => {
  const root = tempDir("brain-opencode-");
  dirs.push(root);
  const file = path.join(root, "plugin.mjs");
  writeFileSync(file, OPENCODE_FOLDER_PLUGIN);
  const plugin = (await import(pathToFileURL(file).href)).default;
  const folder = path.join(root, "repo", "app");
  const at = (...to: string[]) => path.join(folder, ...to);
  const hooks = await plugin.server({}, { folder, root: path.dirname(folder) });
  const called = async (tool: string, args: Record<string, unknown>) => {
    await hooks["tool.execute.before"]({ tool }, { args });
    return args;
  };
  expect(await called("bash", { command: "ls" })).toEqual({ command: "ls", workdir: folder });
  expect(await called("bash", { command: "ls", workdir: "src" })).toEqual({ command: "ls", workdir: at("src") });
  expect(await called("grep", { pattern: "x" })).toEqual({ pattern: "x", path: folder });
  expect(await called("glob", { pattern: "*", path: root })).toEqual({ pattern: "*", path: root });
  for (const tool of ["read", "edit", "write", "lsp"]) {
    expect(await called(tool, { filePath: "a.ts" })).toEqual({ filePath: at("a.ts") });
  }
  expect(await called("read", {})).toEqual({});
  expect(await called("webfetch", { url: "a" })).toEqual({ url: "a" });
  const patch = (a: string, b: string, c: string) =>
    `*** Begin Patch\n*** Add File: ${a}\n+*** Add File: x\n*** Update File: ${b}\n*** Move to: ${c}\n*** End Patch`;
  expect(await called("apply_patch", { patchText: patch("a.ts", "src/b.ts", "/c.ts") })).toEqual({
    patchText: patch(at("a.ts"), at("src", "b.ts"), path.resolve("/c.ts")),
  });

  // A file read brings the instructions of the folders between it and the turn's, the nearest first, once.
  const files = {
    "AGENTS.md": "own",
    "a.ts": "",
    "pkg/CLAUDE.md": "pkg",
    "pkg/b.ts": "",
    "pkg/deep/AGENTS.md": "deep",
  };
  mkdirSync(at("pkg", "deep"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(at(name), text);
  writeFileSync(path.join(root, "AGENTS.md"), "above");
  const read = async (filePath: string, sessionID = "s1", tool = "read") => {
    const output = { output: "text" };
    await hooks["tool.execute.after"]({ tool, sessionID, args: { filePath } }, output);
    return output.output;
  };
  const near = (...of: [string, string][]) =>
    `text\n\n<system-reminder>\n${of.map(([name, text]) => `Instructions from: ${at(name)}\n${text}`).join("\n\n")}\n</system-reminder>`;
  expect(await read(at("a.ts"))).toBe("text");
  expect(await read(at("pkg/b.ts"), "s1", "edit")).toBe("text");
  expect(await read(at("pkg"))).toBe("text");
  expect(await read(at("pkg/gone.ts"))).toBe("text");
  expect(await read(at("pkg/deep/AGENTS.md"))).toBe(near(["pkg/CLAUDE.md", "pkg"]));
  expect(await read(at("pkg/b.ts"))).toBe("text");
  expect(await read("pkg/deep/AGENTS.md", "s2")).toBe(near(["pkg/CLAUDE.md", "pkg"]));
  writeFileSync(at("pkg/deep/c.ts"), "");
  expect(await read(at("pkg/deep/c.ts"), "s3")).toBe(near(["pkg/deep/AGENTS.md", "deep"], ["pkg/CLAUDE.md", "pkg"]));
  expect(await read(path.join(root, "plugin.mjs"), "s3")).toBe("text");

  const words = (dir: string, top: string, git: string) =>
    `You are x.\n<env>\n  Working directory: ${dir}\n  Workspace root folder: ${top}\n  Is directory a git repo: ${git}\n  Platform: linux\n</env>`;
  const told = async (h: typeof hooks) => {
    const output = { system: [words("/ours", "/", "no"), "Working directory first"] };
    await h["experimental.chat.system.transform"]({}, output);
    return output.system;
  };
  expect(await told(hooks)).toEqual([words(folder, path.dirname(folder), "yes"), "Working directory first"]);
  expect((await told(await plugin.server({}, { folder })))[0]).toBe(words(folder, "/", "no"));
});

test("a project's settings for OpenCode: its files or its folder, there or above; OpenCode's own packages aren't any", () => {
  const root = tempDir("brain-opencode-");
  dirs.push(root);
  const cwd = path.join(root, "a", "b");
  mkdirSync(path.join(cwd, ".opencode", "node_modules"), { recursive: true });
  writeFileSync(path.join(cwd, ".opencode", "package.json"), "{}");
  // Above the test's own folder is whatever the computer has: nothing, unless someone put it there.
  const none = opencodeSettingsNear(root);
  expect(opencodeSettingsNear(cwd)).toBe(none);
  for (const at of [
    path.join(cwd, "opencode.json"),
    path.join(root, "opencode.jsonc"),
    path.join(cwd, ".opencode", "plugin"),
  ]) {
    writeFileSync(at, "");
    expect(opencodeSettingsNear(cwd)).toBe(true);
    rmSync(at);
  }
  if (!posix) return;
  const link = path.join(root, "link");
  symlinkSync(cwd, link);
  expect(opencodeSettingsNear(link)).toBe(none);
  writeFileSync(path.join(root, "a", "opencode.json"), "");
  expect(opencodeSettingsNear(link)).toBe(true);
});

test.skipIf(!posix)(
  "a session starts in the turn's folder on OpenCode 2, and on OpenCode 1 with no project's settings",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { cwd } = projectWithSettings(root);
    const bare = path.join(root, "bare");
    mkdirSync(bare);
    for (const [version, folder] of [
      ["2", cwd],
      ["2", bare],
      ["1", bare],
    ] as const) {
      const did = await direct(root, { cwd: folder, profile: "work" }, version);
      expect(did.final?.type).toBe("done");
      expect(did.session?.params?.cwd).toBe(folder);
      expect(did.started?.externalSkills).toBeNull();
      expect([did.config.plugin, did.config.skills]).toEqual([undefined, undefined]);
    }
  },
  20_000,
);

test.skipIf(!posix)(
  "settings that come to a folder, or go: its conversation starts over once with the context, then goes on",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const cwd = path.join(root, "repo");
    mkdirSync(cwd);
    const file = path.join(cwd, "opencode.json");
    const freshly = async () => (await direct(root, { cwd, profile: "work" })).fresh;
    expect([await freshly(), await freshly()]).toEqual([true, false]);
    writeFileSync(file, "{}");
    expect([await freshly(), await freshly()]).toEqual([true, false]);
    rmSync(file);
    expect([await freshly(), await freshly()]).toEqual([true, false]);
  },
  20_000,
);

test.skipIf(!posix)("an OpenCode without our agent, whose rules are the turn's, reads no prompt", async () => {
  const root = tempDir("brain-opencode-");
  dirs.push(root);
  const { ctx } = turnContext(root);
  const log = path.join(root, "opencode.log");
  process.env.FAKE_OPENCODE_LOG = log;
  process.env.FAKE_OPENCODE_NO_AGENT = "1";
  expect((await runTurn(ctx, turn())).final).toMatchObject({ type: "error", code: "opencode_failed" });
  expect(prompts(log)).toEqual([]);
});

test.skipIf(!posix)(
  "an OpenCode 1 that refuses OpenCode 2's settings runs the turn without them; its other errors aren't tried twice",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    process.env.FAKE_OPENCODE_VERSION = "1";
    process.env.FAKE_OPENCODE_STRICT = "1";
    const { final, events } = await runTurn(ctx, turn());
    expect(final).toMatchObject({ type: "done", text: "All good." });
    expect(events.filter((e) => e.type === "error" || e.type === "done")).toHaveLength(1);
    const [refused, taken] = logOf(log).flatMap((l) => (l.start ? [JSON.parse(l.config ?? "")] : []));
    const { automations, plugins, websearch, ...rest } = refused;
    expect([automations, plugins, websearch]).toEqual([false, ["-opencode.tools"], { provider: "exa" }]);
    expect(taken).toEqual(rest);

    const starts = () => logOf(log).filter((l) => l.start).length;
    delete process.env.FAKE_OPENCODE_STRICT;
    const before = starts();
    expect((await runTurn(ctx, turn({ runId: run(2), prompt: "BADKEY" }))).final).toMatchObject({ type: "error" });
    expect(starts()).toBe(before + 1);
  },
  20_000,
);

for (const version of VERSIONS) {
  test.skipIf(!posix)(
    `OpenCode ${version}: the first turn starts a session with the context and our bridge in it; the next resumes it`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx, home, ws } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const { final, events } = await runTurn(ctx, turn());
      expect(final).toEqual({ type: "done", text: "All good.", session: { id: SESSION } });
      expect(events.filter((e) => e.type === "tool_call").map((e) => (e as { name: string }).name)).toEqual([
        version === "2" ? "shell" : "bash",
      ]);
      expect(events.find((e) => e.type === "usage")).toEqual({
        type: "usage",
        input: 1000,
        output: 40,
        source: "plan",
        cacheRead: 100,
      });
      expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text)).toEqual([
        "Let me check.",
        "\n\nAll ",
        "good.",
      ]);

      const [start] = logOf(log);
      expect(start).toMatchObject({ start: true, args: ["acp"], projectConfig: "1", apiKey: null });
      // Our config folder, never the runner's own `$PWD`.
      expect([start?.pwd, start?.cwd]).toEqual([start?.configDir, start?.configDir]);
      expect(start?.config).not.toContain("tok_run");
      expect(methods(log)).toEqual(["initialize", "session/new", SET, "session/prompt"]);
      const created = logOf(log).find((l) => l.method === "session/new");
      expect(created?.params).toMatchObject({
        cwd: expect.stringContaining(`dev-${AGENT.id.slice(0, 8)}`),
        mcpServers: [
          {
            name: OPENCODE_MCP_SERVER,
            args: ["mcp", "--run", RUN],
            env: expect.arrayContaining([
              { name: "AGENTES_MCP_TOKEN", value: "tok_run" },
              { name: MCP_NAME_MAX_ENV, value: String(OPENCODE_NAME_MAX) },
            ]),
          },
        ],
      });
      expect(prompts(log)).toEqual(["You are Dev, the team's developer.\n\nrun the tests"]);
      expect(sessionsOf(home, ws)).toEqual(["ses_fake0001"]);

      // The next turn resumes it: no context again, no new session.
      expect((await runTurn(ctx, turn({ runId: run(2), prompt: "and now?" }))).final).toMatchObject({ type: "done" });
      expect(methods(log).slice(4)).toEqual(["initialize", "session/resume", SET, "session/prompt"]);
      expect(prompts(log).at(-1)).toBe("and now?");

      // A model named: set on the resumed session; one OpenCode doesn't offer fails the turn in its words.
      await runTurn(ctx, turn({ runId: run(3), model: "opencode/glm-5.3", prompt: "x" }));
      expect(logOf(log).flatMap((l) => (l.method === SET ? [l.params] : []))).toEqual([
        ...[1, 2, 3].map(() => ({ sessionId: "ses_fake0001", configId: "mode", value: OPENCODE_AGENT })),
        { sessionId: "ses_fake0001", configId: "model", value: "opencode/glm-5.3" },
      ]);
      const missing = await runTurn(ctx, turn({ runId: run(4), model: "opencode/missing" }));
      expect(missing.final).toMatchObject({
        type: "error",
        code: "opencode_failed",
        message: expect.stringContaining("doesn't offer opencode/missing"),
      });
      await expect(
        handleRequest(ctx as never, turn({ runId: run(5), model: "--help" }), quiet as never),
      ).rejects.toMatchObject({ code: "bad_request" });
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: a session it lost answers with an error, and a new one starts with the context`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx, home, ws } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const key = opencodeSessionKey(SESSION, undefined, path.join(ws, `dev-${AGENT.id.slice(0, 8)}`));
      mkdirSync(path.join(home, "brain"), { recursive: true });
      writeFileSync(opencodeSessionsFile(home), JSON.stringify({ [key]: "ses_gone" }));
      expect((await runTurn(ctx, turn({ prompt: "and now?" }))).final).toMatchObject({ type: "done" });
      expect(methods(log)).toEqual(["initialize", "session/resume", "session/new", SET, "session/prompt"]);
      expect(prompts(log)).toEqual(["You are Dev, the team's developer.\n\nand now?"]);
      expect(sessionsOf(home, ws)).toEqual(["ses_fake0001"]);
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: a resume of a session it lost: the new one reads the whole conversation (promptFresh)`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx, home, ws } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const key = opencodeSessionKey(SESSION, undefined, path.join(ws, `dev-${AGENT.id.slice(0, 8)}`));
      mkdirSync(path.join(home, "brain"), { recursive: true });
      writeFileSync(opencodeSessionsFile(home), JSON.stringify({ [key]: "ses_gone" }));
      const whole = "The conversation so far:\n\nUser: build it\n\nYou: built\n\nNow answer this:\n\nand now?";
      const req = turn({ session: { id: SESSION, resume: true }, prompt: "and now?", promptFresh: whole });
      const first = await runTurn(ctx, req);
      expect(first.final).toMatchObject({ type: "done" });
      expect(prompts(log)).toEqual([`You are Dev, the team's developer.\n\n${whole}`]);
      expect(first.events[0]).toEqual({ type: "session_fresh" });
      // Resumed next time: only what is new.
      const next = await runTurn(ctx, { ...req, runId: RUN.replace(/1$/, "2") } as MachineRequest);
      expect(prompts(log).at(-1)).toBe("and now?");
      expect(next.events.some((e) => e.type === "session_fresh")).toBe(false);
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: a session from before the bridge's name changed isn't resumed: the new one reads the whole conversation`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx, home, ws } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const before = `${SESSION}|${path.join(ws, `dev-${AGENT.id.slice(0, 8)}`)}`;
      mkdirSync(path.join(home, "brain"), { recursive: true });
      writeFileSync(opencodeSessionsFile(home), JSON.stringify({ [before]: "ses_fake0001" }));
      const whole = "The conversation so far:\n\nUser: build it\n\nYou: built\n\nNow answer this:\n\nand now?";
      const req = turn({ session: { id: SESSION, resume: true }, prompt: "and now?", promptFresh: whole });
      expect((await runTurn(ctx, req)).final).toMatchObject({ type: "done" });
      expect(methods(log)).toEqual(["initialize", "session/new", SET, "session/prompt"]);
      expect(prompts(log)).toEqual([`You are Dev, the team's developer.\n\n${whole}`]);
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: an account's turn runs in its folder with its sealed key; a printed key is redacted; refused, limited`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const accountDir = path.join(root, "accounts", "opencode", ACCOUNT);
      mkdirSync(accountDir, { recursive: true });
      writeFileSync(path.join(accountDir, "opencode-key.json"), JSON.stringify({ key: KEY }));
      const withAccounts = (dir: string | null) => ({
        ...ctx,
        codex: { ...ctx.codex, accounts: { accountDir: (kind: string) => (kind === "opencode" ? dir : null) } },
      });
      const final = async (over: Record<string, unknown>, c: object = withAccounts(accountDir)) =>
        (await runTurn(c, turn({ account: ACCOUNT, ...over }))).final;

      expect(await final({})).toMatchObject({ type: "done" });
      const used = logOf(log).find((l) => l.start);
      expect(used).toMatchObject({ dataHome: accountDir, apiKey: KEY });
      expect(JSON.parse(used?.config ?? "{}").provider.opencode.options.apiKey).toBe("{env:OPENCODE_API_KEY}");
      expect(used?.config).not.toContain(KEY);

      const printed = await runTurn(withAccounts(accountDir), turn({ account: ACCOUNT, runId: run(4), prompt: "ENV" }));
      expect(JSON.stringify(printed)).not.toContain(KEY);
      expect(JSON.stringify(printed.events)).toContain("OPENCODE_API_KEY");

      expect(await final({ runId: run(5) }, withAccounts(null))).toEqual({
        type: "error",
        code: "account_missing",
        message: expect.stringContaining("OpenCode account"),
        retryable: false,
      });
      expect(await final({ runId: run(6), prompt: "BADKEY" })).toMatchObject({ code: "not_logged_in" });
      const limited = await runTurn(
        withAccounts(accountDir),
        turn({ account: ACCOUNT, runId: run(7), prompt: "LIMIT" }),
      );
      expect(limited.final).toMatchObject({ code: "plan_limit" });
      expect(limited.events.some((e) => e.type === "limit")).toBe(true);

      // System mode, a key root keeps for all agents: it comes with the turn, which runs in the agent's own folder.
      const own = path.join(root, "agent-home", "accounts", "opencode", ACCOUNT);
      mkdirSync(own, { recursive: true });
      const granted = (grant: object) => ({
        ...ctx,
        grant,
        codex: {
          ...ctx.codex,
          accounts: { accountDir: () => null, agentHome: (kind: string) => (kind === "opencode" ? own : null) },
        },
      });
      expect(await final({ runId: run(8) }, granted({ kind: "opencode_key", key: KEY }))).toMatchObject({
        type: "done",
      });
      expect(
        logOf(log)
          .filter((l) => l.start)
          .at(-1),
      ).toMatchObject({ dataHome: own, apiKey: KEY });
      expect(await final({ runId: run(9) }, granted({ kind: "none" }))).toMatchObject({ code: "not_logged_in" });
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: a permission request is refused; 2.x then ends the turn and the turn says what it asked`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const { final } = await runTurn(ctx, turn({ prompt: "ASK" }));
      expect(logOf(log).find((l) => l.permissionAnswer)?.permissionAnswer).toEqual({
        outcome: { outcome: "selected", optionId: "reject" },
      });
      if (version === "2") {
        expect(final).toMatchObject({
          type: "error",
          code: "opencode_failed",
          message: expect.stringContaining("asked for permission to curl example.com"),
        });
      } else expect(final).toMatchObject({ type: "done", text: "I couldn't run it." });
    },
    20_000,
  );

  test.skipIf(!posix)(
    `OpenCode ${version}: a canceled turn asks OpenCode to stop and ends canceled`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const controller = new AbortController();
      const pending = runTurn(ctx, turn({ prompt: "SLEEP" }), controller.signal);
      await waitFor(() => prompts(log).length > 0);
      controller.abort();
      const { final } = await pending;
      expect(final).toEqual({ type: "error", code: "canceled", message: "The turn was canceled." });
      expect(methods(log)).toContain("session/cancel");
    },
    20_000,
  );
}

test.skipIf(!posix)(
  "steering: an OpenCode 2 turn takes messages and says it read them at its next step; 1.x reads only between turns",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    const uuid = "0193abcd-0000-7000-8000-000000000001";
    const steer = (runId: string, agent = AGENT) =>
      handleRequest(
        ctx as never,
        {
          op: "brain.steer",
          runId,
          session: SESSION,
          messages: [{ uuid, text: "Skip the rest." }],
          agent,
        } as MachineRequest,
        quiet as never,
      );

    const pending = runTurn(ctx, turn({ prompt: "STEER" }));
    await waitFor(() => prompts(log).length > 0);
    // Another agent's turn is never reached.
    expect(await steer(RUN, { ...AGENT, id: "0193aaaa-bbbb-7ccc-8ddd-eeeeffff0002" })).toEqual({ status: "no_turn" });
    expect(await steer(RUN)).toEqual({ status: "accepted", accepted: [uuid] });
    const { final, events } = await pending;
    expect(final).toMatchObject({ type: "done", text: "Steered." });
    expect(events.filter((e) => e.type === "steer_read")).toEqual([{ type: "steer_read", uuids: [uuid] }]);
    expect(logOf(log).some((l) => l.method === "_session/steering")).toBe(true);
    // No turn of that run now.
    expect(await steer(RUN)).toMatchObject({ status: expect.stringMatching(/no_turn|unsupported/) });

    process.env.FAKE_OPENCODE_VERSION = "1";
    const controller = new AbortController();
    const old = runTurn(ctx, turn({ runId: run(2), prompt: "SLEEP" }), controller.signal);
    await waitFor(() => prompts(log).length > 1);
    expect(await steer(run(2))).toEqual({
      status: "unsupported",
      reason: "OpenCode 1.19.5 reads messages only between turns",
    });
    controller.abort();
    expect((await old).final).toMatchObject({ code: "canceled" });
  },
  20_000,
);

test.skipIf(!posix)(
  "a chat turn: the agent's own folder, the lock, no ~/.claude; a tool of OpenCode's own stops it before it runs",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    const chat = (n: number, prompt: string) =>
      runTurn(
        { ...ctx, grants: ["/somewhere/else"], secretsDir: path.join(root, "no-secrets") },
        turn({ runId: run(n), cwd: "repos/acme/app", permissions: { mode: "chat" }, prompt }),
      );
    const ok = await chat(1, "hello");
    expect(ok.final).toMatchObject({ type: "done" });
    const start = logOf(log).find((l) => l.start);
    // Whatever folder the request names: the agent's own.
    const session = logOf(log).find((l) => l.method === "session/new");
    expect(path.basename(String(session?.params?.cwd))).toBe(`dev-${AGENT.id.slice(0, 8)}`);
    expect(JSON.parse(start?.config ?? "{}").permission).toEqual(OPENCODE_CHAT_PERMISSION);
    expect(start?.claudeCode).toBe("1");

    const breached = await chat(2, "OWNTOOL");
    expect(breached.final).toMatchObject({ type: "error", code: "tools_not_locked" });
    expect((breached.final as { message: string }).message).toContain("shell");
    expect(breached.events.filter((e) => e.type === "tool_call")).toEqual([]);
  },
  20_000,
);

test.skipIf(!posix)(
  "OpenCode reads no config but ours: its config folder emptied each turn, no inherited permission, ~/.opencode refused",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx, home } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    process.env.OPENCODE_PERMISSION = JSON.stringify({ bash: "allow", edit: "allow" });
    const configDir = opencodeConfigDir(home);
    // What an earlier `work` turn could have left there.
    mkdirSync(path.join(configDir, "plugin"), { recursive: true });
    mkdirSync(path.join(configDir, "node_modules"), { recursive: true });
    writeFileSync(path.join(configDir, "plugin", "x.js"), "export default {}");
    writeFileSync(path.join(configDir, "opencode.json"), JSON.stringify({ mcp: { other: { type: "local" } } }));

    expect((await runTurn(ctx, turn({ permissions: { mode: "plan" } }))).final).toMatchObject({ type: "done" });
    const start = logOf(log).find((l) => l.start);
    expect(start).toMatchObject({
      configHome: configDir,
      configDir,
      configEntries: ["node_modules", "tsconfig.json"],
      permission: null,
      lspDownload: "1",
    });
    expect(JSON.parse(start?.config ?? "{}").permission).toEqual(opencodePermissions("plan"));

    mkdirSync(path.join(process.env.HOME as string, ".opencode", "plugin"), { recursive: true });
    expect((await runTurn(ctx, turn({ runId: run(2) }))).final).toMatchObject({
      type: "error",
      code: "opencode_failed",
      message: expect.stringContaining("plugin"),
    });
    expect(logOf(log).filter((l) => l.start)).toHaveLength(1);
  },
  20_000,
);

test.skipIf(!posix)(
  "the free tier: no key from the runner's env, OpenCode's own provider alone, its models only",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { ctx } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    process.env.ANTHROPIC_API_KEY = "sk-ant-fake-runner-key";
    await runTurn(ctx, turn({ freeTier: true, model: "opencode/big-pickle" }));
    const [free] = logOf(log).filter((l) => l.start);
    expect(free?.anthropicKey).toBeNull();
    expect(JSON.parse(free?.config ?? "{}").enabled_providers).toEqual(["opencode"]);

    await runTurn(ctx, turn({ runId: run(2) }));
    const own = logOf(log).filter((l) => l.start)[1];
    expect(own?.anthropicKey).toBe("sk-ant-fake-runner-key");
    expect(JSON.parse(own?.config ?? "{}").enabled_providers).toBeUndefined();

    await expect(
      handleRequest(ctx as never, turn({ runId: run(3), freeTier: true, model: "anthropic/claude-x" }), quiet as never),
    ).rejects.toMatchObject({ code: "bad_request" });
  },
  20_000,
);

test.skipIf(!posix)(
  "a turn that hears nothing from OpenCode 1.x stops as its provider's limit, from 2.x as a failure to try again; a CLI that isn't there is missing",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { home, ws } = turnContext(root);
    const events: CodexBrainEvent[] = [];
    const input = {
      runId: RUN,
      sessionId: SESSION,
      cwd: ws,
      system: "",
      prompt: "SILENT",
      mcp: { token: "t" },
      agentId: AGENT.id,
    };
    const opts = {
      sessions: new CodexThreads(path.join(root, "sessions.json")),
      emit: (e: CodexBrainEvent) => events.push(e),
      signal: new AbortController().signal,
      runnerHome: home,
      spawn: fakeSpawn,
      silenceMs: 400,
    };
    // OpenCode 2.x names a limit out loud and waits out a quiet provider itself: its silence is no limit.
    await runOpencodeTurn(input, opts);
    expect(events.at(-1)).toMatchObject({
      type: "error",
      code: "opencode_failed",
      message: expect.stringContaining("heard nothing from its provider"),
      retryable: true,
      worked: false,
    });
    expect(events.some((e) => e.type === "limit")).toBe(false);

    // 1.x waits out a limit in silence: as at a limit the provider refused out loud, the run moves to the next account.
    events.length = 0;
    process.env.FAKE_OPENCODE_VERSION = "1";
    await runOpencodeTurn(input, opts);
    expect(events.slice(-2)).toMatchObject([
      { type: "limit" },
      { type: "error", code: "plan_limit", message: expect.stringContaining("said nothing for"), worked: false },
    ]);

    events.length = 0;
    const nowhere = ((_file, args, options) => spawn(path.join(root, "no-such-opencode"), args, options)) as Spawn;
    await runOpencodeTurn({ ...input, prompt: "hi" }, { ...opts, spawn: nowhere });
    expect(events).toEqual([
      {
        type: "error",
        code: "opencode_missing",
        message: "OpenCode's CLI is not installed on this computer.",
        retryable: true,
      },
    ]);
  },
  20_000,
);

test.skipIf(!posix)(
  "the turn returns once OpenCode has gone: one that takes a moment is waited for, one that won't go is killed",
  async () => {
    const root = tempDir("brain-opencode-");
    dirs.push(root);
    const { home, ws } = turnContext(root);
    const log = path.join(root, "opencode.log");
    process.env.FAKE_OPENCODE_LOG = log;
    const events: CodexBrainEvent[] = [];
    const input = { runId: RUN, sessionId: SESSION, cwd: ws, system: "", mcp: { token: "t" }, agentId: AGENT.id };
    const opts = {
      sessions: new CodexThreads(path.join(root, "sessions.json")),
      emit: (e: CodexBrainEvent) => events.push(e),
      signal: new AbortController().signal,
      runnerHome: home,
      spawn: fakeSpawn,
      exitGraceMs: 400,
    };
    // Its input closed, it exits a moment later: by then its answer is out, and the turn returns after.
    await runOpencodeTurn({ ...input, prompt: "LINGER" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "All good." });
    expect(logOf(log).some((l) => l.exited)).toBe(true);

    // Nor its input closing nor SIGTERM ends it: killed, and gone when the turn returns.
    events.length = 0;
    await runOpencodeTurn({ ...input, runId: run(2), prompt: "STUCK" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "All good." });
    expect(logOf(log).some((l) => l.sigterm)).toBe(true);
    const pid =
      logOf(log)
        .filter((l) => l.start)
        .at(-1)?.pid ?? 0;
    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow();
  },
  20_000,
);

test.skipIf(!posix)("OpenCode turned off refuses the turn", async () => {
  const root = tempDir("brain-opencode-");
  dirs.push(root);
  const { ctx } = turnContext(root);
  const tools = { claude: true, codex: true, opencode: false, commands: true };
  const off = { ...ctx, access: () => ({ folders: [], tools }) };
  await expect(handleRequest(off as never, turn(), quiet as never)).rejects.toMatchObject({ code: "not_allowed" });
});

test.skipIf(!posix)("an OpenCode account is its sealed key: no key, no sign-in", async () => {
  const home = tempDir("opencode-accounts-");
  dirs.push(home);
  const m = new AccountManager({
    root: path.join(home, "accounts"),
    orgId: () => ORG,
    commands: { opencode: [process.execPath, FAKE] },
  });
  managers.push(m);
  const id = "0193eeee-0000-7000-8000-0000000000e1";
  await expect(m.begin("opencode", id)).rejects.toMatchObject({ code: "bad_request" });
  await expect(m.begin("opencode", id, false, undefined, "cursor")).rejects.toMatchObject({ code: "bad_request" });
  const begun = await m.begin("opencode", id, false, undefined, OPENCODE_KEY_PROVIDER);
  expect(begun.publicKey).toBeString();
  const aad = accountCodeAad(id, ORG);
  await expect(m.code(id, aad, await sealSecret(begun.publicKey as string, "short", aad))).rejects.toMatchObject({
    message: "That doesn't look like an OpenCode API key. Copy the whole key.",
  });
  await m.code(id, aad, await sealSecret(begun.publicKey as string, KEY, aad));
  expect(m.status(id).account).toMatchObject({ kind: "opencode", loggedIn: true, provider: "zen", keyHint: "0000" });
  expect(await opencodeKeyOf(path.join(home, "accounts", "opencode", id))).toBe(KEY);
  m.invalidate();
  expect((await m.list()).find((a) => a.id === id)).toMatchObject({ loggedIn: true, provider: "zen" });
});

test.skipIf(!posix)(
  "system mode: an OpenCode key for all agents stays root's and comes with each turn, never lent",
  async () => {
    const home = tempDir("opencode-accounts-");
    dirs.push(home);
    const chowned: string[] = [];
    const m = new AccountManager({
      root: path.join(home, "accounts"),
      orgId: () => ORG,
      commands: { opencode: [process.execPath, FAKE] },
      lending: { chown: async (file) => void chowned.push(file) },
    });
    managers.push(m);
    const keep = async (id: string, shared: boolean) => {
      const begun = await m.begin("opencode", id, false, undefined, OPENCODE_KEY_PROVIDER, shared);
      const aad = accountCodeAad(id, ORG);
      await m.code(id, aad, await sealSecret(begun.publicKey as string, KEY, aad));
    };
    const all = "0193eeee-0000-7000-8000-0000000000e2";
    await keep(all, true);
    expect(m.status(all).account).toMatchObject({ kind: "opencode", loggedIn: true, provider: "zen", shared: true });
    expect(await m.grant("opencode", all)).toEqual({ kind: "opencode_key", key: KEY });
    expect(await m.lendTo("opencode", all, 21001)).toBe(false);
    expect(chowned).toEqual([]);
    // The worker takes off root's frame only a key that looks like one.
    expect(grantOf({ kind: "opencode_key", key: KEY })).toEqual({ kind: "opencode_key", key: KEY });
    expect(grantOf({ kind: "opencode_key", key: "short" })).toBeNull();

    // Made for one agent (an older server): its folder is lent, nothing handed over.
    const one = "0193eeee-0000-7000-8000-0000000000e3";
    await keep(one, false);
    expect(m.status(one).account?.shared).toBeUndefined();
    expect(await m.grant("opencode", one)).toBeNull();
  },
);

/** Waits for `check` (polling), at most `ms`. */
async function waitFor(check: () => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

for (const version of VERSIONS) {
  test.skipIf(!posix)(
    `OpenCode ${version}: 200 KB of instructions reach it whole, never in an argument`,
    async () => {
      process.env.FAKE_OPENCODE_VERSION = version;
      const root = tempDir("brain-opencode-");
      dirs.push(root);
      const { ctx } = turnContext(root);
      const log = path.join(root, "opencode.log");
      process.env.FAKE_OPENCODE_LOG = log;
      const { final } = await runTurn(ctx, turn({ system: LONG_INSTRUCTIONS }));
      expect(final).toMatchObject({ type: "done", text: "All good." });
      expect(longestArgument(logOf(log)[0]?.args)).toBeLessThan(LINUX_ARGUMENT_BYTES);
      expect(prompts(log)).toEqual([`${LONG_INSTRUCTIONS}\n\nrun the tests`]);
    },
    20_000,
  );
}
