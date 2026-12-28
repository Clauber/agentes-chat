import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type CodexBrainEvent, CodexThreads, codexChatBreach, runCodexTurn } from "../../runner/brain-codex";
import {
  codexSessionFile,
  endedBareCall,
  ourBareCalls,
  refusedIn,
  saysCodeClosed,
  startedCodeCall,
} from "../../runner/codex-refused";
import { CODEX_MCP_SERVER } from "../../runner/mcp";
import { removeDirs, tempDir } from "./helpers";

const dirs: string[] = [];
afterEach(() => removeDirs(dirs));

const posix = process.platform !== "win32";
const RUN = "0193aaaa-0000-7000-8000-0000000000a1";
const SESSION = "0193cccc-0000-7000-8000-000000000001";
const THREAD = "01a1463b-6712-7b53-9f12-2499fb614d2d";
const OURS = `mcp__${CODEX_MCP_SERVER}`;

/** What `codex exec --json` prints (0.180.0). */
const bare = (tool: string, type = "item.completed") => ({ type, item: { id: "item_1", type: "tool_call", tool } });
const says = (text: string) => ({ type: "item.completed", item: { id: "item_2", type: "agent_message", text } });
const thinks = (text: string) => ({ type: "item.completed", item: { id: "item_3", type: "reasoning", text } });

/** What its session file keeps of a call and of its answer (0.172.0 and 0.180.0 write the same). */
const call = (id: string, name: string, more: object = {}) => ({
  type: "response_item",
  payload: { type: "function_call", name, arguments: "{}", call_id: id, ...more },
});
const answer = (id: string, output: unknown, type = "function_call_output") => ({
  type: "response_item",
  payload: { type, call_id: id, output },
});
const refusal = (id: string, name: string) => [call(id, name), answer(id, `unsupported call: ${name}`)];
/** What a turn of a Codex that can't run code opens with, and how it then answers `exec` and `wait` (0.180.0). */
const warning = (message: string) => ({ type: "item.completed", item: { id: "item_0", type: "error", message } });
const NO_CODE =
  "Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable `features.code_mode_host` and install `codex-code-mode-host`.";
const noCode = warning(NO_CODE);
const CLOSED = "code-mode host is disabled";
const script = (id: string, more: object = {}) => call(id, "exec", { type: "custom_tool_call", ...more });
const scriptAnswer = (id: string, output: unknown) => answer(id, output, "custom_tool_call_output");
const closed = (id: string, more: object = {}) => [script(id, more), scriptAnswer(id, CLOSED)];
/** A script that ran: its output is a list, whatever it printed. */
const ran = (id: string) => [
  script(id),
  scriptAnswer(id, [
    { type: "input_text", text: "Script completed\nWall time 0.0 seconds\nOutput:\n" },
    { type: "input_text", text: CLOSED },
  ]),
];
const at = (time: number, records: object[]) =>
  records.map((r) => JSON.stringify({ timestamp: new Date(time).toISOString(), ...r })).join("\n");

/** One thing the fake Codex does, in order: print an event, write its session's records, wait. */
type Step = { print: object } | { keep: object[]; ago?: number } | { wait: number };

