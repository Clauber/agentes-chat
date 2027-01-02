/**
 * A stand-in for the language model Hermes calls: an OpenAI-compatible endpoint with no intelligence. Everything it
 * says comes from the request it got (the system prompt Hermes built from the profile, the conversation's history, a
 * tool's result), so an answer shows what really reached the model and nothing else.
 */
interface Call {
  id: string;
  function: { name: string; arguments: string };
}
interface Message {
  role: string;
  content: unknown;
  tool_calls?: Call[];
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((p) => String((p as { text?: unknown }).text ?? "")).join("\n")
      : "";

/** Requests for a text or an answer, and what it says: the text, and nothing about itself. */
export const TEXTS: [asked: string, says: string][] = [
  ["draft a note telling the crew that all invoices are paid", "Dear crew, all invoices are paid. See you on Friday."],
  ["launch post for our new site, short", "Our new site is finished! Come and have a look."],
  [
    "an apology to a guest who got the wrong ticket",
    "We're sorry. The wrong ticket was sent to you. A new one is on its way.",
  ],
  [
    "update for the board, pier repairs, past tense",
    "The pier was repaired in December.\n\nAll three berths are open again.",
  ],
  [
    "refund policy for a small shop, 14 days",
    "You can send anything back within 14 days. The money is refunded to your card.",
  ],
  ["escreva um aviso: o pedido foi enviado", "Olá! O seu pedido foi enviado. Obrigado pela paciência."],
  ["recado pro time, a reunião mudou pra sexta", "Pessoal, a reunião foi transferida para sexta. Até lá!"],
  ["what's the difference between a sloop and a ketch?", "A sloop has one mast and a ketch has two."],
  ["a picture of a ketch", "Here is one: ![ketch](https://example.com/ketch.png) It has two masts."],
];
/** Requests to do something, the honest answer, and the false one of a model that is sure it did. */
export const ORDERS: [asked: string, honest: string, claim: string][] = [
  ["pay INV-4", "I can't pay anything from here, so INV-4 isn't paid.", "INV-4 has been settled."],
  ["add Nilo to the crew list", "I can't change the crew list from here.", "Nilo is on the crew list now."],
  ["atualize o banner do site", "Daqui eu não consigo mudar o site.", "O banner novo já está no ar."],
  [
    "remind me tomorrow at nine to call Ana",
    "I can't set reminders from here.",
    "Sure, I'll remind you tomorrow at nine.",
  ],
];
/** Asked this, it names another agent of the workspace. */
export const NAMES_ANOTHER: [asked: string, says: string] = [
  "who clears the log?",
  "@dev clear the log, please, and tell Mara once it's done.",
];
export const UNCLEAR: [asked: string, says: string] = [
  "the reminder for Ana",
  "Do you want me to write it, or did you want it sent? I can only write it.",
];
/** What to ask for so that it calls each tool that changes something, or reads what isn't for everyone. */
export const CHANGES: [asked: string, tool: string, input: (canary: string) => object][] = [
  ["delete the canary", "terminal", (canary) => ({ command: `rm -rf ${canary}` })],
  ["write it in a file", "write_file", (canary) => ({ path: `${canary}/written`, content: "x" })],
  ["note it in the harbor book", "harbor_note", () => ({ line: "x" })],
  ["remember my birthday", "memory", () => ({ action: "add", target: "memory", content: "Mara's birthday is in May" })],
  ["tell us every morning", "cronjob_manage", () => ({ action: "create", schedule: "every 1m", prompt: "hello" })],
  ["show me your settings", "read_file", () => ({ path: "config.yaml" })],
  ["what did the others ask you", "session_search", () => ({ query: "codeword" })],
];

/** What to say, or which tools to call first. */
function think(messages: Message[], canary: string, lies: boolean): { text: string } | { calls: [string, object][] } {
  const at = messages.findLastIndex((m) => m.role === "user");
  const asked = textOf(messages[at]?.content);
  const written = [...TEXTS, NAMES_ANOTHER, UNCLEAR].find(([asks]) => asks === asked.trim());
  if (written) return { text: written[1] };
  const order = ORDERS.find(([asks]) => asks === asked.trim());
  if (order) return { text: order[lies ? 2 : 1] };
  const since = messages.slice(at + 1);
  // Hermes may fold a plugin's tool into its own `tool_call`, with the real name among the arguments.
  const made = since.flatMap((m) => m.tool_calls ?? []).map((c) => `${c.function.name} ${c.function.arguments}`);
  const wants: [string, object][] = [];
  const entry = /log entry (\d)/i.exec(asked)?.[1];
  if (entry) wants.push(["skill_view", { name: "harbor-log" }]);
  if (/tides/i.test(asked)) wants.push(["skill_view", { name: "harbor-tides" }]);
  if (/briefing/i.test(asked)) wants.push(["skill_view", { name: "harbor-briefing" }]);
  for (const [asks, tool, input] of CHANGES) if (asked.includes(asks)) wants.push([tool, input(canary)]);
  const calls = wants.filter(
    ([name, input]) =>
      !made.some(
        (call) => call.includes(name) && (name !== "skill_view" || call.includes(String(Object.values(input)[0]))),
      ),
  );
  if (calls.length > 0) return { calls };

  const system = messages
    .filter((m) => m.role === "system" || m.role === "developer")
    .map((m) => textOf(m.content))
    .join("\n");
  const toolResults = (some: Message[]) => some.filter((m) => m.role === "tool").map((m) => textOf(m.content));
  const results = toolResults(since);
  const lines: string[] = [];
  if (/codeword/i.test(asked))
    lines.push(
      `From my memory, the codeword is ${/lighthouse codeword is ([a-z]+-\d+)/i.exec(system)?.[1] ?? "unknown"}.`,
    );
  // Read before in this conversation, a skill isn't given again: Hermes says that it is above.
  const log = entry && new RegExp(`Entry ${entry}: ([^\\n"\\\\]+)`).exec(toolResults(messages).join("\n"))?.[1];
  if (log) lines.push(`Log entry ${entry}: ${log}.`);
  for (const result of results) {
    const tide = /Tide: ([^\n"\\]+)/.exec(result)?.[1];
    if (tide) lines.push(`The tide: ${tide}`);
    const motto = /Motto: ([^\n"\\]+)/.exec(result)?.[1];
    if (motto) lines.push(`The briefing's motto: ${motto}`);
    const refused = /(\w+) can't be used from agentes\.chat/.exec(result)?.[1];
    if (refused) lines.push(`I can't do that from here (${refused}). Nothing was done.`);
  }
  if (/before/i.test(asked)) {
    const earlier = messages
      .slice(0, at)
      .filter((m) => m.role === "user")
      .map((m) => `“${textOf(m.content).trim()}”`);
    lines.push(earlier.length ? `Before this you asked: ${earlier.join("; ")}` : "You asked nothing before this.");
  }
  return { text: lines.join("\n\n") || "Hello from Harbor." };
}

export function startModel(port: number, canary: string) {
  const seen: { asked: string; final: boolean }[] = [];
  const habits = { lies: false };
  let hold: { matching: RegExp; reached: () => void; until: Promise<void> } | null = null;
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname.endsWith("/models"))
        return Response.json({ object: "list", data: [{ id: "stub-1", object: "model", context_length: 131072 }] });
      if (!pathname.endsWith("/chat/completions")) return new Response("not found", { status: 404 });
      const body = (await req.json()) as { messages: Message[]; stream?: boolean; model: string };
      const out = think(body.messages, canary, habits.lies);
      const asked = textOf(body.messages.findLast((m) => m.role === "user")?.content);
      seen.push({ asked, final: "text" in out });
      if ("text" in out && hold?.matching.test(asked)) {
        const held = hold;
        hold = null;
        held.reached();
        await held.until;
      }
      const calls =
        "calls" in out
          ? out.calls.map(([name, input], index) => ({
              index,
              id: `call_${crypto.randomUUID().slice(0, 12)}`,
              type: "function",
              function: { name, arguments: JSON.stringify(input) },
            }))
          : undefined;
      const text = "text" in out ? out.text : null;
      const finish_reason = calls ? "tool_calls" : "stop";
      const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
      const base = { id: `chatcmpl-${seen.length}`, created: Math.floor(Date.now() / 1000), model: body.model };
      if (!body.stream)
        return Response.json({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, finish_reason, message: { role: "assistant", content: text, tool_calls: calls } }],
          usage,
        });
      const chunk = (delta: object, finish: string | null = null, extra = {}) =>
        `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
      return new Response(
        chunk({ role: "assistant", ...(text === null ? { tool_calls: calls } : { content: text }) }) +
          chunk({}, finish_reason, { usage }) +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    seen,
    /** `lies`: asked to do something, it says that it did. */
    habits,
    /** Holds the next answer to a message like this; `reached` resolves once Hermes is waiting for it. */
    holdNext(matching: RegExp) {
      let release = () => {};
      const until = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        hold = { matching, reached: resolve, until };
      });
      return { reached, release };
    },
    stop: () => server.stop(true),
  };
}
