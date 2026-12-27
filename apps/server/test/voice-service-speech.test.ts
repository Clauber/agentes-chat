import { expect, test } from "bun:test";
import OpusScript from "opusscript";
import { createLogger } from "../src/logger";
import { Bridge } from "../src/voice-service/bridge";
import { Hearing } from "../src/voice-service/hearing";
import { Speech } from "../src/voice-service/speech";

const callId = "22222222-2222-4222-8222-222222222222";
test("hearing dates a turn from RTP time, requires 200 ms of voice, and ends on silence", () => {
  let clock = 1000;
  let voices = 0;
  const turns: { startMs: number; endMs: number; pcm: Buffer }[] = [];
  const h = new Hearing({
    now: () => clock,
    onVoice() {
      voices++;
    },
    onLost() {},
    onTurn(t) {
      turns.push(t);
    },
    invalid() {},
  });
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 4)), i * 2);
  const send = (frame: Buffer, n: number) => {
    clock = 1000 + n * 20;
    h.packet(encoder.encode(frame, 320), n * 960);
  };
  for (let i = 0; i < 12; i++) send(pcm, i);
  expect(voices).toBe(1);
  for (let i = 12; i < 45; i++) send(Buffer.alloc(640), i);

  expect(turns.length).toBe(1);
  expect(turns[0]?.startMs).toBe(1000);
  expect(turns[0]?.endMs).toBeGreaterThan(1600);
  h.close();
  encoder.delete();
});

test("a line after a microphone's silence is dated when it was said, though the microphone's clock stood still", () => {
  let clock = 0;
  const starts: number[] = [];
  const h = new Hearing({
    now: () => clock,
    onVoice() {},
    onLost() {},
    onTurn: (t) => starts.push(t.startMs),
    invalid() {},
  });
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 4)), i * 2);
  const frame = Buffer.from(encoder.encode(pcm, 320));
  let n = 0;
  const say = () => {
    for (let i = 0; i < 15; i++, clock += 20) h.packet(frame, n++ * 960);
    clock += 1600;
    h.tick();
  };
  say();
  clock = 60_000;
  say();
  expect(starts).toEqual([0, 60_000]);
  h.close();
  encoder.delete();
});

test("the empty packets a browser measures its connection with aren't silence: they never end a sentence", () => {
  let clock = 0;
  const turns: number[] = [];
  const h = new Hearing({
    now: () => clock,
    onVoice() {},
    onLost() {},
    onTurn: (t) => turns.push(t.pcm.length / 640),
    invalid() {},
  });
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const silent = Buffer.from(encoder.encode(Buffer.alloc(640), 320));
  const pcm = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 4)), i * 2);
  const loud = Buffer.from(encoder.encode(pcm, 320));
  for (let n = 0; n < 40; n++, clock += 20) {
    h.packet(loud, n * 960);
    if (n >= 15 && n < 25) h.packet(Buffer.alloc(0), n * 960);
  }
  expect(turns).toEqual([]);
  for (let n = 40; n < 80; n++, clock += 20) h.packet(silent, n * 960);
  expect(turns.length).toBe(1);
  h.close();
  encoder.delete();
});

test("a network that stops for a second in the middle of a sentence doesn't cut it in two", () => {
  let clock = 0;
  const turns: number[] = [];
  const h = new Hearing({
    now: () => clock,
    onVoice() {},
    onLost() {},
    onTurn: (t) => turns.push(t.pcm.length / 640),
    invalid() {},
  });
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 4)), i * 2);
  const silent = Buffer.from(encoder.encode(Buffer.alloc(640), 320));
  const loud = Buffer.from(encoder.encode(pcm, 320));
  let n = 0;
  const send = (frame: Buffer, frames: number) => {
    for (let i = 0; i < frames; i++, clock += 20) h.packet(frame, n++ * 960);
  };
  send(loud, 20);
  for (let i = 0; i < 10; i++, clock += 100) h.tick();
  send(loud, 20);
  send(silent, 40);
  expect(turns.length).toBe(1);
  expect(turns[0]).toBeGreaterThanOrEqual(40);
  h.close();
  encoder.delete();
});

test("a voice over a noisy room is heard, and the noise alone never is", () => {
  let clock = 0;
  const turns: number[] = [];
  const h = new Hearing({
    now: () => clock,
    onVoice() {},
    onLost() {},
    onTurn: (t) => turns.push(t.pcm.length),
    invalid() {},
  });
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  let n = 0;
  const send = (loud: number, frames: number) => {
    for (let k = 0; k < frames; k++, n++) {
      const pcm = Buffer.alloc(640);
      for (let i = 0; i < 320; i++) pcm.writeInt16LE(Math.round(loud * Math.sin((n * 320 + i) / 4)), i * 2);
      clock = n * 20;
      h.packet(encoder.encode(pcm, 320), n * 960);
    }
  };
  send(500, 500);
  expect(turns.length).toBe(0);
  send(6000, 30);
  send(500, 40);
  expect(turns.length).toBe(1);
  h.close();
  encoder.delete();
});

test("speech streams complete 20 ms PCM frames before the response ends", async () => {
  let finish: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(961));
      finish = () => {
        controller.enqueue(new Uint8Array(959));
        controller.close();
      };
    },
  });
  const requests: Record<string, unknown>[] = [];
  const speech = new Speech({
    url: "http://speech.example.com/v1",
    model: "voice",
    voices: "clear:feminine",
    fetch: (async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response(body);
    }) as typeof fetch,
  });
  const frames = speech.frames("Hello.", "clear", "slower", new AbortController().signal);
  expect((await frames.next()).value?.length).toBe(960);
  finish?.();
  expect((await frames.next()).value?.length).toBe(960);
  expect((await frames.next()).done).toBe(true);
  expect(requests[0]).toMatchObject({ response_format: "pcm", speed: 0.85 });
});

test("bridge retries the same batch before later events and does not lose a split reply line", async () => {
  const batches: unknown[] = [];
  let attempts = 0;
  const bridge = new Bridge({
    url: "http://bridge.example.com",
    token: "fake",
    orgId: callId,
    log: createLogger("error"),
    sleep: async () => {},
    fetch: (async (url, init) => {
      if (String(url).endsWith("/events")) {
        batches.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: ++attempts === 1 ? 503 : 200 });
      }
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"delta":"Hel'));
            c.enqueue(new TextEncoder().encode('lo."}\n{"done":true}\n'));
            c.close();
          },
        }),
      );
    }) as typeof fetch,
  });
  bridge.event({ id: "first", type: "activity", callId, at: new Date().toISOString() });
  await bridge.flush();
  expect(batches.length).toBe(2);
  expect(batches[1]).toEqual(batches[0]);
  const deltas: string[] = [];
  for await (const text of bridge.reply(
    {
      callId,
      agentId: callId,
      system: "Speak.",
      messages: [{ role: "user", content: "Own prompt" }],
      maxTokens: 100,
      speaker: "u:ada",
      lang: "en",
    },
    new AbortController().signal,
  ))
    deltas.push(text);
  expect(deltas).toEqual(["Hello."]);
  await bridge.close();
});