/** A chat turn on a fake Codex that takes `steps`, says "pong" and ends. `finished`: it got to its end, never killed. */
async function chatTurn(steps: Step[], more: { tools?: string; spoken?: boolean; resumed?: boolean } = {}) {
  const root = tempDir("codex-refused-");
  dirs.push(root);
  const home = path.join(root, "home");
  const day = path.join(home, "sessions", "2026", "12", "25");
  mkdirSync(day, { recursive: true });
  const finished = path.join(root, "finished");
  const all: Step[] = [
    { print: { type: "thread.started", thread_id: THREAD } },
    ...steps,
    { print: says("pong") },
    { print: { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } } },
  ];
  const script = path.join(root, "codex.mjs");
  writeFileSync(
    script,
    `import { appendFileSync, writeFileSync } from "node:fs";
const file = ${JSON.stringify(path.join(day, `rollout-2026-12-25T01-34-03-${THREAD}.jsonl`))};
for (const step of ${JSON.stringify(all)}) {
  if (step.print) process.stdout.write(JSON.stringify(step.print) + "\\n");
  if (step.wait) await new Promise((resolve) => setTimeout(resolve, step.wait));
  const timestamp = new Date(Date.now() - (step.ago ?? 0)).toISOString();
  for (const record of step.keep ?? []) appendFileSync(file, JSON.stringify({ timestamp, ...record }) + "\\n");
}
writeFileSync(${JSON.stringify(finished)}, "");
`,
  );
  const bin = path.join(root, "codex");
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}"\n`);
  chmodSync(bin, 0o755);
  const spoken = { dir: root, cwd: root, pictures: [] };
  const events: CodexBrainEvent[] = [];
  const threads = new CodexThreads(path.join(root, "threads.json"));
  if (more.resumed) threads.set(SESSION, THREAD);
  await runCodexTurn(
    {
      runId: RUN,
      sessionId: SESSION,
      cwd: root,
      system: "",
      prompt: "hi",
      mcp: { token: "t", tools: more.tools ?? "echo search" },
      chat: true,
      ...(more.spoken ? { spoken } : {}),
    },
    {
      threads,
      usage: new CodexThreads(path.join(root, "usage.json")),
      workDir: path.join(root, "turn"),
      emit: (e) => events.push(e),
      signal: new AbortController().signal,
      env: { CODEX_HOME: home },
      bin,
      codexVersion: () => "codex-cli 0.180.0",
    },
  );
  return { events, end: events.at(-1), finished: existsSync(finished) };
}
/** Long enough for a kill to land first. */
const LONG: Step = { wait: 3000 };
const goesOn = { type: "done", text: "pong" };
const stops = { type: "error", code: "tools_not_locked" };

test.skipIf(!posix)("our bridge's tool that never ran doesn't end the turn", async () => {
  const { end, finished } = await chatTurn([{ print: bare(`${OURS}echo`) }, { print: bare(`${OURS}search`) }]);
  expect(end).toMatchObject(goesOn);
  expect(finished).toBe(true);
});

test.skipIf(!posix)("a tool Codex doesn't have, refused in its session file, doesn't end the turn", async () => {
  const { end } = await chatTurn([
    { keep: refusal("call_1", "view_image") },
    { print: bare("view_image") },
    // A tool of ours this run doesn't have: its namespace is a field of its own there.
    { keep: [call("call_2", "nope", { namespace: OURS }), answer("call_2", `unsupported call: ${OURS}nope`)] },
    { print: bare(`${OURS}nope`) },
    // The same tool again: this call needs its own refusal.
    { keep: refusal("call_3", "view_image") },
    { print: bare("view_image") },
  ]);
  expect(end).toMatchObject(goesOn);
});

/** A resource tool's call with no server named, and its item: Codex's own name for every server it has. */
const listing = (tool: string, type = "item.started", server = "codex") => ({
  type,
  item: { id: "item_4", type: "mcp_tool_call", server, tool, arguments: {} },
});

test.skipIf(!posix)("listing resources, and a resource call Codex refused, don't end the turn", async () => {
  const { end } = await chatTurn([
    { print: listing("list_mcp_resources") },
    { keep: [call("call_1", "list_mcp_resources"), answer("call_1", '{"resources":[]}')] },
    { print: listing("list_mcp_resources", "item.completed") },
    { print: listing("list_mcp_resource_templates") },
    // A server it doesn't have, after a call of the same name that ran.
    {
      keep: [
        call("call_2", "list_mcp_resources"),
        answer("call_2", "unknown MCP server 'other' for the selected environment"),
      ],
    },
    { print: bare("list_mcp_resources") },
    { keep: [call("call_3", "read_mcp_resource"), answer("call_3", "server must be provided")] },
    { print: bare("read_mcp_resource") },
  ]);
  expect(end).toMatchObject(goesOn);
});

