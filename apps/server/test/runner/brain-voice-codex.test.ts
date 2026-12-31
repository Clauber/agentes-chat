import { afterEach, expect, test } from "bun:test";
import { type SpawnOptions, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MachineRequest, RunnerFrame, VoiceTurn, WireBrainEvent } from "@agenteschat/adapters/machine-protocol";
import { StartsEach, VOICE_ANSWERS, VoiceBrains, voiceSystem, withVoice } from "../../runner/brain-voice";
import { type HandlerContext, handleRequest } from "../../runner/handlers";
import type { Spawn } from "../../runner/scope-gate";
import { removeDirs, tempDir, waitFor } from "./helpers";

const posix = process.platform !== "win32";
const FAKE = path.join(import.meta.dir, "fake-codex-voice.mjs");
const AGENT = { id: "0193aaaa-bbbb-7ccc-8ddd-eeeeffff0000", handle: "dev" };
const ACCOUNT = "0193ffff-0000-7000-8000-000000000001";
const SESSION = (n: number) => `0193aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;

const dirs: string[] = [];
const open: VoiceBrains[] = [];
afterEach(() => {
  for (const v of open.splice(0)) v.close();
  removeDirs(dirs);
  for (const name of ["FAKE_CODEX_LOG", "FAKE_CODEX_VOICE", "OPENAI_API_KEY"]) delete process.env[name];
});

type Message = VoiceTurn["messages"][number];
const them = (content: string): Message => ({ role: "user", content });
const me = (content: string): Message => ({ role: "assistant", content });

interface Line {
  pid: number;
  start?: string;
  args?: string[];
  cwd?: string;
  codexHome?: string | null;
  apiKey?: string | null;
  token?: string | null;
  thread?: Record<string, unknown>;
  content?: { type: string; text?: string; url?: string }[];
  effort?: string;
  answer?: { id: string; result?: { decision?: string } };
}

function setup(mode?: "no_app" | "mute" | "open" | "slow_first" | "exits_first") {
  const root = tempDir("voice-codex-");
  dirs.push(root);
  const account = path.join(root, "account");
  const runnerHome = path.join(root, "runner");
  const voiceRoot = path.join(root, "voice");
  for (const d of [account, runnerHome]) mkdirSync(d);
  writeFileSync(path.join(account, "auth.json"), "{}");
  const log = path.join(root, "codex.log");
  process.env.FAKE_CODEX_LOG = log;
  if (mode) process.env.FAKE_CODEX_VOICE = mode;
  const fakeSpawn = ((_file: string, args: string[], options: SpawnOptions) =>
    spawn(process.execPath, [FAKE, ...args], {
      ...options,
      env: { ...options.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
    })) as unknown as Spawn;
  const limits: unknown[] = [];
  const v = new VoiceBrains({
    root: voiceRoot,
    accounts: { accountDir: () => account },
    spawn: fakeSpawn,
    deltaMs: 5,
    onRateLimits: (id, said) => limits.push([id, said]),
  });
  open.push(v);
  const ctx = {
    workspaceReal: root,
    exec: true,
    token: "agm_x",
    voice: v,
    accounts: { accountDir: () => account, listedModels: () => undefined, refused: async () => {} },
    codex: { codexVersion: () => "codex-cli 0.180.0", runnerHome, runs: new Map(), spawn: fakeSpawn },
  } as unknown as HandlerContext;
  const base = (session: number) => ({
    kind: "codex",
    session: { id: SESSION(session), resume: false },
    cwd: "",
    model: "gpt-fake",
    effort: "low",
    account: ACCOUNT,
    agent: AGENT,
  });
  const say = async (
    messages: Message[],
    notes = "Answer Ana.",
    o: { session?: number; signal?: AbortSignal; onWord?: () => void; voice?: Partial<VoiceTurn>; model?: null } = {},
  ) => {
    const frames: RunnerFrame[] = [];
    const req = {
      ...base(o.session ?? 1),
      ...(o.model === null ? { model: undefined } : {}),
      op: "brain.turn",
      runId: crypto.randomUUID(),
      system: "",
      prompt: ".",
      mcp: { token: "" },
      permissions: { mode: "chat" },
      inCall: true,
      voice: { callId: "call-1", system: "You are Pico.", messages, notes, ...o.voice },
    } as unknown as MachineRequest;
    const out = (await handleRequest(ctx, req, {
      signal: o.signal ?? new AbortController().signal,
      output: () => {},
      emit: (f) => {
        frames.push(f);
        if (f.type === "brain.event" && f.event.type === "text_delta") o.onWord?.();
      },
    })) as { final: WireBrainEvent };
    const events = frames.flatMap((f) => (f.type === "brain.event" ? [f.event] : []));
    const words = events.flatMap((e) => (e.type === "text_delta" ? [e.text] : [])).join("");
    return { final: out.final, frames, events, words, used: events.filter((e) => e.type === "usage") };
  };
  const warm = (end?: true, session = 1) =>
    handleRequest(
      ctx,
      {
        ...base(session),
        op: "brain.warm",
        voice: { callId: "call-1", system: "You are Pico.", ...(end ? { end } : {}) },
      } as unknown as MachineRequest,
      { signal: new AbortController().signal, output: () => {} },
    );
  const lines = (): Line[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : [];
  const starts = () => lines().filter((l) => l.start);
  const reads = () => lines().flatMap((l) => (l.content ? [l.content.map((c) => c.text ?? c.url).join("\n")] : []));
  return { v, ctx, root, account, voiceRoot, say, warm, lines, starts, reads, limits };
}

const alive = (pid: number | undefined) => {
  try {
    process.kill(pid ?? 0, 0);
    return true;
  } catch {
    return false;
  }
};

test.if(posix)(
  "opened at the join and kept: the second answer reads only the new lines, locked, on one process",
  async () => {
    process.env.OPENAI_API_KEY = "not-for-calls";
    const s = setup();
    expect(await s.warm()).toEqual({ open: true, started: true });
    expect(await s.warm()).toEqual({ open: true, started: false });
    const hi = [them("Ana: hi")];
    const a = await s.say(hi);
    expect(a.final).toMatchObject({ type: "done", text: "answer 1", timings: { warm: true } });
    expect(a.words).toBe("answer 1");
    expect(a.used).toMatchObject([{ input: 1000, output: 2, cacheRead: 900, model: "gpt-fake", source: "plan" }]);
    expect(a.frames.at(-1)?.type).toBe("brain.done");
    const b = await s.say([...hi, me("answer 1"), them("Ana: and?")]);
    expect(b.final).toMatchObject({ type: "done", text: "answer 2" });
    // This answer's own tokens, not the thread's.
    expect(b.used).toMatchObject([{ input: 2000, output: 2, cacheRead: 900 }]);
    expect(s.reads()[1]).toBe("<said>\nYou: answer 1\nAna: and?\n</said>\n<now>\nAnswer Ana.\n</now>");

    const [start, ...others] = s.starts();
    expect(others).toEqual([]);
    expect(start).toMatchObject({ start: "app-server", codexHome: s.account, apiKey: null, token: null });
    expect(start?.cwd).toContain(path.join("voice", ""));
    const args = start?.args?.join(" ") ?? "";
    for (const off of ["shell_tool", "plugins", "apps", "hooks", "multi_agent", "browser_use"])
      expect(args).toContain(`--disable ${off}`);
    for (const set of [
      'web_search="disabled"',
      "notify=[]",
      'otel.exporter="none"',
      "agents.enabled=false",
      'openai_base_url=""',
    ])
      expect(args).toContain(set);
    expect(args).not.toContain("mcp_servers");
    expect(s.lines().find((l) => l.thread)?.thread).toMatchObject({
      ephemeral: true,
      isolatedDynamicTools: true,
      environments: [],
      sandbox: "read-only",
      approvalPolicy: "never",
      developerInstructions: voiceSystem({ system: "You are Pico." }),
      model: "gpt-fake",
    });
    expect(s.lines().find((l) => l.content)?.effort).toBe("low");

    expect(await s.warm(true)).toEqual({ open: false, started: false });
    await waitFor(() => !alive(start?.pid) && readdirSync(s.voiceRoot).length === 0);
  },
);

test.if(posix)("cut midway: the words stop at once, and the next answer comes from the same process", async () => {
  const s = setup();
  const hi = [them("Ana: hi")];
  await s.say(hi);
  const stop = new AbortController();
  const cut = s.say([...hi, me("answer 1"), them("Ana: tell me")], "SLOW", {
    signal: stop.signal,
    onWord: () => stop.abort(),
  });
  await waitFor(() => stop.signal.aborted);
  const after = s.say([...hi, me("answer 1"), them("Ana: tell me"), me("one"), them("Ana: stop")]);
  const c = await cut;
  expect(c.final).toMatchObject({ type: "error", code: "canceled" });
  expect(c.words.split(" ").length).toBeLessThan(4);
  // Codex says the totals of the answer before again: they aren't this one's.
  expect(c.used).toEqual([]);
  const next = await after;
  expect(next.final).toMatchObject({ type: "done", text: "answer 3" });
  expect(next.used).toMatchObject([{ input: 3000 }]);
  expect(s.reads()[2]).toContain('heard only up to: "one"');
  expect(s.starts()).toHaveLength(1);
});

test.if(posix)("one that doesn't stop in half a second is killed, and another opens", async () => {
  const s = setup();
  const hi = [them("Ana: hi")];
  await s.say(hi);
  const stop = new AbortController();
  const out = await s.say([...hi, me("answer 1"), them("Ana: go")], "DEAF", {
    signal: stop.signal,
    onWord: () => stop.abort(),
  });
  expect(out.final).toMatchObject({ code: "canceled" });
  await waitFor(() => s.starts().length === 2 && !alive(s.starts()[0]?.pid));
  expect((await s.say([...hi, them("Ana: on")])).final).toMatchObject({ text: "answer 1", timings: { warm: true } });
});

for (const [what, notes] of [
  ["a tool", "TOOL"],
  ["a request to approve a command", "ASK"],
] as const)
  test.if(posix)(`${what} stops it, and nothing after it is said`, async () => {
    const s = setup();
    await s.warm();
    const out = await s.say([them("Ana: hi")], notes);
    expect(out.final).toMatchObject({ type: "error", code: "tools_not_locked" });
    expect(out.words).toBe("");
    await waitFor(() => !alive(s.starts()[0]?.pid));
    const answers = s.lines().flatMap((l) => (l.answer ? [l.answer.result?.decision] : []));
    expect(answers.filter((d) => d !== "decline")).toEqual([]);
    // The next answer has a new process, not `codex exec`.
    expect((await s.say([them("Ana: hi")])).final).toMatchObject({ type: "done", text: "answer 1" });
    expect(s.starts().map((l) => l.start)).toEqual(["app-server", "app-server"]);
  });

test.if(posix)("what it says about its work before the answer isn't said", async () => {
  const s = setup();
  expect((await s.say([them("Ana: hi")], "ASIDE")).words).toBe("answer 1");
});

for (const [mode, joining] of [
  // The next one to join may find it well: only answers don't wait for it.
  ["no_app", ["app-server"]],
  ["open", []],
] as const)
  test.if(posix)(
    `a Codex that can't (${mode}): the same answer comes from codex exec, and the next doesn't wait for it`,
    async () => {
      const s = setup(mode);
      const out = await s.say([them("Ana: hi")]);
      expect(out.final).toMatchObject({ type: "done", text: "answer by exec", timings: { warm: false, cold: "exec" } });
      expect(out.words).toBe("answer by exec");
      expect(out.frames.filter((f) => f.type === "brain.done")).toHaveLength(1);
      expect((await s.say([them("Ana: hi")])).final).toMatchObject({ type: "done" });
      expect(await s.warm()).toEqual({ open: false, started: false });
      expect(s.starts().map((l) => l.start)).toEqual(["app-server", "exec", "exec", ...joining]);
      expect(s.starts()[1]?.args).toContain("--ignore-user-config");
      expect(readdirSync(s.voiceRoot)).toEqual([]);
    },
  );

test.if(posix)(
  "no answer to the handshake falls back too, in the time an answer has",
  async () => {
    const s = setup("mute");
    expect((await s.say([them("Ana: hi")])).final).toMatchObject({ type: "done", text: "answer by exec" });
  },
  15_000,
);

test.if(posix)(
  "slow to start at the join: it opens all the same, and answers from there, whoever spoke meanwhile too",
  async () => {
    const s = setup("slow_first");
    const warm = s.warm();
    await waitFor(() => s.starts().length === 1);
    const first = s.say([them("Ana: hi")]);
    expect(await warm).toEqual({ open: true, started: true });
    expect((await first).final).toMatchObject({ text: "answer 1", timings: { warm: true } });
    expect(s.starts().map((l) => l.start)).toEqual(["app-server"]);
  },
  15_000,
);

test.if(posix)("a start that failed at the join says nothing of the next: the first answer opens one", async () => {
  const s = setup("exits_first");
  expect(await s.warm()).toEqual({ open: false, started: false });
  expect((await s.say([them("Ana: hi")])).final).toMatchObject({ type: "done", text: "answer 1" });
  expect(s.starts().map((l) => l.start)).toEqual(["app-server", "app-server"]);
});

test.if(posix)(
  "after a start that failed an answer, who answers next still opens one, and so do answers then",
  async () => {
    const s = setup("exits_first");
    expect((await s.say([them("Ana: hi")])).final).toMatchObject({ text: "answer by exec" });
    const who = await s.say([], "Who answers?", { session: 2, voice: { yields: true } });
    expect(who.final).toMatchObject({ type: "done", text: "answer 1" });
    expect((await s.say([them("Ana: hi")])).final).toMatchObject({ text: "answer 1" });
    expect(s.starts().map((l) => l.start)).toEqual(["app-server", "exec", "app-server", "app-server"]);
  },
);

test.if(posix)("one still starting holds its sign-in, and is closed at once as the runner stops", async () => {
  const s = setup("mute");
  const warm = s.warm();
  await waitFor(() => s.starts().length === 1);
  expect(withVoice(undefined, s.v, "codex")?.holds(ACCOUNT)).toBe(true);
  const stopped = Date.now();
  s.v.close();
  expect(await warm).toEqual({ open: false, started: false });
  await waitFor(() => !alive(s.starts()[0]?.pid));
  // Not after the 25 s a start at the join may take.
  expect(Date.now() - stopped).toBeLessThan(10_000);
});

const PROXY = "https://proxy.example.com/v1";
for (const [file, text, by] of [
  ["rules/default.rules", 'prefix_rule(pattern=["ls"], decision="allow")', "exec"],
  // An endpoint, in every way TOML has to write its key.
  ["config.toml", `openai_base_url = "${PROXY}"`, "exec"],
  ["config.toml", `"openai_base_url" = "${PROXY}"`, "exec"],
  ["config.toml", `'chatgpt_base_url' = "${PROXY}"`, "exec"],
  ["config.toml", `"chatgpt\\u005fbase_url" = "${PROXY}"`, "exec"],
  ["config.toml", `profile = "a"\nprofiles.a.chatgpt_base_url = "${PROXY}"`, "exec"],
  ["config.toml", `profile = "a"\nprofiles = { a = { "chatgpt_base_url" = "${PROXY}" } }`, "exec"],
  // One that can't be read could hold one.
  ["config.toml", "model = ", "exec"],
  [
    "config.toml",
    `# chatgpt_base_url = "x"\nmodel = "gpt-fake"\nnotes = "\\"chatgpt_base_url\\": 1"\n[projects."C:\\\\Users\\\\a"]\ntrust_level = "trusted"`,
    "app-server",
  ],
] as const)
  test.if(posix)(`a home with ${file} (${text.split("\n").at(-1)?.slice(0, 60)}): ${by}`, async () => {
    const s = setup();
    mkdirSync(path.dirname(path.join(s.account, file)), { recursive: true });
    writeFileSync(path.join(s.account, file), text);
    expect((await s.say([them("Ana: hi")])).final).toMatchObject({ type: "done" });
    expect(s.starts().map((l) => l.start)).toEqual([by]);
  });

