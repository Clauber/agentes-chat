import { expect, test } from "bun:test";
import { Event } from "werift";
import { createLogger } from "../src/logger";
import { Bridge, type VoiceEvent } from "../src/voice-service/bridge";
import type { Source } from "../src/voice-service/sfu";
import { Speech } from "../src/voice-service/speech";
import { type Line, Talker } from "../src/voice-service/talker";

const callId = "22222222-2222-4222-8222-222222222222";
const agentId = "33333333-3333-4333-8333-333333333333";
const PERSONA = `${"Speak clearly. ".repeat(800)}The mascot is a heron.`;
async function fixture(replyText?: string) {
  let time = 0;
  const events: VoiceEvent[] = [];
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const lines: Line[] = [{ speaker: "u:ben", name: "Ben", text: "Hello" }];
  const sent: number[] = [];
  const waiting: (() => void)[] = [];
  const people = { talking: false };
  const speech = { fails: false };
  let endReply: (() => void) | undefined;
  let requestSignal: AbortSignal | null | undefined;
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
    if (path.includes("/context"))
      return Response.json({
        call: { orgId: callId, channelId: callId, kind: "dm", title: "Call", recording: false },
        agent: { name: "Ada", role: "Helper", persona: PERSONA, computer: false, screen: false },
        org: { name: "Example", context: "" },
        roster: [{ identity: "u:ben", name: "Ben", kind: "person" }],
        names: [],
        recentChat: [{ identity: "u:ben", text: "The fair is on Friday", at: "2026-12-01T10:00:00.000Z" }],
      });
    if (path.endsWith("/reply")) {
      requestSignal = init?.signal;
      if (replyText !== undefined) return new Response(`${JSON.stringify({ delta: replyText })}\n{"done":true}\n`);
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"delta":"These are the words of one long sentence. And"}\n'));
            endReply = () => {
              try {
                c.enqueue(new TextEncoder().encode('{"done":true}\n'));
                c.close();
              } catch {}
            };
            init?.signal?.addEventListener("abort", () => c.error(new Error("aborted")), { once: true });
          },
        }),
      );
    }
    if (path.endsWith("/speech") && speech.fails) return new Response("", { status: 500 });
    if (path.endsWith("/speech"))
      return new Response(new Uint8Array(48000), { headers: { "content-length": "48000" } });
    if (path.endsWith("/events")) events.push(...JSON.parse(String(init?.body)).events);
    return Response.json({ ok: true });
  }) as typeof fetch;
  const bridge = new Bridge({
    url: "http://127.0.0.1",
    token: "test",
    orgId: callId,
    log: createLogger("error"),
    fetch: http,
  });
  const source: Source = {
    identity: `a:${agentId}`,
    name: "mic",
    kind: "audio",
    gen: 1,
    muted: false,
    layers: [],
    owner: { kind: "agent" },
    packets: new Event(),
    keyframe() {},
    stop() {},
  };
  source.packets.subscribe(() => sent.push(time));
  const talker = new Talker(
    {
      agentId,
      name: "Ada",
      role: "Helper",
      voiceId: "clear",
      voiceSource: "chosen",
      voiceHint: "feminine",
      takenVoiceIds: [],
      look: "calm",
      pace: "normal",
      locale: "en",
    },
    "clear",
    {
      callId,
      bridge,
      source,
      speech: new Speech({ url: "http://127.0.0.1", model: "voice", voices: "clear", fetch: http }),
      log: createLogger("error"),
      now: () => time,
      lines: () => lines,
      line: (line) => lines.push(line),
      talking: () => people.talking,
      idle: () => !people.talking,
      lastVoice: () => 0,
      sleep: () => new Promise<void>((resolve) => waiting.push(resolve)),
    },
  );
  await talker.start();
  const advance = async () => {
    time += 20;
    waiting.shift()?.();
    await Bun.sleep(0);
  };
  return {
    talker,
    bridge,
    events,
    requests,
    setTime(at: number) {
      time = at;
    },
    lines,
    sent,
    people,
    speech,
    advance,
    endReply: () => endReply?.(),
    aborted: () => requestSignal?.aborted,
  };
}

test("the first sentence plays before reply EOF, and a half-sentence cut keeps the same whole-word prefix in history", async () => {
  const f = await fixture();
  const response = f.talker.respond("u:ben");
  for (let i = 0; i < 100 && !f.sent.length; i++) await Bun.sleep(0);
  expect(f.sent.length).toBe(1);
  for (let i = 0; i < 24; i++) await f.advance();
  f.talker.interrupt();
  const paused = f.sent.length;
  await f.advance();
  expect(f.sent.length).toBe(paused);
  expect(f.aborted()).toBe(false);
  const cut = f.talker.settle("u:ben", true);
  expect(f.aborted()).toBe(true);
  await f.advance();
  await cut;
  await response;
  await f.bridge.flush();
  const event = f.events.find((e) => e.type === "utterances");
  if (event?.type !== "utterances") throw new Error("missing cut");
  const line = event.items[0];
  expect(line?.mark).toBe("cut");
  expect(line?.text).toBe("These are the words");
  expect(f.lines.at(-1)?.text).toBe(line?.text);
  await f.talker.close();
  await f.bridge.close();
});

