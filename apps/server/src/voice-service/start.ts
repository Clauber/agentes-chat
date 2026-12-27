import type { MediaInput, VoiceAgentJoin, VoiceAgentNow, VoiceService } from "@agenteschat/adapters";
import { firstWords, VoiceServiceError } from "@agenteschat/adapters";
import { loadVoiceConfig, type VoiceConfig } from "@agenteschat/config";
import { createLogger, type Logger } from "../logger";
import { createVoiceApp } from "./app";
import { Bridge } from "./bridge";
import { Hearing, type Turn, type Voice, wav } from "./hearing";
import { Room, type Source } from "./sfu";
import { hearingEngines, Speech } from "./speech";
import { type Line, Talker } from "./talker";

type Call = {
  orgId: string;
  id: string;
  bridge: Bridge;
  room: Room;
  started: number;
  talkers: Map<string, Talker>;
  hearing: Map<string, Hearing>;
  lines: Line[];
  /** Who is talking, and what was said whose words aren't known yet. */
  voices: Set<Voice>;
  lastVoice: number;
  /** Counts what people said: an answer to anything but the last of it isn't started. */
  said: number;
  /** When someone was last told that their words couldn't be made out. */
  unheardAt: number;
  turns: Promise<void>;
  ending: boolean;
};
/** With no relay there is no credential to renew. The apps ask again 10 minutes before a join's end: never less. */
const JOIN_MS = 12 * 60 * 60_000;
/** As many as core chooses among when it is asked who answers (`/who`). */
const MAX_AGENTS = 12;
/** While the hearing server is down, noise too comes back as words not made out: not at each of them. */
const UNHEARD_EVERY_MS = 60_000;
/** 1.5 s of a turn's sound, its pause included: a shorter one with no words is a cough or something that fell. */
const COUGH_BYTES = 1.5 * 16_000 * 2;
const UNHEARD =
  "You couldn't make out what they just said: the server that turns speech into words failed, or doesn't know the language. Say so in one short sentence and ask them to say it again. Hand nothing over.";
const fail = (code: string, status: number) => new VoiceServiceError(code, status, code);

/** The first of `names` said in `text`, whole or by its first word: the judge of who answers takes it as a hint. */
export function nameIn(text: string, names: string[]) {
  const plain = (s: string) =>
    s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const said = new Set(plain(text));
  return names.find((name) => {
    const [first] = plain(name);
    return first !== undefined && said.has(first);
  });
}