test.skipIf(!posix)(
  "a refusal written a little after its event is still found, and what came after it keeps its order",
  async () => {
    const { events, end } = await chatTurn([
      { print: bare("sleep") },
      { print: thinks("**One**") },
      { print: thinks("**Two**") },
      { wait: 60 },
      { keep: refusal("call_1", "sleep") },
    ]);
    expect(end).toMatchObject(goesOn);
    const text = JSON.stringify(events);
    expect(text.indexOf("One")).toBeGreaterThan(-1);
    expect(text.indexOf("Two")).toBeGreaterThan(text.indexOf("One"));
  },
);

test.skipIf(!posix)(
  "everything of Codex's own still ends the turn, and nothing after it is passed on",
  async () => {
    const cases: Record<string, Step[]> = {
      "a command": [{ print: { type: "item.started", item: { id: "i", type: "command_execution", command: "id" } } }],
      "`exec` starting, whatever its file says": [
        { keep: refusal("call_1", "exec") },
        { print: bare("exec", "item.started") },
      ],
      "a tool that ran": [
        { keep: [call("call_1", "sleep"), answer("call_1", "Slept for 10 ms")] },
        { print: bare("sleep") },
      ],
      "a resource read that ran with no item of its own": [
        { keep: [call("call_1", "read_mcp_resource"), answer("call_1", '{"server":"other","contents":[]}')] },
        { print: bare("read_mcp_resource") },
      ],
      "a read of another server's resource": [{ print: listing("read_mcp_resource", "item.started", "other") }],
      "a listing of another server's resources": [{ print: listing("list_mcp_resources", "item.started", "other") }],
      "a read that names no server of ours": [{ print: listing("read_mcp_resource") }],
      "a resource refusal's words for another tool": [
        { keep: [call("call_1", "sleep"), answer("call_1", "server must be provided")] },
        { print: bare("sleep") },
      ],
      "a tool that ran, then was refused": [
        { keep: [call("call_1", "sleep"), answer("call_1", "Slept for 10 ms"), ...refusal("call_2", "sleep")] },
        { print: bare("sleep") },
      ],
      "a refusal in other words": [
        { keep: [call("call_1", "sleep"), answer("call_1", "sleep is unavailable in Default mode")] },
        { print: bare("sleep") },
      ],
      "nothing in its file": [{ print: bare("sleep") }],
      "another tool's refusal": [{ keep: refusal("call_1", "view_image") }, { print: bare("sleep") }],
      "a refusal from an earlier turn": [{ keep: refusal("call_1", "sleep"), ago: 60_000 }, { print: bare("sleep") }],
      "two calls, one refusal": [
        { keep: refusal("call_1", "sleep") },
        { print: bare("sleep") },
        { print: bare("sleep") },
      ],
      "a command after a refusal": [
        { keep: refusal("call_1", "sleep") },
        { print: bare("sleep") },
        { print: { type: "item.started", item: { id: "i", type: "command_execution", command: "id" } } },
      ],
    };
    await Promise.all(
      Object.entries(cases).map(async ([name, steps]) => {
        const { events, end, finished } = await chatTurn([...steps, { print: thinks("**After it**") }, LONG]);
        expect(end, name).toMatchObject(stops);
        expect(finished, name).toBe(false);
        expect(JSON.stringify(events), name).not.toContain("After it");
      }),
    );
  },
  15_000,
);

test.skipIf(!posix)(
  "no outside tool passes for ours by its name",
  async () => {
    const cases: Record<string, Step[]> = {
      // Its calls that run have an item of their own, with the server's name.
      "a server whose name starts with ours": [
        {
          print: {
            type: "item.started",
            item: { id: "i", type: "mcp_tool_call", server: `${CODEX_MCP_SERVER}2`, tool: "echo" },
          },
        },
      ],
      // Codex joins "…agentes" + "echo" and "…agentese" + "cho" alike, but this item says whose it is.
      "a server and a tool that join into one of our names": [
        {
          print: {
            type: "item.started",
            item: { id: "i", type: "mcp_tool_call", server: `${CODEX_MCP_SERVER}e`, tool: "cho" },
          },
        },
      ],
      "a name that starts with our prefix": [{ print: bare(`${OURS}2echo`) }],
      "one of our names with more after it": [{ print: bare(`${OURS}echo2`) }],
      "one of our names alone": [{ print: bare("echo") }],
      "our prefix alone": [{ print: bare(OURS) }],
      "a tool of ours this run doesn't have": [{ print: bare(`${OURS}run_code`) }],
    };
    await Promise.all(
      Object.entries(cases).map(async ([name, steps]) => {
        const { end, finished } = await chatTurn([...steps, LONG]);
        expect(end, name).toMatchObject(stops);
        expect(finished, name).toBe(false);
      }),
    );
    // With no tools, no name is ours.
    expect((await chatTurn([{ print: bare(OURS) }, LONG], { tools: "" })).end).toMatchObject(stops);
  },
  15_000,
);

