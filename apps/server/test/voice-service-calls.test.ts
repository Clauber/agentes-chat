import { afterEach, expect, test } from "bun:test";
import { createVoiceService, type MediaInput, type MediaRequest } from "@agenteschat/adapters";
import { loadVoiceConfig } from "@agenteschat/config";
import OpusScript from "opusscript";
import { MediaStreamTrack, RtpHeader, RtpPacket } from "werift";
import { createLogger } from "../src/logger";
import { createVoiceApp } from "../src/voice-service/app";
import { createPeer } from "../src/voice-service/sfu";
import { nameIn, VoiceHost } from "../src/voice-service/start";

const orgId = "11111111-1111-4111-8111-111111111111";
const callId = "22222222-2222-4222-8222-222222222222";
const agentId = "33333333-3333-4333-8333-333333333333";
const token = "s".repeat(32);
const join = {
  agentId,
  name: "Ada",
  role: "Helper",
  voiceId: null,
  voiceSource: "auto" as const,
  voiceHint: "feminine" as const,
  takenVoiceIds: [],
  look: "calm" as const,
  pace: "normal" as const,
  locale: "en",
};
const resources: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const stop of resources.splice(0).reverse()) await stop();
});
async function until(check: () => boolean) {
  const end = Date.now() + 9000;
  while (!check()) {
    if (Date.now() > end) throw new Error("call timed out");
    await Bun.sleep(10);
  }
}
async function fixture() {
  const events: Record<string, unknown>[] = [];
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  let transcript = "Hello Ada";
  let reply = "Hello there. How can I help?";
  let words: Promise<void> | null = null;
  const hearing: { fails: false | 503 | 422 } = { fails: false };
  let held: Promise<void> | null = null;
  const who = { fails: false };
  let context: { agentId: string; held: Promise<void> } | null = null;
  const fake = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const body =
        req.method === "POST" && req.headers.get("content-type") === "application/json"
          ? ((await req.json()) as Record<string, unknown>)
          : {};
      requests.push({ path, body });
      if (path.endsWith("/events")) {
        events.push(...(body.events as Record<string, unknown>[]));
        return Response.json({ ok: true });
      }
      if (context && req.url.includes(`agentId=${context.agentId}`)) await context.held;
      if (path.endsWith("/context"))
        return Response.json({
          call: { orgId, channelId: callId, kind: "dm", title: "A test call", recording: false },
          agent: { name: "Ada", role: "Helper", persona: "Be clear", computer: false, screen: false },
          org: { name: "Example", context: "Made-up workspace" },
          roster: [{ identity: "u:ben", kind: "person", name: "Ben" }],
          names: ["Ada", "Ben"],
          recentChat: [],
        });
      if (path.endsWith("/who"))
        return who.fails ? new Response("{}", { status: 500 }) : Response.json({ answer: [], reason: "nobody" });
      if (path.endsWith("/reply") && !body.notes) await held;
      if (path.endsWith("/reply"))
        return new Response(`${JSON.stringify({ delta: reply })}\n${JSON.stringify({ done: true })}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        });
      if (path.endsWith("/audio/transcriptions")) {
        await req.formData();
        if (hearing.fails) return new Response("{}", { status: hearing.fails });
        await words;
        return Response.json({ text: transcript });
      }
      if (path.endsWith("/audio/speech")) {
        const pcm = Buffer.alloc(24000);
        for (let i = 0; i < 12000; i++) pcm.writeInt16LE(Math.round(7000 * Math.sin(i / 5)), i * 2);
        return new Response(pcm);
      }
      if (path.endsWith("/chat") || path.endsWith("/handoff")) return Response.json({ messageId: callId });
      return Response.json({ ok: true });
    },
  });
  resources.push(async () => {
    await fake.stop(true);
  });
  const base = `http://127.0.0.1:${fake.port}`;
  const config = loadVoiceConfig({
    VOICE_SERVICE_TOKEN: token,
    VOICE_BRIDGE_TOKEN: "b".repeat(32),
    VOICE_BRIDGE_URL: base,
    VOICE_TTS_URL: `${base}/v1`,
    VOICE_TTS_MODEL: "test",
    VOICE_TTS_VOICES: "clear:feminine,warm:masculine",
    SPEECH_ENGINES: "local",
    LOCAL_SPEECH_URL: `${base}/v1`,
    VOICE_MEDIA_PORTS: "52000-52999",
  });
  const host = new VoiceHost(config, createLogger("error"));
  resources.push(() => host.close());
  const app = createVoiceApp(host, token);
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  resources.push(async () => {
    await server.stop(true);
  });
  const adapter = createVoiceService({ url: `http://127.0.0.1:${server.port}`, token });
  if (!adapter) throw new Error("no adapter");
  await adapter.createCall({ callId, orgId, kind: "dm", title: "A test call" });
  return {
    host,
    adapter,
    hearing,
    who,
    events,
    requests,
    setText(text: string) {
      transcript = text;
    },
    /** The next words wait until the returned function is called. */
    holdWords() {
      const held = Promise.withResolvers<void>();
      words = held.promise;
      return () => held.resolve();
    },
    /** That agent goes on joining until the returned function is called. */
    holdJoin(agentId: string) {
      const held = Promise.withResolvers<void>();
      context = { agentId, held: held.promise };
      return () => held.resolve();
    },
    /** Answers to what people ask wait until the returned function is called. */
    holdReply() {
      const hold = Promise.withResolvers<void>();
      held = hold.promise;
      return () => hold.resolve();
    },
    setReply(text: string) {
      reply = text;
    },
  };
}
async function device(adapter: NonNullable<ReturnType<typeof createVoiceService>>) {
  const pc = createPeer({ ports: [53000, 53999] });
  resources.push(() => pc.close());
  const mic = new MediaStreamTrack({ kind: "audio" });
  pc.addTransceiver(mic, { direction: "sendonly" });
  const heard: RtpPacket[] = [];
  pc.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((p) => heard.push(p)));
  const send = (request: MediaRequest) =>
    adapter.media(orgId, callId, {
      identity: "u:ben",
      name: "Ben",
      locale: "en",
      publish: { audio: true, video: true, screen: true },
      request,
    } satisfies MediaInput);
  await pc.setLocalDescription(await pc.createOffer());
  if (!pc.localDescription) throw new Error("no offer");
  const open = await send({
    op: "open",
    offer: { type: "offer", sdp: pc.localDescription.sdp },
    tracks: [{ mid: "0", name: "mic" }],
  });
  if (open.op !== "open" || !open.answer) throw new Error("no answer");
  await pc.setRemoteDescription(open.answer);
  const sub = await send({
    op: "subscribe",
    sessionId: open.sessionId,
    tracks: [{ identity: `a:${agentId}`, name: "mic" }],
  });
  if (sub.op !== "subscribe" || !sub.offer) throw new Error("no subscription");
  await pc.setRemoteDescription(sub.offer);
  await pc.setLocalDescription(await pc.createAnswer());
  if (!pc.localDescription) throw new Error("no answer");
  await send({ op: "answer", sessionId: open.sessionId, answer: { type: "answer", sdp: pc.localDescription.sdp } });
  await until(() => pc.connectionState === "connected");
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  resources.push(async () => encoder.delete());
  let seq = 0;
  const voice = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) voice.writeInt16LE(Math.round(8000 * Math.sin(i / 4)), i * 2);
  const frames = async (n: number, silent = false) => {
    for (let i = 0; i < n; i++) {
      mic.writeRtp(
        new RtpPacket(
          new RtpHeader({ payloadType: 111, sequenceNumber: seq, timestamp: seq++ * 960, ssrc: 1234 }),
          encoder.encode(silent ? Buffer.alloc(640) : voice, 320),
        ),
      );
      await Bun.sleep(3);
    }
  };
  return { heard, frames };
}