test("a cut before the first complete word writes no line", async () => {
  const f = await fixture();
  const response = f.talker.respond("u:ben");
  for (let i = 0; i < 100 && !f.sent.length; i++) await Bun.sleep(0);
  f.talker.interrupt();
  const cut = f.talker.settle("u:ben", true);
  await f.advance();
  await cut;
  await response;
  await f.bridge.flush();
  expect(f.events.filter((e) => e.type === "utterances").length).toBe(0);
  expect(f.lines.length).toBe(1);
  await f.talker.close();
  await f.bridge.close();
});

test("work updates wait for silence, obey both intervals, and do not repeat a pause", async () => {
  const f = await fixture("");
  const replies = () => f.requests.filter((r) => r.path.endsWith("/reply"));
  await f.talker.update({ step: "Reading the document" });
  f.setTime(5999);
  await f.talker.tick();
  expect(replies().length).toBe(0);
  f.setTime(6000);
  await f.talker.tick();
  expect(replies().length).toBe(1);
  expect(replies()[0]?.body.notes).toContain("Reading the document");
  f.setTime(21000);
  await f.talker.tick();
  expect(replies().length).toBe(1);
  await f.talker.update({ step: "Writing the document" });
  await f.talker.tick();
  expect(replies().length).toBe(2);
  f.setTime(50999);
  await f.talker.tick();
  expect(replies().length).toBe(2);
  f.setTime(51000);
  await f.talker.tick();
  expect(replies().length).toBe(3);
  await f.talker.update({ paused: { on: "approval", text: null } });
  f.setTime(81000);
  await f.talker.tick();
  expect(replies().length).toBe(3);
  await f.talker.close();
  await f.bridge.close();
});

test("an answer whose moment never comes is posted, and a pace change applies to the next sentence", async () => {
  const f = await fixture("");
  await f.talker.say("The result is ready.", { unposted: true, askedBy: "u:ben" });
  f.setTime(30000);
  await f.talker.tick();
  expect(f.requests.find((r) => r.path.endsWith("/chat"))?.body).toMatchObject({
    text: "The result is ready.",
    speaker: "u:ben",
  });
  expect(f.sent.length).toBe(0);
  await f.talker.update({ pace: "faster" });
  await f.talker.say("These are the words.");
  const playing = f.talker.tick();
  for (let i = 0; i < 100 && !f.sent.length; i++) await Bun.sleep(0);
  expect(f.requests.find((r) => r.path.endsWith("/speech"))?.body.speed).toBe(1.15);
  const closing = f.talker.close();
  await f.advance();
  await closing;
  await playing;
  await f.bridge.close();
});

test("the agent knows its whole instructions, the chat before the call and people by their names", async () => {
  const f = await fixture("");
  f.lines.push({ speaker: `a:${agentId}`, name: "Ada", text: "Hello, Ben." });
  f.lines.push({ speaker: "u:ben", name: "Ben", text: "What is the mascot?" });
  await f.talker.respond("u:ben");
  const body = f.requests.find((r) => r.path.endsWith("/reply"))?.body;
  expect(body?.system).toContain("The mascot is a heron.");
  expect(body?.system).toContain("Ben: The fair is on Friday");
  expect(body?.messages).toEqual([
    { role: "user", content: "You are Ada, Helper." },
    { role: "user", content: "Ben: Hello" },
    { role: "assistant", content: "Hello, Ben." },
    { role: "user", content: "Ben: What is the mascot?" },
  ]);
  await f.talker.close();
  await f.bridge.close();
});

test("someone who goes on after a pause is heard out: the answer to the first half is never said", async () => {
  const f = await fixture();
  f.people.talking = true;
  const first = f.talker.respond("u:ben");
  for (let i = 0; i < 50; i++) await Bun.sleep(0);
  expect(f.sent.length).toBe(0);
  f.people.talking = false;
  await f.talker.settle("u:ben", true);
  await first;
  expect(f.aborted()).toBe(true);
  expect(f.sent.length).toBe(0);
  await f.bridge.flush();
  expect(f.events.length).toBe(0);
  await f.talker.close();
  await f.bridge.close();
});

test("work asked in two breaths is handed over whole, wherever the marker comes, and the marker is never said", async () => {
  const f = await fixture("Sure. [[work: Count the copper pipes.]] Let me check.");
  f.lines.push({ speaker: "u:ben", name: "Ben", text: "Count the copper" });
  f.lines.push({ speaker: "u:ben", name: "Ben", text: "pipes, please." });
  const answer = f.talker.respond("u:ben");
  for (let i = 0; i < 400 && f.lines.length < 4; i++) await f.advance();
  await answer;
  expect(f.requests.find((r) => r.path.endsWith("/handoff"))?.body).toMatchObject({
    speaker: "u:ben",
    text: "Hello Count the copper pipes, please.",
    task: "Count the copper pipes.",
  });
  const said = f.requests.filter((r) => r.path.endsWith("/speech")).map((r) => r.body.input);
  expect(said).toEqual(["Sure.", "Let me check."]);
  await f.talker.close();
  await f.bridge.close();
});

test("an answer the speech server can't say is written in the chat", async () => {
  const f = await fixture("The mascot is a heron.");
  f.speech.fails = true;
  await f.talker.respond("u:ben");
  expect(f.sent.length).toBe(0);
  expect(f.requests.find((r) => r.path.endsWith("/chat"))?.body.text).toBe("The mascot is a heron.");
  await f.talker.close();
  await f.bridge.close();
});