export class VoiceHost implements VoiceService {
  readonly calls = new Map<string, Call>();
  private readonly bridges = new Map<string, Bridge>();
  private readonly speech: Speech;
  private readonly engines: ReturnType<typeof hearingEngines>;
  private readonly ports: [number, number];
  private devices = 0;
  constructor(
    private readonly configValue: VoiceConfig,
    private readonly log: Logger,
    private readonly options: { fetch?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    const ports = configValue.VOICE_MEDIA_PORTS.split("-").map(Number);
    this.ports = [ports[0] ?? 47100, ports[1] ?? 47199];
    this.speech = new Speech({
      url: configValue.VOICE_TTS_URL,
      key: configValue.VOICE_TTS_API_KEY,
      model: configValue.VOICE_TTS_MODEL,
      voices: configValue.VOICE_TTS_VOICES,
      fetch: options.fetch,
    });
    this.engines = hearingEngines(configValue, options.fetch);
  }
  private clock() {
    return this.options.now?.() ?? Date.now();
  }
  private bridge(orgId: string) {
    let bridge = this.bridges.get(orgId);
    if (!bridge) {
      bridge = new Bridge({
        url: this.configValue.VOICE_BRIDGE_URL,
        token: this.configValue.VOICE_BRIDGE_TOKEN,
        orgId,
        log: this.log,
        fetch: this.options.fetch,
      });
      this.bridges.set(orgId, bridge);
    }
    return bridge;
  }
  private call(orgId: string, callId: string, lost = false) {
    const call = this.calls.get(callId);
    if (!call) {
      if (lost) this.bridge(orgId).event({ id: crypto.randomUUID(), type: "room_finished", callId });
      throw fail("not_found", 404);
    }
    if (call.orgId !== orgId) throw fail("forbidden", 403);
    return call;
  }
  async health() {
    return { ok: true, version: "1" };
  }
  async config() {
    return { calls: "on" as const, orgs: "all" as const, recording: "off" as const, ownAiOrgs: "all" as const };
  }
  async createCall(input: { callId: string; orgId: string; kind: "dm" | "channel"; title: string }) {
    if (this.calls.has(input.callId)) {
      this.call(input.orgId, input.callId);
      return;
    }
    const bridge = this.bridge(input.orgId);
    const started = this.clock();
    const call: Call = {
      id: input.callId,
      orgId: input.orgId,
      bridge,
      started,
      talkers: new Map(),
      hearing: new Map(),
      lines: [],
      voices: new Set(),
      lastVoice: 0,
      said: 0,
      unheardAt: Number.NEGATIVE_INFINITY,
      turns: Promise.resolve(),
      ending: false,
      room: new Room({
        address: this.configValue.VOICE_MEDIA_ADDRESS,
        ports: this.ports,
        now: () => this.clock(),
        reserve: () => {
          if (this.devices >= this.ports[1] - this.ports[0] + 1) return null;
          this.devices++;
          return () => {
            this.devices--;
          };
        },
        changed: (list) => bridge.event({ id: crypto.randomUUID(), type: "media", callId: input.callId, list }),
        participant: (identity, joined) => {
          bridge.event({
            id: crypto.randomUUID(),
            type: "participant",
            callId: input.callId,
            identity,
            joined,
            at: new Date(this.clock()).toISOString(),
          });
          if (!joined) {
            call.hearing.get(identity)?.close();
            call.hearing.delete(identity);
          }
        },
        source: (source) => this.hear(call, source),
      }),
    };
    this.calls.set(call.id, call);
    this.log.info("voice call opened", { callId: call.id, orgId: call.orgId });
  }
  private hear(call: Call, source: Source) {
    if (source.name !== "mic" || !source.identity.startsWith("u:")) return;
    call.hearing.get(source.identity)?.close();
    const hearing = new Hearing({
      now: () => this.clock() - call.started,
      onVoice: (voice) => {
        if (call.ending || !call.talkers.size) return;
        call.voices.add(voice);
        call.lastVoice = this.clock() - call.started;
        for (const talker of call.talkers.values()) talker.interrupt();
        call.bridge.event({
          id: crypto.randomUUID(),
          type: "activity",
          callId: call.id,
          at: new Date(this.clock()).toISOString(),
        });
      },
      onTurn: (turn) => {
        call.turns = call.turns
          .then(() => this.turn(call, source.identity, turn))
          .catch(() => this.log.warn("voice turn failed", { callId: call.id, orgId: call.orgId }));
      },
      // Their device left or came back with another microphone in the middle of a word.
      onLost: (voice) => {
        call.voices.delete(voice);
        for (const talker of call.talkers.values()) void talker.settle(source.identity, false);
      },
      invalid: () => this.log.warn("voice invalid packet", { callId: call.id, identity: source.identity }),
    });
    call.hearing.set(source.identity, hearing);
    source.packets.subscribe((packet) => {
      if (call.talkers.size) hearing.packet(packet.payload, packet.header.timestamp);
    });
  }
  private idle(call: Call) {
    return (
      !call.voices.size &&
      [...call.talkers.values()].every((t) => t.state.kind === "listening" || t.state.kind === "quiet")
    );
  }
  private line(call: Call, line: Line) {
    call.lines.push(line);
    if (call.lines.length > 100) call.lines.splice(0, call.lines.length - 100);
  }
  private async turn(call: Call, speaker: string, turn: Turn) {
    const person = call.room.person(speaker);
    // What is said while agents are still joining waits for the first that is in, or until none is left.
    while (!call.ending && call.talkers.size && ![...call.talkers.values()].some((t) => t.context)) await Bun.sleep(50);
    const first = [...call.talkers.values()].find((t) => t.context);
    const words =
      person && first && !call.ending
        ? await firstWords(
            this.engines,
            {
              audio: wav(turn.pcm),
              contentType: "audio/wav",
              language: person.locale,
              terms: first.context?.names ?? [],
              orgId: call.orgId,
              durationMs: turn.endMs - turn.startMs,
            },
            1200,
          ).catch(() => {
            this.log.warn("voice hearing failed", { callId: call.id, identity: speaker });
            return undefined;
          })
        : null;
    const text = words?.text.trim().slice(0, 4000) ?? "";
    call.voices.delete(turn.voice);
    // First, so that a line cut short is remembered before the words that cut it.
    for (const talker of call.talkers.values()) await talker.settle(speaker, Boolean(text));
    if (!person || !first || call.ending) return;
    // Undefined: the hearing server failed. Null: it refused the sound, as a language it doesn't know or no words.
    const unheard = words === undefined || (words === null && turn.pcm.length > COUGH_BYTES);
    const free = [...call.talkers.values()].find((t) => t.free);
    if (unheard && free && this.clock() - call.unheardAt > UNHEARD_EVERY_MS && this.idle(call)) {
      call.unheardAt = this.clock();
      void free.respond(speaker, UNHEARD).catch(() => this.log.warn("voice answer failed", { callId: call.id }));
    }
    if (!text) return;
    const said = ++call.said;
    call.lastVoice = this.clock() - call.started;
    call.bridge.event({
      id: crypto.randomUUID(),
      type: "utterances",
      callId: call.id,
      items: [{ speaker, text, lang: null, startMs: turn.startMs, endMs: turn.endMs }],
    });
    this.line(call, { speaker, name: person.name, text });
    const caption = { id: crypto.randomUUID(), speaker, text: text.slice(0, 2000), final: true, lang: null };
    void call.bridge
      .room(call.id, [{ from: first.identity, kind: "caption", caption }])
      .catch(() => this.log.warn("voice caption failed", { callId: call.id }));
    let answer: string[];
    if (call.room.people() === 1 && call.talkers.size === 1) answer = [first.join.agentId];
    else {
      const heard = nameIn(
        text,
        [...call.talkers.values()].map((t) => t.join.name),
      );
      const result = await call.bridge
        .who({
          callId: call.id,
          agentId: first.join.agentId,
          speaker: person.name,
          turn: text.slice(0, 2000),
          recent: call.lines.slice(-9, -1).map((line) => ({ from: line.name, text: line.text.slice(0, 1000) })),
          agents: [...call.talkers.values()].map((t) => ({
            agentId: t.join.agentId,
            name: t.join.name,
            role: t.join.role.slice(0, 300),
          })),
          ...(heard ? { possiblySaid: heard } : {}),
          people: [...call.room.sessions.values()]
            .filter((s) => s.identity.startsWith("u:"))
            .map((s) => s.name)
            .slice(0, 50),
        })
        .catch(() => {
          this.log.warn("voice who answers failed", { callId: call.id });
          return {
            answer: [...call.talkers]
              .filter(([, t]) => t.join.name === heard)
              .map(([id]) => id)
              .slice(0, 1),
          };
        });
      answer = result.answer;
    }
    void (async () => {
      for (const agentId of answer) {
        if (call.ending || call.said !== said) break;
        await call.talkers.get(agentId)?.respond(speaker);
      }
    })().catch(() => this.log.warn("voice answer failed", { callId: call.id }));
  }
  async token(orgId: string, callId: string, _input: Parameters<VoiceService["token"]>[2]) {
    this.call(orgId, callId, true);
    return { kind: "sfu" as const, iceServers: [], expiresAt: new Date(this.clock() + JOIN_MS).toISOString() };
  }
  async media(orgId: string, callId: string, input: MediaInput) {
    return this.call(orgId, callId, true).room.step(input);
  }
  async addAgent(orgId: string, callId: string, input: VoiceAgentJoin) {
    const call = this.call(orgId, callId);
    const existing = call.talkers.get(input.agentId);
    if (existing)
      return {
        state: existing.context ? ("joined" as const) : ("joining" as const),
        voice: "on" as const,
        voiceId: existing.voiceId,
      };
    if (call.talkers.size >= MAX_AGENTS) throw fail("call_full", 409);
    const voices = this.speech.voices;
    const here = [...call.talkers.values()].map((t) => t.voiceId);
    // One nobody in the call has, then one no agent of the workspace has, then one that suits its name. There may be
    // more agents than voices: then they share.
    const cost = (v: (typeof voices)[number]) =>
      (here.includes(v.id) ? 4 : 0) +
      (input.takenVoiceIds.includes(v.id) ? 2 : 0) +
      (v.kind === input.voiceHint ? 0 : 1);
    const chosen = voices.find((v) => v.id === input.voiceId) ?? [...voices].sort((a, b) => cost(a) - cost(b))[0];
    if (!chosen) throw fail("call_full", 409);
    const source = call.room.addAgent(`a:${input.agentId}`);
    const talker = new Talker(input, chosen.id, {
      callId,
      bridge: call.bridge,
      source,
      speech: this.speech,
      log: this.log,
      now: () => this.clock() - call.started,
      lines: () => call.lines,
      line: (line) => this.line(call, line),
      talking: () => call.voices.size > 0,
      idle: () => this.idle(call),
      lastVoice: () => call.lastVoice,
      sleep: this.options.sleep,
    });
    call.talkers.set(input.agentId, talker);
    call.room.mark(talker.identity, { quiet: false, screen: false, camera: true });
    void talker
      .start()
      .then(() => {
        if (call.ending || call.talkers.get(input.agentId) !== talker) return;
        call.bridge.event({
          id: crypto.randomUUID(),
          type: "agent_state",
          callId,
          agentId: input.agentId,
          state: "joined",
          voice: "on",
        });
        call.bridge.event({
          id: crypto.randomUUID(),
          type: "media",
          callId,
          identity: talker.identity,
          micOn: true,
          cameraOn: true,
          screenOn: false,
        });
      })
      .catch(() => {
        if (call.talkers.get(input.agentId) !== talker) return;
        call.talkers.delete(input.agentId);
        call.room.removeAgent(talker.identity);
        void talker.close().catch(() => {});
        call.bridge.event({
          id: crypto.randomUUID(),
          type: "agent_state",
          callId,
          agentId: input.agentId,
          state: "left",
          voice: "on",
          reason: "join_failed",
        });
        this.log.warn("voice agent join failed", { callId, agentId: input.agentId });
      });
    return { state: "joining" as const, voice: "on" as const, voiceId: chosen.id };
  }
  async removeAgent(orgId: string, callId: string, agentId: string) {
    const call = this.call(orgId, callId);
    const talker = call.talkers.get(agentId);
    if (!talker) return;
    call.talkers.delete(agentId);
    await talker.close().catch(() => this.log.warn("voice agent close failed", { callId, agentId }));
    call.room.removeAgent(talker.identity);
    call.bridge.event({ id: crypto.randomUUID(), type: "agent_state", callId, agentId, state: "left", voice: "on" });
  }
  async removePerson(orgId: string, callId: string, identity: string) {
    this.call(orgId, callId).room.removePerson(identity);
  }
  async quietAgent(orgId: string, callId: string, agentId: string, quiet: boolean) {
    const call = this.call(orgId, callId);
    await call.talkers.get(agentId)?.setQuiet(quiet);
    call.room.mark(`a:${agentId}`, { quiet });
  }
  async shareAgent(orgId: string, callId: string, agentId: string, on: boolean) {
    const call = this.call(orgId, callId);
    if (!call.talkers.has(agentId)) return;
    call.room.mark(`a:${agentId}`, { screen: on });
    call.bridge.event({
      id: crypto.randomUUID(),
      type: "media",
      callId,
      identity: `a:${agentId}`,
      micOn: null,
      cameraOn: null,
      screenOn: on,
    });
  }
  async agentNow(orgId: string, callId: string, agentId: string, now: VoiceAgentNow) {
    const call = this.call(orgId, callId);
    await call.talkers.get(agentId)?.update(now);
  }
  async mutePerson(orgId: string, callId: string, identity: string) {
    this.call(orgId, callId).room.mute(identity);
  }
  async say(
    orgId: string,
    callId: string,
    agentId: string,
    text: string,
    voiceId?: string | null,
    options?: { unposted?: boolean; askedBy?: string },
  ) {
    const call = this.call(orgId, callId);
    const talker = call.talkers.get(agentId);
    if (!talker) {
      if (text && options?.unposted) await call.bridge.chat({ callId, agentId, text, speaker: options.askedBy });
      return;
    }
    if (voiceId && this.speech.voices.some((v) => v.id === voiceId)) talker.voiceId = voiceId;
    await talker.say(text, options);
  }
  async hasCall(orgId: string, callId: string) {
    if (!this.calls.has(callId)) return false;
    this.call(orgId, callId);
    return true;
  }
  async people(orgId: string, callId: string) {
    return this.call(orgId, callId).room.people();
  }
  async endCall(orgId: string, callId: string): Promise<"ended" | "gone"> {
    if (!this.calls.has(callId)) return "gone";
    const call = this.call(orgId, callId);
    if (call.ending) return "ended";
    call.ending = true;
    for (const hearing of call.hearing.values()) hearing.close();
    for (const talker of call.talkers.values())
      await talker
        .close()
        .catch(() => this.log.warn("voice agent close failed", { callId, agentId: talker.join.agentId }));
    await call.room.close();
    call.bridge.event({ id: crypto.randomUUID(), type: "transcript_closed", callId });
    this.calls.delete(callId);
    this.log.info("voice call closed", { callId, orgId });
    return "ended";
  }
  async voices(_orgId: string) {
    return this.speech.voices;
  }
  async preview(
    _orgId: string,
    voiceId: string,
    lang: string,
    pace: Parameters<VoiceService["preview"]>[3] = "normal",
  ) {
    return this.speech.preview(voiceId, lang, pace);
  }
  async startRecording() {
    return "off" as const;
  }
  async stopRecording() {
    return "gone" as const;
  }
  async startSeat() {
    return "off" as const;
  }
  async endSeat() {
    return "gone" as const;
  }
  async writeInMeeting() {
    return "gone" as const;
  }
  async tick() {
    for (const call of this.calls.values()) {
      call.room.sweep();
      for (const hearing of call.hearing.values()) hearing.tick();
      for (const talker of call.talkers.values())
        void talker
          .tick()
          .catch(() => this.log.warn("voice talker tick failed", { callId: call.id, agentId: talker.join.agentId }));
    }
  }
  async flush() {
    await Promise.all([...this.bridges.values()].map((bridge) => bridge.flush()));
  }
  async close() {
    for (const call of [...this.calls.values()]) {
      await this.endCall(call.orgId, call.id);
      call.bridge.event({ id: crypto.randomUUID(), type: "room_finished", callId: call.id });
    }
    await Promise.all([...this.bridges.values()].map((bridge) => bridge.close()));
  }
}

export async function startVoice() {
  const config = loadVoiceConfig();
  const log = createLogger("info");
  const service = new VoiceHost(config, log);
  const app = createVoiceApp(service, config.VOICE_SERVICE_TOKEN);
  const server = Bun.serve({ hostname: "0.0.0.0", port: config.VOICE_SERVICE_PORT, fetch: app.fetch });
  const timer = setInterval(() => void service.tick(), 100);
  log.info("voice listening", { port: server.port });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    const limit = setTimeout(() => {
      log.error("voice shutdown timed out");
      process.exit(1);
    }, 8000);
    try {
      await service.close();
      await server.stop(true);
      clearTimeout(limit);
      process.exit(0);
    } catch {
      log.error("voice shutdown failed");
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
}
