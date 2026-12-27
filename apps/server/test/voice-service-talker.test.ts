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
  const chat = { fails: false };
  const handoff: { fails: boolean; meanwhile?: () => void } = { fails: false };
  /** What core answers `/reply` with, one after another, before the usual answer. */
  const replies: (() => Response)[] = [];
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
      const next = replies.shift();
      if (next) return next();
      const notes = String(JSON.parse(String(init?.body)).notes ?? "");
      const delta = notes.includes("may still be going on")
        ? "It may still be going on."
        : notes.includes("couldn't confirm")
          ? "I'm not sure that started."
          : replyText;
      if (delta !== undefined) return new Response(`${JSON.stringify({ delta })}\n{"done":true}\n`);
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
    if (path.endsWith("/handoff")) handoff.meanwhile?.();
    if (path.endsWith("/handoff") && handoff.fails) return new Response("{}", { status: 503 });
    if (path.endsWith("/control") && handoff.fails) return new Response("{}", { status: 503 });
    if (path.endsWith("/chat") && chat.fails) return new Response("{}", { status: 503 });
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
  /** Time goes on until `done`. */
  const until = async (done: Promise<unknown>) => {
    let over = false;
    void done.finally(() => {
      over = true;
    });
    for (let i = 0; i < 2000 && !over; i++) await advance();
    await done;
  };
  return {
    talker,
    until,
    bridge,
    events,
    requests,
    setTime(at: number) {
      time = at;
    },
    lines,
    sent,
    replies,
    source,
    people,
    speech,
    chat,
    handoff,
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
  await f.until(f.talker.respond("u:ben"));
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

test("work asked for in a sentence that goes on is handed over only once it is whole", async () => {
  const f = await fixture("[[work: Order twenty.]] On it.");
  f.people.talking = true;
  const half = f.talker.respond("u:ben");
  for (let i = 0; i < 60; i++) await Bun.sleep(0);
  const handed = () => f.requests.filter((r) => r.path.endsWith("/handoff")).length;
  expect(handed()).toBe(0);
  f.people.talking = false;
  await f.talker.settle("u:ben", true);
  await half;
  expect(handed()).toBe(0);
  await f.until(f.talker.respond("u:ben"));
  expect(handed()).toBe(1);
  // The next answer is told of it, so it isn't handed over again.
  await f.until(f.talker.respond("u:ben"));
  expect(f.requests.filter((r) => r.path.endsWith("/reply")).at(-1)?.body.notes).toContain("Order twenty.");
  await f.talker.close();
  await f.bridge.close();
});

test("what it says by itself while the work goes on never hands that work over again", async () => {
  const f = await fixture("[[work: Order twenty.]] On it.");
  await f.until(f.talker.respond("u:ben"));
  f.setTime(60_000);
  await f.until(f.talker.tick());
  expect(f.lines.filter((line) => line.text === "On it.").length).toBe(2);
  expect(f.requests.filter((r) => r.path.endsWith("/handoff")).length).toBe(1);
  await f.talker.close();
  await f.bridge.close();
});

test("an answer that is nowhere else is kept until the chat takes it, and core hears of one it must write itself", async () => {
  const f = await fixture("");
  f.chat.fails = true;
  await f.talker.say("The count is 412.", { unposted: true });
  f.setTime(30_000);
  await f.talker.tick();
  f.chat.fails = false;
  f.setTime(35_000);
  await f.talker.tick();
  const posts = () => f.requests.filter((r) => r.path.endsWith("/chat")).map((r) => r.body.text);
  expect(posts()).toEqual(["The count is 412.", "The count is 412."]);
  f.setTime(60_000);
  await f.talker.tick();
  expect(posts().length).toBe(2);
  await f.talker.setQuiet(true);
  f.chat.fails = true;
  await expect(f.talker.say("Another count.", { unposted: true })).rejects.toThrow();
  await f.talker.close();
  await f.bridge.close();
});

test("a quiet agent's answer to an older question is never written after a newer one", async () => {
  const f = await fixture();
  await f.talker.setQuiet(true);
  const older = f.talker.respond("u:ben");
  for (let i = 0; i < 50; i++) await Bun.sleep(0);
  const newer = f.talker.respond("u:ben");
  await older;
  expect(f.requests.some((r) => r.path.endsWith("/chat"))).toBe(false);
  await f.talker.close();
  await newer;
  expect(f.requests.some((r) => r.path.endsWith("/chat"))).toBe(false);
  await f.bridge.close();
});

test("made quiet while an answer is on its way, it says nothing of it nor of the next", async () => {
  const f = await fixture("The mascot is a heron.");
  const answer = f.talker.respond("u:ben");
  const quiet = f.talker.setQuiet(true);
  await f.until(Promise.all([answer, quiet]));
  await f.until(f.talker.respond("u:ben"));
  expect(f.sent.length).toBe(0);
  expect(f.requests.filter((r) => r.path.endsWith("/chat")).at(-1)?.body.text).toBe("The mascot is a heron.");
  await f.talker.close();
  await f.bridge.close();
});

test("work that couldn't be handed over is told, never said to be on its way", async () => {
  const f = await fixture("Sure. [[work: Count the pipes.]] Let me check.");
  f.handoff.fails = true;
  await f.until(f.talker.respond("u:ben"));
  expect(f.lines.at(-1)?.text).toBe("Sure. I'm not sure that started.");
  await f.talker.close();
  await f.bridge.close();
});

const lines = (...said: object[]) => new Response(said.map((line) => `${JSON.stringify(line)}\n`).join(""));

test("an answer that breaks off after a promise goes on, and the work it promised is handed over", async () => {
  const f = await fixture("[[work: Count the pipes.]] The count has begun.");
  f.replies.push(() => lines({ delta: "I'll check that. And" }, { error: "internal" }));
  await f.until(f.talker.respond("u:ben"));
  expect(f.lines.at(-1)?.text).toBe("I'll check that. The count has begun.");
  expect(f.requests.filter((r) => r.path.endsWith("/handoff")).length).toBe(1);
  expect(f.requests.filter((r) => r.path.endsWith("/reply")).at(-1)?.body.notes).toContain("I'll check that.");
  await f.talker.close();
  await f.bridge.close();
});

test("an answer that breaks off once its work is handed over hands nothing over again", async () => {
  const f = await fixture("[[work: Count the pipes.]] Counting.");
  f.replies.push(() => lines({ delta: "Sure. [[work: Count the pipes.]]" }, { error: "internal" }));
  await f.until(f.talker.respond("u:ben"));
  expect(f.lines.at(-1)?.text).toBe("Sure.");
  expect(f.requests.filter((r) => r.path.endsWith("/handoff")).length).toBe(1);
  await f.talker.close();
  await f.bridge.close();
});

test("an answer that stops old work and breaks off before the new work it promised goes on to it", async () => {
  const f = await fixture("[[work: Count the new pipes.]] Counting.");
  f.replies.push(() => lines({ delta: "[[stop]] Stopped. Let me start the new count. And" }, { error: "internal" }));
  await f.until(f.talker.respond("u:ben"));
  const asked = f.requests.map((r) => r.path.split("/").at(-1)).filter((p) => p === "control" || p === "handoff");
  expect(asked).toEqual(["control", "handoff"]);
  await f.talker.close();
  await f.bridge.close();
});

test("work that ends before core's answer to the hand-over arrives is never told as under way", async () => {
  const f = await fixture("[[work: Count the pipes.]] On it.");
  f.handoff.meanwhile = () => void f.talker.update({ step: null });
  await f.until(f.talker.respond("u:ben"));
  f.setTime(60_000);
  await f.until(f.talker.tick());
  expect(f.lines.filter((line) => line.speaker !== "u:ben").length).toBe(1);
  await f.talker.close();
  await f.bridge.close();
});

test("a refusal for the speaker alone reaches nobody else, by sound, caption, transcript or chat", async () => {
  const refusal = () =>
    Response.json(
      { error: { code: "call.ai", params: { say: "Your limit is reached.", forYou: true } } },
      { status: 409 },
    );
  for (const quiet of [false, true]) {
    const f = await fixture();
    const heardBy = new Set<string | undefined>();
    f.source.packets.subscribe(() => heardBy.add(f.source.only));
    if (quiet) await f.talker.setQuiet(true);
    f.replies.push(refusal);
    await f.until(f.talker.respond("u:ben"));
    expect([...heardBy]).toEqual(quiet ? [] : ["u:ben"]);
    expect(f.lines.length).toBe(1);
    expect(JSON.stringify([f.events, f.requests])).not.toContain('"text":"Your limit');
    await f.talker.close();
    await f.bridge.close();
  }
});

test("an agent that answers after another one hands over the person's own words, and only their last ones", async () => {
  const f = await fixture("[[work: Compare the quotes.]] On it.");
  f.lines.push(
    { speaker: "a:other", name: "Bo", text: "Good morning." },
    { speaker: "u:ben", name: "Ben", text: "Compare the quotes." },
    { speaker: "u:ben", name: "Ben", text: "Do not send either." },
    { speaker: "a:other", name: "Bo", text: "Ada knows the quotes best." },
  );
  await f.until(f.talker.respond("u:ben"));
  expect(f.requests.find((r) => r.path.endsWith("/handoff"))?.body.text).toBe(
    "Compare the quotes. Do not send either.",
  );
  await f.talker.close();
  await f.bridge.close();
});

test("words handed over once are never handed over again, by a quiet agent nor by one cut before it spoke", async () => {
  const handed = (f: Awaited<ReturnType<typeof fixture>>) =>
    f.requests.filter((r) => r.path.endsWith("/handoff")).map((r) => r.body.text);
  const quiet = await fixture("[[work: Do it.]] On it.");
  await quiet.talker.setQuiet(true);
  await quiet.until(quiet.talker.respond("u:ben"));
  await quiet.talker.say("The order is in.", { unposted: true });
  quiet.lines.push({ speaker: "u:ben", name: "Ben", text: "Email the receipt." });
  await quiet.until(quiet.talker.respond("u:ben"));
  expect(handed(quiet)).toEqual(["Hello", "Email the receipt."]);
  // What it wrote in the chat it remembers as said.
  expect(quiet.lines.map((line) => line.text)).toEqual([
    "Hello",
    "On it.",
    "The order is in.",
    "Email the receipt.",
    "On it.",
  ]);
  const cut = await fixture("[[work: Do it.]] On it.");
  const first = cut.talker.respond("u:ben");
  for (let i = 0; i < 200 && !handed(cut).length; i++) await Bun.sleep(0);
  cut.talker.interrupt();
  await cut.until(Promise.all([cut.talker.settle("u:ben", true), first]));
  expect(cut.lines.length).toBe(1);
  cut.lines.push({ speaker: "u:ben", name: "Ben", text: "Email the receipt." });
  await cut.until(cut.talker.respond("u:ben"));
  expect(handed(cut)).toEqual(["Hello", "Email the receipt."]);
  for (const { talker, bridge } of [quiet, cut]) {
    await talker.close();
    await bridge.close();
  }
});

test("an answer that breaks off before its first sentence is asked for once more, unless core refused it", async () => {
  const f = await fixture("The mascot is a heron.");
  f.replies.push(() => lines({ delta: "The mascot is" }));
  await f.until(f.talker.respond("u:ben"));
  expect(f.lines.at(-1)?.text).toBe("The mascot is a heron.");
  const replies = () => f.requests.filter((r) => r.path.endsWith("/reply")).length;
  expect(replies()).toBe(2);
  f.replies.push(() => Response.json({ error: { code: "call.ended" } }, { status: 409 }));
  await f.until(f.talker.respond("u:ben"));
  expect(replies()).toBe(3);
  await f.talker.close();
  await f.bridge.close();
});

test("an answer that asks for its work twice hands it over once, and may still stop other work first", async () => {
  const f = await fixture("[[stop]] [[work: Count the pipes.]] [[work: Count all the pipes.]] On it.");
  await f.until(f.talker.respond("u:ben"));
  const asked = f.requests.map((r) => r.path.split("/").at(-1)).filter((p) => p === "control" || p === "handoff");
  expect(asked).toEqual(["control", "handoff"]);
  expect(f.lines.at(-1)?.text).toBe("On it.");
  await f.talker.close();
  await f.bridge.close();
});

test("a stop that core didn't take is never told as work that may not have started", async () => {
  const f = await fixture("Sure. [[stop]] Stopped.");
  f.handoff.fails = true;
  await f.until(f.talker.respond("u:ben"));
  expect(f.lines.at(-1)?.text).toBe("Sure. It may still be going on.");
  await f.talker.close();
  await f.bridge.close();
});

test("a finished run's words are said without a marker they hold, and other work goes on being told", async () => {
  const f = await fixture("Still counting.");
  await f.talker.update({ step: "Counting the pipes" });
  await f.talker.say("The order is in. [[work: Count the pipes.]] It comes on Friday.");
  await f.until(f.talker.tick());
  expect(f.lines.at(-1)?.text).toBe("The order is in. It comes on Friday.");
  f.setTime(60_000);
  await f.until(f.talker.tick());
  expect(f.lines.at(-1)?.text).toBe("Still counting.");
  await f.talker.close();
  await f.bridge.close();
});

test("a yes said aloud while work waits for an approval: the agent is told that nothing goes on without the app's", async () => {
  const f = await fixture("Please approve it in the app.");
  await f.talker.update({ step: "Ordering pipes" });
  await f.talker.update({ paused: { on: "approval", text: null } });
  await f.until(f.talker.respond("u:ben"));
  const notes = String(f.requests.filter((r) => r.path.endsWith("/reply")).at(-1)?.body.notes);
  expect(notes).toContain("waits for an approval");
  expect(notes).not.toContain("under way");
  await f.talker.close();
  await f.bridge.close();
});

test("a quiet agent hands over a whole request too, and let speak again it drops what it was writing", async () => {
  const f = await fixture("[[work: Order twenty.]] On it.");
  await f.talker.setQuiet(true);
  f.people.talking = true;
  const half = f.talker.respond("u:ben");
  for (let i = 0; i < 60; i++) await Bun.sleep(0);
  f.people.talking = false;
  await f.talker.settle("u:ben", true);
  await half;
  expect(f.requests.some((r) => r.path.endsWith("/handoff"))).toBe(false);
  const g = await fixture();
  await g.talker.setQuiet(true);
  const writing = g.talker.respond("u:ben");
  for (let i = 0; i < 60; i++) await Bun.sleep(0);
  await g.talker.setQuiet(false);
  await writing;
  expect(g.aborted()).toBe(true);
  expect(g.requests.some((r) => r.path.endsWith("/chat"))).toBe(false);
  for (const { talker, bridge } of [f, g]) {
    await talker.close();
    await bridge.close();
  }
});
