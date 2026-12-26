import type { CallPace, SpeechEngine, VoiceWord } from "@agenteschat/adapters";
import { createSpeechEngine, SPEECH_PROVIDERS } from "@agenteschat/adapters";
import type { VoiceConfig } from "@agenteschat/config";

export function hearingEngines(config: VoiceConfig, http: typeof fetch = fetch): SpeechEngine[] {
  const keys = {
    assemblyai: config.ASSEMBLYAI_API_KEY,
    elevenlabs: config.ELEVENLABS_API_KEY,
    soniox: config.SONIOX_API_KEY,
    groq: config.GROQ_API_KEY,
    openai: config.OPENAI_SPEECH_API_KEY,
    deepinfra: config.DEEPINFRA_API_KEY,
    local: config.LOCAL_SPEECH_API_KEY,
  };
  const selected = config.SPEECH_ENGINES?.split(",").map((v) => v.trim()) ?? SPEECH_PROVIDERS;
  return selected.flatMap((id) => {
    const provider = SPEECH_PROVIDERS.find((p) => p === id);
    if (!provider) return [];
    const engine = createSpeechEngine(
      provider,
      {
        apiKey: keys[provider],
        ...(provider === "local"
          ? {
              baseUrl: config.LOCAL_SPEECH_URL,
              model: config.LOCAL_SPEECH_MODEL,
              warm: config.LOCAL_SPEECH_WARM === "on",
            }
          : {}),
      },
      { fetch: http },
    );
    return engine ? [engine] : [];
  });
}
/** How fast voices speak until a sentence's whole sound tells: about 15 characters a second of 48,000 bytes. */
const BYTES_PER_CHARACTER = 3200;

/** One sentence's sound, made ahead of its turn (once `after` is over) and kept until it plays. */
export class Clip {
  played = 0;
  /** Every frame is here, or none more will come. */
  readonly whole: Promise<void>;
  private readonly made: Buffer[] = [];
  private bytes = 0;
  private ended = false;
  private failed: unknown;
  private wake?: () => void;
  constructor(
    readonly text: string,
    source: () => AsyncIterable<Buffer>,
    after: Promise<void> = Promise.resolve(),
  ) {
    this.whole = after.then(async () => {
      try {
        for await (const frame of source()) {
          this.made.push(frame);
          this.bytes += frame.length;
          this.wake?.();
        }
      } catch (error) {
        this.failed = error;
      }
      this.ended = true;
      this.wake?.();
    });
  }
  async *frames() {
    for (let i = 0; ; i++) {
      while (!this.made[i] && !this.ended)
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      const frame = this.made[i];
      if (!frame) {
        if (this.failed) throw this.failed;
        return;
      }
      yield frame;
    }
  }
  /** How much of the sentence played, from 0 to 1. */
  share() {
    return Math.min(1, this.played / (this.ended ? this.bytes || 1 : this.text.length * BYTES_PER_CHARACTER));
  }
}

export class Speech {
  readonly voices: VoiceWord[];
  constructor(
    private readonly options: { url: string; key?: string; model: string; voices: string; fetch?: typeof fetch },
  ) {
    this.voices = options.voices.split(",").map((voice) => {
      const [id = "", kind] = voice.split(":");
      return { id, word: id, kind: kind === "feminine" || kind === "masculine" ? kind : null };
    });
  }
  private async request(text: string, voice: string, pace: CallPace, format: "pcm" | "mp3", signal?: AbortSignal) {
    const res = await (this.options.fetch ?? fetch)(`${this.options.url.replace(/\/+$/, "")}/audio/speech`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.options.key ? { authorization: `Bearer ${this.options.key}` } : {}),
      },
      body: JSON.stringify({
        model: this.options.model,
        input: text,
        voice,
        response_format: format,
        speed: pace === "slower" ? 0.85 : pace === "faster" ? 1.15 : 1,
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    });
    if (!res.ok || !res.body) throw new Error(`speech endpoint ${res.status}`);
    return res;
  }
  async *frames(text: string, voice: string, pace: CallPace, signal: AbortSignal): AsyncGenerator<Buffer> {
    const res = await this.request(text, voice, pace, "pcm", signal);
    const reader = res.body?.getReader();
    if (!reader) return;
    let pending = Buffer.alloc(0);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (value) pending = Buffer.concat([pending, value]);
        while (pending.length >= 960) {
          yield Buffer.from(pending.subarray(0, 960));
          pending = pending.subarray(960);
        }
        if (done) break;
      }
      if (pending.length) {
        const last = Buffer.alloc(960);
        pending.copy(last);
        yield last;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  async preview(voice: string, lang: string, pace: CallPace) {
    if (!this.voices.some((v) => v.id === voice)) return null;
    const res = await this.request(
      lang.startsWith("pt") ? "Olá. Esta é a minha voz." : "Hello. This is my voice.",
      voice,
      pace,
      "mp3",
    );
    return { body: await res.arrayBuffer(), contentType: "audio/mpeg" };
  }
}