/** A bare call to `exec` as Codex reports it: it starts, and ends. */
const execEvents: Step[] = [{ print: bare("exec", "item.started") }, { print: bare("exec") }];

test.skipIf(!posix)("`exec` and `wait` refused for want of a code host don't end a new thread's turn", async () => {
  const { end, finished } = await chatTurn([
    { print: noCode },
    { keep: closed("call_1") },
    ...execEvents,
    // Codex's own namespace for its code tools.
    { keep: closed("call_2", { namespace: "functions" }) },
    ...execEvents,
    // `wait` only reports its end, and the answer may be written after it.
    { print: bare("wait") },
    { wait: 60 },
    { keep: [call("call_3", "wait"), answer("call_3", CLOSED)] },
  ]);
  expect(end).toMatchObject(goesOn);
  expect(finished).toBe(true);
});

test.skipIf(!posix)("a resumed thread's turn goes on after a refused `exec` too", async () => {
  const earlier: Step = { keep: closed("call_0"), ago: 60_000 };
  // 0.180.0 reports no item for the call on a resumed thread.
  const silent = await chatTurn([{ print: noCode }, earlier, { keep: closed("call_1") }], { resumed: true });
  expect(silent.end).toMatchObject(goesOn);
  const reported = await chatTurn([{ print: noCode }, earlier, { keep: closed("call_1") }, ...execEvents], {
    resumed: true,
  });
  expect(reported.end).toMatchObject(goesOn);
  // An earlier turn's answer is not this call's.
  const unanswered = await chatTurn([{ print: noCode }, earlier, ...execEvents, LONG], { resumed: true });
  expect(unanswered.end).toMatchObject(stops);
});

test.skipIf(!posix)("an `exec` let through whose end never comes doesn't pass for done", async () => {
  const started: Step = { print: bare("exec", "item.started") };
  const alone = await chatTurn([{ print: noCode }, started]);
  expect(alone.end).toMatchObject(stops);
  expect(alone.finished).toBe(true);
  // Another call's end doesn't close it.
  const other = { type: "item.completed", item: { id: "item_9", type: "tool_call", tool: "exec" } };
  const two = await chatTurn([{ print: noCode }, started, { keep: closed("call_1") }, { print: other }]);
  expect(two.end).toMatchObject(stops);
  // A turn that failed says why it did.
  const failed = await chatTurn([
    { print: noCode },
    started,
    { print: { type: "turn.failed", error: { message: "The model is overloaded." } } },
  ]);
  expect(failed.end).toMatchObject({ type: "error" });
  expect(failed.end).not.toMatchObject(stops);
});