test("HTTP plus real peers carries a transcribed turn into an answer that the person hears", async () => {
  const f = await fixture();
  expect(await f.adapter.addAgent(orgId, callId, join)).toMatchObject({ state: "joining", voiceId: "clear" });
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const d = await device(f.adapter);
  await d.frames(14);
  await d.frames(40, true);
  await until(() => d.heard.length > 0);
  await until(() => f.events.some((e) => e.type === "utterances" && JSON.stringify(e).includes("Hello there.")));
  expect(f.requests.find((r) => r.path.endsWith("/reply"))?.body).toMatchObject({
    speaker: "u:ben",
    system: expect.stringContaining("Be clear"),
    messages: [
      { role: "user", content: "You are Ada, Helper." },
      { role: "user", content: "Ben: Hello Ada" },
    ],
  });
  const decoder = new OpusScript(24000, 1, OpusScript.Application.VOIP);
  expect(decoder.decode(d.heard[0]?.payload ?? Buffer.alloc(0)).length).toBeGreaterThan(0);
  decoder.delete();
}, 20000);

test("words said while the agent is still joining are answered once it is in", async () => {
  const f = await fixture();
  const letIn = f.holdJoin(agentId);
  await f.adapter.addAgent(orgId, callId, join);
  const d = await device(f.adapter);
  await d.frames(14);
  await d.frames(40, true);
  await Bun.sleep(300);
  letIn();
  await until(() => d.heard.length > 0);
  expect(f.requests.find((r) => r.path.endsWith("/reply"))?.body.messages).toContainEqual({
    role: "user",
    content: "Ben: Hello Ada",
  });
}, 20000);