test.if(posix)("who answers next is never asked of a Codex that starts for it", async () => {
  const s = setup("no_app");
  const ask = s.say([], "Who answers?", { voice: { yields: true } });
  expect(await ask.catch((err) => err)).toBeInstanceOf(StartsEach);
  expect(s.starts().map((l) => l.start)).toEqual(["app-server"]);
});

test.if(posix)("dead before a word: a new process answers once with the whole call, then codex exec does", async () => {
  const s = setup();
  const hi = [them("Ana: hi")];
  await s.say(hi);
  const out = await s.say([...hi, me("answer 1"), them("Ana: go")], "CRASH");
  expect(out.final).toMatchObject({ type: "done", text: "answer by exec" });
  expect(s.reads().at(-1)).toContain("Ana: hi\nYou: answer 1\nAna: go");
  // One that dies at each answer isn't opened for the next ones.
  await s.say([...hi, me("answer 1"), them("Ana: go on")], "CRASH");
  expect(s.starts().map((l) => l.start)).toEqual(["app-server", "app-server", "exec", "exec"]);
});

test.if(posix)(`after ${VOICE_ANSWERS} answers, or a conversation grown big, another process takes over`, async () => {
  const s = setup();
  const call = [them("Ana: 0")];
  for (let i = 1; i <= VOICE_ANSWERS; i++) {
    expect((await s.say(call)).final).toMatchObject({ type: "done", text: `answer ${i}` });
    call.push(me(`answer ${i}`), them(`Ana: ${i}`));
  }
  // Open before anyone asks for it.
  await waitFor(() => s.lines().filter((l) => l.thread).length === 2);
  expect((await s.say(call)).final).toMatchObject({ text: "answer 1", timings: { warm: true } });
  await waitFor(() => !alive(s.starts()[0]?.pid));
  await s.say([...call, them("Ana: more")], "BIG");
  await waitFor(() => s.starts().length === 3);
});

