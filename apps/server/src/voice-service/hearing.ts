import OpusScript from "opusscript";

/** One stretch of someone talking, from their first loud moment until its words are known (`Turn`) or it is lost. */
export type Voice = object;
export type Turn = { voice: Voice; pcm: Buffer; startMs: number; endMs: number };
/** Voice this long is someone talking, not a click. */
const VOICE_MS = 200;
/** A pause this long ends a turn. Someone who goes on after it is heard out: the answer waits (`Talker.settle`). */
const PAUSE_MS = 600;
/** Nothing at all from a microphone, not even silence, is the network's doing or a device gone: given longer. */
const LOST_MS = 1500;
const LONGEST_MS = 20_000;
/** Kept from before the voice was loud enough: words start softly. */
const LEAD_FRAMES = 10;

/** One decoder per person's microphone. RTP timestamps, rather than packet arrival jitter, date the turn. */
export class Hearing {
  private readonly opus = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  private frames: Buffer[] = [];
  private lead: Buffer[] = [];
  /** The room's own noise: falls at once and rises slowly, so a fan is never taken for a voice. */
  private floor = 0.004;
  private start = 0;
  private end = 0;
  private voiced = 0;
  private silence = 0;
  private lastPacket = 0;
  private first?: { timestamp: number; at: number };
  private voice: Voice | null = null;
  private closed = false;
  constructor(
    private readonly options: {
      now(): number;
      /** Each one ends in `onTurn` or `onLost`, once: agents hold their voice until it does. */
      onVoice(voice: Voice): void;
      onTurn(turn: Turn): void;
      onLost(voice: Voice): void;
      invalid(): void;
    },
  ) {}
  packet(payload: Buffer, timestamp: number) {
    // Browsers send empty packets among the voice's to measure the connection: decoded, each would be silence.
    if (this.closed || !payload.length) return;
    let pcm: Buffer;
    try {
      pcm = this.opus.decode(payload);
    } catch {
      this.options.invalid();
      return;
    }
    const now = this.options.now();
    const dated = () => (this.first ? this.first.at + ((timestamp - this.first.timestamp) >>> 0) / 48 : Number.NaN);
    // A microphone that sent nothing for a while doesn't always move its clock: the call's does.
    if (!(Math.abs(dated() - now) <= 500)) this.first = { timestamp, at: now };
    this.pcm(pcm, dated());
  }
  private pcm(pcm: Buffer, at: number) {
    this.lastPacket = this.options.now();
    const ms = pcm.length / 32;
    let energy = 0;
    for (let i = 0; i < pcm.length; i += 2) energy += (pcm.readInt16LE(i) / 32768) ** 2;
    const level = Math.sqrt(energy / (pcm.length / 2));
    this.floor = Math.min(level, Math.max(this.floor, 0.0005) * 1.0015);
    const voice = level >= Math.max(0.01, this.floor * 3);
    if (voice) {
      if (!this.frames.length) this.start = at;
      this.voiced += ms;
      this.silence = 0;
    } else this.silence += ms;
    if (!this.frames.length) {
      if (!voice) {
        this.lead.push(Buffer.from(pcm));
        if (this.lead.length > LEAD_FRAMES) this.lead.shift();
        return;
      }
      this.frames = this.lead;
      this.lead = [];
    }
    this.frames.push(Buffer.from(pcm));
    this.end = at + ms;
    if (!this.voice && this.voiced >= VOICE_MS) {
      this.voice = {};
      this.options.onVoice(this.voice);
    }
    if (this.silence >= PAUSE_MS || this.end - this.start >= LONGEST_MS) this.finish();
  }
  tick() {
    if (this.frames.length && this.options.now() - this.lastPacket >= LOST_MS) this.finish();
  }
  private finish() {
    const { voice, frames } = this;
    this.frames = [];
    this.voiced = this.silence = 0;
    this.voice = null;
    if (!voice) return;
    this.options.onTurn({
      voice,
      pcm: Buffer.concat(frames),
      startMs: Math.round(this.start),
      endMs: Math.round(this.end),
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.frames = [];
    if (this.voice) this.options.onLost(this.voice);
    this.opus.delete();
  }
}

/** Providers accept WAV; the call keeps only its in-memory PCM. */
export function wav(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