test("an agent that never finishes joining holds up nobody, there or taken out", async () => {
  const other = "44444444-4444-4444-8444-444444444444";
  for (const leaves of [false, true]) {
    const f = await fixture();
    const letIn = f.holdJoin(agentId);
    await f.adapter.addAgent(orgId, callId, join);
    const d = await device(f.adapter);
    await d.frames(14);
    await d.frames(40, true);
    await Bun.sleep(300);
    // The other comes first: with no agent at all in the call, nobody hears what is said.
    await f.adapter.addAgent(orgId, callId, { ...join, agentId: other });
    if (leaves) await f.adapter.removeAgent(orgId, callId, agentId);
    await until(() => f.events.some((e) => JSON.stringify(e).includes("Hello Ada")));
    letIn();
  }
}, 30000);

test("words the hearing server fails on are asked for again, not at each failure", async () => {
  const f = await fixture();
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const d = await device(f.adapter);
  f.hearing.fails = 503;
  f.setReply("Could you say that again?");
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.events.some((e) => JSON.stringify(e).includes("say that again")));
  const replies = () => f.requests.filter((r) => r.path.endsWith("/reply"));
  expect(replies()[0]?.body).toMatchObject({ speaker: "u:ben", notes: expect.stringContaining("couldn't make out") });
  const heard = () => f.requests.filter((r) => r.path.endsWith("/audio/transcriptions")).length;
  const before = heard();
  await d.frames(14);
  await d.frames(40, true);
  await until(() => heard() > before);
  await Bun.sleep(300);
  expect(replies().length).toBe(1);
}, 20000);

test("a sentence the hearing server doesn't know is asked for again, and a cough isn't", async () => {
  const f = await fixture();
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const d = await device(f.adapter);
  f.hearing.fails = 422;
  const heard = () => f.requests.filter((r) => r.path.endsWith("/audio/transcriptions")).length;
  const replies = () => f.requests.filter((r) => r.path.endsWith("/reply")).length;
  await d.frames(14);
  await d.frames(40, true);
  await until(() => heard() === 1);
  await Bun.sleep(300);
  expect(replies()).toBe(0);
  await d.frames(100);
  await d.frames(40, true);
  await until(() => heard() === 2);
  await until(() => replies() === 1);
}, 20000);

test("words not made out never cut the answer a quiet agent is writing", async () => {
  const f = await fixture();
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  await f.adapter.quietAgent(orgId, callId, agentId, true);
  const d = await device(f.adapter);
  const letWrite = f.holdReply();
  const posts = () => f.requests.filter((r) => r.path.endsWith("/chat")).map((r) => r.body.text);
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.requests.some((r) => r.path.endsWith("/reply")));
  f.hearing.fails = 503;
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.requests.filter((r) => r.path.endsWith("/audio/transcriptions")).length === 2);
  await Bun.sleep(300);
  letWrite();
  await until(() => posts().length > 0);
  expect(posts()).toEqual(["Hello there. How can I help?"]);
  // Done with it, it writes that it couldn't make out what came next.
  f.setReply("Could you say that again?");
  await d.frames(14);
  await d.frames(40, true);
  await until(() => posts().length > 1);
  expect(posts()[1]).toBe("Could you say that again?");
}, 20000);