test.skipIf(!posix)(
  "an `exec` that may run still ends the turn",
  async () => {
    const cases: Record<string, Step[]> = {
      // A running script can write the refusal's sentence itself (`notify`): without the warning it proves nothing.
      "no warning, and the sentence in its file": [{ keep: closed("call_1") }, { print: bare("exec", "item.started") }],
      "another warning": [
        { print: warning("Code Mode is experimental.") },
        { keep: closed("call_1") },
        { print: bare("exec", "item.started") },
      ],
      "the warning's words from the model": [
        { print: says(NO_CODE) },
        { keep: closed("call_1") },
        { print: bare("exec", "item.started") },
      ],
      "a warning, and a script's output": [{ print: noCode }, { keep: ran("call_1") }, ...execEvents],
      "a warning, and nothing in its file": [{ print: noCode }, ...execEvents],
      "a warning, and another tool starting": [{ print: noCode }, { print: bare("sleep", "item.started") }],
      "a warning, and a command": [
        { print: noCode },
        { print: { type: "item.started", item: { id: "i", type: "command_execution", command: "id" } } },
      ],
    };
    await Promise.all(
      Object.entries(cases).map(async ([name, steps]) => {
        const { events, end, finished } = await chatTurn([...steps, { print: thinks("**After it**") }, LONG]);
        expect(end, name).toMatchObject(stops);
        expect(finished, name).toBe(false);
        expect(JSON.stringify(events), name).not.toContain("After it");
      }),
    );
  },
  15_000,
);

test("only Codex's own warning closes code, and only for its code tools", () => {
  expect(saysCodeClosed(noCode)).toBe(true);
  expect(saysCodeClosed(says(NO_CODE))).toBe(false);
  expect(saysCodeClosed({ ...noCode, type: "item.started" })).toBe(false);
  expect(saysCodeClosed(warning(`Note: ${NO_CODE}`))).toBe(false);
  expect(saysCodeClosed({ type: "item.completed" })).toBe(false);
  expect(startedCodeCall(bare("exec", "item.started"))).toBe(true);
  expect(startedCodeCall(bare("wait", "item.started"))).toBe(true);
  expect(startedCodeCall(bare("exec"))).toBe(false);
  expect(startedCodeCall(bare("sleep", "item.started"))).toBe(false);
  expect(startedCodeCall({ type: "item.started", item: { type: "command_execution", tool: "exec" } })).toBe(false);

  const now = Date.parse("2026-12-25T01:34:00Z");
  const said = (records: object[], tool: string, codeClosed: boolean) =>
    refusedIn(at(now, records), tool, now, 1, codeClosed);
  expect(said(closed("a"), "exec", true)).toBe(true);
  expect(said(closed("a"), "exec", false)).toBe(false);
  expect(said(closed("a", { namespace: "functions" }), "exec", true)).toBe(true);
  expect(said(closed("a", { namespace: OURS }), "exec", true)).toBeNull();
  expect(said(ran("a"), "exec", true)).toBe(false);
  expect(said([script("a"), scriptAnswer("a", `${CLOSED}\nmore`)], "exec", true)).toBe(false);
  expect(said([call("a", "sleep"), answer("a", CLOSED)], "sleep", true)).toBe(false);
});

test.skipIf(!posix)("a spoken turn, with no bridge and no session file, ends at any call", async () => {
  const steps: Step[] = [{ keep: refusal("call_1", "sleep") }, { print: bare("sleep") }, LONG];
  expect((await chatTurn(steps, { spoken: true })).end).toMatchObject(stops);
  expect((await chatTurn([{ print: bare(`${OURS}echo`) }, LONG], { spoken: true })).end).toMatchObject(stops);
  expect((await chatTurn([{ print: noCode }, ...execEvents, LONG], { spoken: true })).end).toMatchObject(stops);
});

test("only a call that is over is looked at, and only our whole names are ours", () => {
  expect(endedBareCall(bare("sleep"))).toBe("sleep");
  expect(endedBareCall(bare("exec", "item.started"))).toBeNull();
  expect(endedBareCall(bare("exec", "item.updated"))).toBeNull();
  expect(endedBareCall(bare(""))).toBeNull();
  expect(endedBareCall({ type: "item.completed", item: { type: "tool_call" } })).toBeNull();
  expect(endedBareCall({ type: "item.completed", item: { type: "command_execution", tool: "sleep" } })).toBeNull();
  expect(endedBareCall({ type: "item.completed" })).toBeNull();
  expect([...ourBareCalls("echo  run_code")]).toEqual([`${OURS}echo`, `${OURS}run_code`]);
  expect([...ourBareCalls()]).toEqual([]);
  // Each of them is still a breach by itself: what goes on is decided call by call.
  expect(codexChatBreach(bare(`${OURS}echo`))).not.toBeNull();
});