test.if(posix)(
  "a refused model says so on the open process; with none named, the one Codex chose is counted",
  async () => {
    const s = setup();
    expect((await s.say([them("Ana: hi")], "GONE")).final).toMatchObject({
      type: "error",
      code: "codex_failed",
      message: expect.stringContaining("model is not supported"),
    });
    const out = await s.say([them("Ana: hi")], "Answer.", { model: null });
    expect(out.used).toMatchObject([{ model: "gpt-fake-default" }]);
  },
);

test.if(posix)("a picture goes in the message itself, and only when it changed", async () => {
  const s = setup();
  const pictures = [{ name: "Ana's screen now", mediaType: "image/png" as const, data: "aaaa" }];
  await s.say([them("Ana: look")], "Answer Ana.", { voice: { pictures } });
  await s.say([them("Ana: look"), them("Ana: again")], "Answer Ana.", { voice: { pictures } });
  const contents = s.lines().flatMap((l) => (l.content ? [l.content] : []));
  expect(contents[0]).toMatchObject([
    { type: "text", text: "Ana's screen now:" },
    { type: "image", url: "data:image/png;base64,aaaa" },
    { type: "text" },
  ]);
  expect(contents[1]?.map((c) => c.type)).toEqual(["text"]);
});

test.if(posix)(
  "three processes per agent, its own sign-in's routes stay out, and a left account closes it",
  async () => {
    const s = setup();
    const holder = withVoice(undefined, s.v, "codex");
    await Promise.all([1, 2, 3, 4].map((session) => s.warm(undefined, session)));
    expect(s.starts().filter((l) => alive(l.pid)).length).toBeLessThanOrEqual(3);
    expect(holder?.holds(ACCOUNT)).toBe(true);
    // Claude Code's routes don't wait for a Codex.
    expect(withVoice(undefined, s.v)?.holds(ACCOUNT)).toBe(false);
    s.v.keepAccount(null, [], AGENT.id);
    await waitFor(() => s.starts().every((l) => !alive(l.pid)));
    expect(holder?.holds(ACCOUNT)).toBe(false);
  },
);