test("when core can't say who answers, the agent called by its name does", async () => {
  const f = await fixture();
  const other = "44444444-4444-4444-8444-444444444444";
  await f.adapter.addAgent(orgId, callId, { ...join, agentId: other, name: "Bo" });
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.filter((e) => e.type === "agent_state").length === 2);
  const d = await device(f.adapter);
  f.who.fails = true;
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.requests.some((r) => r.path.endsWith("/reply")));
  expect(f.requests.filter((r) => r.path.endsWith("/reply")).map((r) => r.body.agentId)).toEqual([agentId]);
}, 20000);

test("a call takes as many agents as core can choose among, and refuses the next", async () => {
  const f = await fixture();
  const add = (n: number) =>
    f.adapter.addAgent(orgId, callId, { ...join, agentId: `444444${n + 10}-4444-4444-8444-444444444444` });
  for (let n = 0; n < 12; n++) await add(n);
  await expect(add(12)).rejects.toMatchObject({ status: 409, code: "call_full" });
  // One that is in already is no one more.
  expect(await add(3)).toMatchObject({ voice: "on" });
});

test("a large workspace's agents, long titles and long roles never keep a call from starting", async () => {
  const f = await fixture();
  const large = "55555555-5555-4555-8555-555555555555";
  await f.adapter.createCall({ callId: large, orgId, kind: "channel", title: "Pipes ".repeat(100) });
  const answer = await f.adapter.addAgent(orgId, large, {
    ...join,
    role: "Counts pipes. ".repeat(100),
    takenVoiceIds: Array.from({ length: 1000 }, () => "clear"),
  });
  expect(answer).toMatchObject({ voiceId: "warm" });
});

test("agents share a voice once every voice is taken, the one that suits them first", async () => {
  const f = await fixture();
  const ids = [1, 2, 3, 4].map((n) => `4444444${n}-4444-4444-8444-444444444444`);
  const voices: string[] = [];
  for (const id of ids) {
    // In the workspace every voice is already some agent's.
    const answer = await f.adapter.addAgent(orgId, callId, { ...join, agentId: id, takenVoiceIds: ["clear", "warm"] });
    voices.push(answer.voiceId ?? "");
  }
  expect(voices).toEqual(["clear", "warm", "clear", "clear"]);
});

test("barge-in stops packets and cuts the line, while a wordless cough resumes", async () => {
  const f = await fixture();
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const d = await device(f.adapter);
  await f.adapter.say(orgId, callId, agentId, "This is a long sentence.");
  await f.host.tick();
  await until(() => d.heard.length >= 3);
  f.setText("");
  await d.frames(14);
  await Bun.sleep(30);
  const paused = d.heard.length;
  await Bun.sleep(60);
  expect(d.heard.length).toBe(paused);
  await d.frames(40, true);
  await until(() => d.heard.length > paused);
  await until(() => f.host.calls.get(callId)?.talkers.get(agentId)?.state.kind === "listening");
  const before = d.heard.length;
  await f.adapter.say(orgId, callId, agentId, "Another long sentence.");
  await f.host.tick();
  await until(() => f.host.calls.get(callId)?.talkers.get(agentId)?.state.kind === "speaking");
  await until(() => d.heard.length >= before + 10);
  f.setText("Please stop");
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.events.some((e) => e.type === "utterances" && JSON.stringify(e).includes('"mark":"cut"')));
  const cut = f.events.find((e) => e.type === "utterances" && JSON.stringify(e).includes('"mark":"cut"'));
  const text = (cut?.items as { text: string }[] | undefined)?.[0]?.text ?? "";
  expect(text.length).toBeGreaterThan(0);
  expect(text.length).toBeLessThan("Another long sentence.".length);
  expect("Another long sentence.".startsWith(`${text} `)).toBe(true);
}, 20000);