test("a session file's proof: one refusal per call, in this turn, and no other answer", () => {
  const now = Date.parse("2026-12-25T01:34:00Z");
  const said = (records: object[], tool = "sleep", count = 1) => refusedIn(at(now, records), tool, now, count);
  expect(said(refusal("a", "sleep"))).toBe(true);
  expect(said(refusal("a", "sleep"), "sleep", 2)).toBeNull();
  expect(said([...refusal("a", "sleep"), ...refusal("b", "sleep")], "sleep", 2)).toBe(true);
  expect(said([call("a", "sleep")])).toBeNull();
  expect(said([])).toBeNull();
  // A script Codex doesn't take has its own sentence, and its own kind of answer.
  const script = { ...call("a", "exec", { type: "custom_tool_call" }) };
  expect(said([script, answer("a", "unsupported custom tool call: exec", "custom_tool_call_output")], "exec")).toBe(
    true,
  );
  expect(said([script, answer("a", "unsupported call: exec", "custom_tool_call_output")], "exec")).toBe(false);
  // The sentence has to be the whole answer, about this tool, as Codex's own text.
  expect(said([call("a", "sleep"), answer("a", "unsupported call: sleep\nmore")])).toBe(false);
  expect(said([call("a", "sleep"), answer("a", "unsupported call: view_image")])).toBe(false);
  expect(said([call("a", "sleep"), answer("a", [{ type: "input_text", text: "unsupported call: sleep" }])])).toBe(
    false,
  );
  // Codex's tools for MCP resources refuse in words of their own, whatever the model named the server.
  const read = (output: string) => said([call("a", "read_mcp_resource"), answer("a", output)], "read_mcp_resource");
  expect(read("unknown MCP server 'a'\nb' for the selected environment")).toBe(true);
  expect(read("failed to parse function arguments: missing field `server`")).toBe(true);
  expect(read("uri must be provided")).toBe(true);
  // One that ran has its own item: it neither proves a bare call nor denies it.
  expect(read('{"server":"other","contents":[]}')).toBeNull();
  expect(read("resources/read failed: unknown MCP server 'x' for the selected environment")).toBeNull();
  expect(said([call("a", "sleep"), answer("a", "server must be provided")])).toBe(false);
  // An answer to a call the file doesn't show, words that only look like a record, a line cut in the middle.
  expect(said([answer("a", "unsupported call: sleep")])).toBeNull();
  const words = { type: "message", role: "assistant", content: at(now, refusal("a", "sleep")) };
  expect(said([{ type: "response_item", payload: words }])).toBeNull();
  const half = at(now, refusal("a", "sleep")).slice(0, -5);
  expect(refusedIn(half, "sleep", now, 1)).toBeNull();
  // From before this turn, or with no time.
  expect(refusedIn(at(now - 1, refusal("a", "sleep")), "sleep", now, 1)).toBeNull();
  expect(
    refusedIn(
      refusal("a", "sleep")
        .map((r) => JSON.stringify(r))
        .join("\n"),
      "sleep",
      now,
      1,
    ),
  ).toBeNull();
});

test("a thread's session file is found by its whole id, in whichever day it began", () => {
  const home = tempDir("codex-refused-home-");
  dirs.push(home);
  expect(codexSessionFile(home, THREAD)).toBeNull();
  const old = path.join(home, "sessions", "2025", "11", "30");
  const today = path.join(home, "sessions", "2026", "12", "25");
  for (const dir of [old, today]) mkdirSync(dir, { recursive: true });
  const file = path.join(old, `rollout-2025-11-30T10-00-00-${THREAD}.jsonl`);
  writeFileSync(file, "");
  writeFileSync(path.join(today, `rollout-2026-12-25T10-00-00-${THREAD.replace(/d$/, "e")}.jsonl`), "");
  expect(codexSessionFile(home, THREAD)).toBe(file);
  expect(codexSessionFile(home, THREAD.slice(1))).toBeNull();
  expect(codexSessionFile(home, "../../../etc/passwd")).toBeNull();
});
