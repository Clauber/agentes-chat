// The fake `codex` where it speaks in a call: `app-server` as codex-cli 0.180.0 answers our requests, and `exec --json`
// for the fallback. Each start, each message it reads and the runner's answers to its own requests go to
// $FAKE_CODEX_LOG (JSON lines). $FAKE_CODEX_VOICE: "no_app" (`app-server` exits at once), "mute" (it never answers the
// handshake), "open" (an older one: its thread isn't isolated), "slow_first" and "exits_first" (its first `app-server`
// answers after 6 s, or exits at once, and the others are well).
// The message's <now> drives it: "SLOW" streams a word every 80 ms until interrupted; "DEAF" never stops for an
// interrupt; "TOOL" starts a tool midway, "ASK" asks to approve a command, and both go on speaking; "ASIDE" says what it
// is about to do first; "CRASH" dies before a word; "GONE" is refused its model; "BIG" says its conversation grew by
// 30,000 tokens.
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const mode = process.env.FAKE_CODEX_VOICE;
const first = mode?.endsWith("_first") && !startedBefore();
function startedBefore() {
  try {
    return readFileSync(process.env.FAKE_CODEX_LOG, "utf8").includes('"start"');
  } catch {
    return false;
  }
}
const log = (o) => {
  if (process.env.FAKE_CODEX_LOG)
    appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ pid: process.pid, ...o })}\n`);
};
log({
  start: args[0],
  args,
  cwd: process.cwd(),
  codexHome: process.env.CODEX_HOME ?? null,
  apiKey: process.env.OPENAI_API_KEY ?? null,
  token: process.env.AGENTES_MCP_TOKEN ?? null,
});
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (args[0] === "exec") {
  for await (const _ of process.stdin);
  send({ type: "thread.started", thread_id: "01a2c0de-0000-7000-8000-000000000001" });
  send({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: "answer by exec" } });
  send({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 } });
  process.exit(0);
}
if (args[0] !== "app-server" || mode === "no_app" || (first && mode === "exits_first")) process.exit(2);
if (first) await sleep(6_000);

const threadId = "01a2c0de-0000-7000-8000-000000000002";
let model = "";
let answered = 0;
let active = null;
const total = { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
let last = { ...total };
const note = (method, params) => send({ method, params: { threadId, turnId: active?.id, ...params } });
const usage = () => note("thread/tokenUsage/updated", { tokenUsage: { total: { ...total }, last } });

async function answer(turn, order) {
  const n = ++answered;
  const id = `m${n}`;
  const end = (status, error = null) => {
    active = null;
    note("turn/completed", { turn: { id: turn.id, status, error } });
  };
  const words = async (list, everyMs) => {
    let text = "";
    note("item/started", { item: { type: "agentMessage", id, text: "", phase: "final_answer" } });
    for (const w of list) {
      if (turn.stopped && !order.includes("DEAF")) return null;
      const delta = text ? ` ${w}` : w;
      text += delta;
      note("item/agentMessage/delta", { itemId: id, delta });
      if (everyMs) await sleep(everyMs);
    }
    return text;
  };
  await sleep(5);
  if (order.includes("CRASH")) process.exit(3);
  if (order.includes("GONE")) {
    const message = `The '${model}' model is not supported when using Codex with a ChatGPT account.`;
    return end("failed", { message, codexErrorInfo: "modelNotFound", additionalDetails: null });
  }
  if (order.includes("ASIDE")) {
    const aside = { type: "agentMessage", id: "aside", text: "Let me think.", phase: "commentary" };
    note("item/started", { item: { ...aside, text: "" } });
    note("item/agentMessage/delta", { itemId: "aside", delta: aside.text });
    note("item/completed", { item: aside });
  }
  if (order.includes("TOOL")) note("item/started", { item: { type: "commandExecution", id: "c1", command: "ls" } });
  if (order.includes("ASK")) {
    send({ id: "srv-1", method: "item/commandExecution/requestApproval", params: { threadId, itemId: "c1" } });
    await sleep(1);
  }
  const slow = order.includes("SLOW") || order.includes("DEAF");
  const text = await words(
    slow ? "one two three four five six seven eight nine ten".split(" ") : ["answer", String(n)],
    slow ? 80 : 0,
  );
  if (order.includes("DEAF")) await sleep(60_000);
  if (text === null) {
    // What a cut one used is never said: the totals of the turn before come again.
    if (total.totalTokens) usage();
    return end("interrupted");
  }
  const input = 1000 * n + (order.includes("BIG") ? 30_000 : 0);
  last = {
    totalTokens: input + 2,
    inputTokens: input,
    cachedInputTokens: 900,
    cacheWriteInputTokens: 0,
    outputTokens: 2,
  };
  for (const k of Object.keys(total)) total[k] += last[k];
  note("item/completed", { item: { type: "agentMessage", id, text, phase: "final_answer" } });
  usage();
  end("completed");
}

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  if (!method) return log({ answer: { id, ...(result ? { result } : { error }) } });
  if (id === undefined || mode === "mute") return;
  const ok = (r) => send({ id, result: r });
  if (method === "initialize") return ok({ userAgent: "fake/0.180.0" });
  if (method === "thread/start") {
    log({ thread: params });
    model = params.model ?? "gpt-fake-default";
    return ok({ thread: { id: threadId }, model, ...(mode === "open" ? {} : { isolatedDynamicTools: true }) });
  }
  if (method === "turn/start") {
    log({ content: params.input, effort: params.effort });
    active = { id: `t${answered + 1}`, stopped: false };
    ok({ turn: { id: active.id, status: "inProgress" } });
    note("turn/started", { turn: { id: active.id, status: "inProgress" } });
    note("item/started", { item: { type: "userMessage", id: "u", content: params.input } });
    note("item/completed", { item: { type: "userMessage", id: "u", content: params.input } });
    const text = params.input.map((p) => p.text ?? "").join("\n");
    return void answer(active, text.slice(text.lastIndexOf("<now>")));
  }
  if (method === "turn/interrupt") {
    if (active) active.stopped = true;
    return ok({});
  }
  send({ id, error: { code: -32601, message: `unknown method ${method}` } });
});
input.on("close", () => process.exit(0));