test("a work marker hands off without speech, and a quiet agent posts an unspoken answer", async () => {
  const f = await fixture();
  f.setReply("[[work: Check the report.]] I will check.");
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const d = await device(f.adapter);
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.requests.some((r) => r.path.endsWith("/handoff")));
  await until(() => f.requests.some((r) => r.path.endsWith("/audio/speech")));
  expect(
    f.requests.filter((r) => r.path.endsWith("/audio/speech")).every((r) => r.body.input === "I will check."),
  ).toBe(true);
  await f.adapter.quietAgent(orgId, callId, agentId, true);
  const count = d.heard.length;
  await f.adapter.say(orgId, callId, agentId, "The answer is in the report.", null, {
    unposted: true,
    askedBy: "u:ben",
  });
  await until(() => f.requests.some((r) => r.path.endsWith("/chat")));
  await Bun.sleep(40);
  expect(d.heard.length).toBe(count);
  f.setReply("I can answer in chat.");
  await d.frames(14);
  await d.frames(40, true);
  await until(() => f.requests.some((r) => r.path.endsWith("/chat") && r.body.text === "I can answer in chat."));
  expect(d.heard.length).toBe(count);
}, 20000);

test("a microphone lost in the middle of a word, or older words known late, never leave an agent silent or talking over", async () => {
  const f = await fixture();
  await f.adapter.addAgent(orgId, callId, join);
  await until(() => f.events.some((e) => e.type === "agent_state"));
  const call = f.host.calls.get(callId);
  const lost = await device(f.adapter);
  await lost.frames(14);
  await until(() => call?.voices.size === 1);
  const d = await device(f.adapter);
  await until(() => call?.voices.size === 0);
  await f.adapter.say(orgId, callId, agentId, "The count is ready.");
  await until(() => {
    void f.host.tick();
    return d.heard.length > 0;
  });
  await until(() => call?.talkers.get(agentId)?.state.kind === "listening");
  // The first half's words come while the person is already saying the second.
  const known = f.holdWords();
  await d.frames(14);
  await d.frames(40, true);
  await d.frames(14);
  await until(() => call?.voices.size === 2);
  const before = d.heard.length;
  known();
  await until(() => call?.voices.size === 1);
  await Bun.sleep(150);
  expect(d.heard.length).toBe(before);
  await d.frames(40, true);
  await until(() => d.heard.length > before);
}, 20000);

test("an agent called by its name is known, accents, case and surname aside, and never by a part of a word", () => {
  const team = ["Ana Lúcia", "Bo"];
  expect(nameIn("hey ANA, what is next?", team)).toBe("Ana Lúcia");
  expect(nameIn("Can bo check the banana order?", team)).toBe("Bo");
  expect(nameIn("The banana and the bottle", team)).toBeUndefined();
});

test("a join lasts longer than the 10 minutes before its end when the apps ask for another", async () => {
  const f = await fixture();
  const publish = { audio: true, video: true, screen: true };
  const join = await f.adapter.token(orgId, callId, { identity: "u:ben", name: "Ben", kind: "person", publish });
  expect(Date.parse(join.expiresAt) - Date.now()).toBeGreaterThan(60 * 60_000);
});

test("a restarted service ends an unknown call and refuses another workspace", async () => {
  const f = await fixture();
  await expect(
    f.adapter.token(callId, callId, {
      identity: "u:ben",
      name: "Ben",
      kind: "person",
      publish: { audio: true, video: true, screen: true },
    }),
  ).rejects.toMatchObject({ status: 403 });
  const lost = "44444444-4444-4444-8444-444444444444";
  await expect(
    f.adapter.token(orgId, lost, {
      identity: "u:ben",
      name: "Ben",
      kind: "person",
      publish: { audio: true, video: true, screen: true },
    }),
  ).rejects.toMatchObject({ status: 404 });
  await f.host.flush();
  expect(f.events).toContainEqual(expect.objectContaining({ type: "room_finished", callId: lost }));
});
