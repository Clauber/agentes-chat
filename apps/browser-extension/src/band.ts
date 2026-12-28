import type { Bars, Chord, Press, Tempo, Tone } from "@agenteschat/adapters/browser-music";
import { chordsUnder } from "./harmony";

/** What the players do with their hands, and the keys with it. */
export interface Hands<P> {
  /** Goes to these keys, to be on them in so many milliseconds. */
  reach(player: P, keys: number[], ms: number): void;
  /** It lands on them. */
  strike(player: P, keys: number[]): void;
  key(key: number, down: boolean): void;
  /** This key, or the same note where the keyboard has it. */
  near(key: number): number | undefined;
  /** One beat of the count before the first bar. */
  beat(player: P): void;
  /** It has nothing left to play. */
  rest(player: P): void;
}
export interface Clock {
  now(): number;
  /** Does it at that time, unless what this gives back is called before. */
  at(time: number, then: () => void): () => void;
}
/** Bars for the band, with the request they are of and who is on that. */
export interface Lines<P> extends Bars, Partial<Tempo> {
  piece: string;
  band: P[];
}

/** One that hasn't written a bar yet is waited for this long, from the first line on. Of a piece that ended before, less. */
const GATHER_MS = { first: 3_000, again: 700 };
/** And whoever has the tune this long, by those who only go along with it. */
const TUNE_MS = 10_000;
/** The count is one bar, or two beats where that takes longer than this. */
const COUNT_MS = 1_500;
/** A bar is laid out so long before it begins: a tempo or a line that comes until then is still for it. */
const AHEAD_MS = 350;
/** A hand leaps for as long as it has between two notes, and no longer than this. */
const LEAP_MS = 320;
/** Later than this, a note is left out: played late, it is wrong twice. */
const LATE_MS = 120;
/** Before a note's time ends its key goes up, for this much of the note and of no more than a beat, to be pressed again. */
const UP = 0.12;
const UP_MS = 25;
const DOWN_MS = 30;
/** A finger is on the key already: it is let go for so long, and struck again. */
const AGAIN_MS = 15;
const USUAL = { tempo: 120, beats: 4 };
/** With no tune under way, those who go along play so many bars, over the chords half of all songs have. */
const ALONE = 16;
const CHORDS: Chord[] = [
  [0, 4, 7],
  [9, 0, 4],
  [5, 9, 0],
  [7, 11, 2, 5],
];
const TONES: Tone["of"][] = ["R", "T", "V", "S"];

type Named = { at: number; chord: Chord }[];
interface Part {
  bars: Map<number, Press[]>;
  /** The last bar it wrote: a line that names none goes on after it. */
  last: number;
  /** What it plays again and again, for as long as the others have bars. */
  loops: Pick<Bars, "bars" | "chords">[];
}
interface Piece<P> {
  id: string;
  parts: Map<P, Part>;
  /** The chords somebody wrote for a bar, and those the tune is heard to have. */
  named: Map<number, Named>;
  heard?: Map<number, Named>;
  /** Whoever was the first to write a tempo sets it for all: from which bar on it goes how fast. */
  leader?: P;
  paces: Map<number, Tempo>;
  /** How fast all that is still to be played of it goes, since somebody asked for that while it was. */
  tempo?: number;
  /** Who is on the request and hasn't written yet, and since when they are waited for. */
  awaited: Set<P>;
  since: number;
  /** Its first bar. When it ended before all of it was written, the first of the rest. */
  from: number;
}
interface Laid<P> {
  piece: Piece<P>;
  bar: number;
  at: number;
  beat: number;
  ends: number;
}

const firstOf = (bars: Iterable<number>) => Math.min(...bars);
const lastOf = (bars: Iterable<number>) => Math.max(...bars);
const written = <P>({ parts }: Piece<P>) => [...parts.values()].flatMap(({ bars }) => [...bars.keys()]);
/** All the bars it has. Who goes along with a tune plays those that this leaves out too: before it begins, and inside. */
function barsOf<P>(piece: Piece<P>): number[] {
  const bars = written(piece);
  if (![...piece.parts.values()].some(({ loops }) => loops.length)) return bars;
  const [first, last] = [firstOf([piece.from, ...bars]), bars.length ? lastOf(bars) : ALONE];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}
/** Which of so many bars that go on again and again a bar has. The one before the first has the last. */
const turn = (bar: number, of: number) => (((bar - 1) % of) + of) % of;
const again = <T>(bars: T[], bar: number) => bars[turn(bar, bars.length)];
const lastBy = (named: Named | undefined, beat: number) => named?.findLast(({ at }) => at <= beat)?.chord;
/** How fast a bar goes. Those before a tune begins go as it does. */
function paceOf<P>({ paces, tempo }: Piece<P>, bar: number) {
  const all = [...paces.keys()];
  const until = all.filter((from) => from <= bar);
  const { beats = USUAL.beats, ...pace } = paces.get(until.length ? lastOf(until) : firstOf(all)) ?? USUAL;
  return { beats, tempo: tempo ?? pace.tempo };
}
/** The chord at a beat: the one somebody wrote there, what the tune is heard to have, or what those who loop go by. */
function chordAt<P>(piece: Piece<P>, bar: number, beat: number): Chord {
  const said = lastBy(piece.named.get(bar), beat);
  if (said) return said;
  if (!piece.heard) {
    const tune = new Map<number, Press[]>();
    for (const { bars } of piece.parts.values())
      for (const [at, presses] of bars) {
        const own = presses.filter(({ keys }) => keys.length);
        if (own.length) tune.set(at, [...(tune.get(at) ?? []), ...own]);
      }
    piece.heard = tune.size ? chordsUnder(tune, paceOf(piece, bar).beats) : new Map();
  }
  const heard = lastBy(piece.heard.get(bar), beat);
  if (heard) return heard;
  for (const { loops } of piece.parts.values())
    for (const { bars, chords = [] } of loops) {
      const loop = chords.filter((one) => one.bar === turn(bar, bars.length));
      const named = lastBy(loop, beat);
      if (named) return named;
    }
  return again(CHORDS, bar) as Chord;
}

/**
 * Those that play an instrument of the page together (ADR 0341 §7). Each writes its bars when it has them, and one clock
 * plays them all: who is on one request begins at once, whoever is late comes in at the bar that is being played, and
 * what a later request brings begins as the last bar before it ends. Nobody waits for a model between two notes.
 */
export class Band<P> {
  /** The one being played, or gathered for, and those after it. */
  private pieces: Piece<P>[] = [];
  /** When the next bar to lay out begins, and which it is. None: nobody plays yet. */
  private next?: { at: number; bar: number };
  private laid: Laid<P>[] = [];
  private wakes?: () => void;
  /** The pieces that are over: up to which bar, and who goes on in it when more of one comes. */
  private ended = new Map<string, { last: number; parts: Map<P, Part> }>();
  /** The last tempo asked for while they played, and in which request. */
  private paced?: { piece: string; tempo: number };
  /** What each still has to do, what it has pressed, and when it presses last. */
  private due = new Map<P, Set<() => void>>();
  private down = new Map<P, Map<number, () => void>>();
  private pressed = new Map<P, number>();
  private fingers = new Map<number, { count: number; since: number }>();
  constructor(
    private hands: Hands<P>,
    private clock: Clock,
  ) {}

  /**
   * A line of somebody's. What it wrote for the same bars before sounds with it, as two hands do. It says which bars
   * these are by their numbers, and the first that can still be played, when some of its piece are `over` or all are.
   */
  write(
    player: P,
    { piece: id, band, from, all, bars, chords = [], tempo, beats }: Lines<P>,
  ): { from: number; to: number; next: number; over?: boolean } {
    const now = this.clock.now();
    const over = this.ended.get(id);
    let piece = this.pieces.find((one) => one.id === id);
    const its = piece?.parts.get(player) ?? over?.parts.get(player);
    const part: Part = its ?? { bars: new Map(), last: 0, loops: [] };
    const first = all ? 1 : (from ?? part.last + 1);
    const to = first + bars.length - 1;
    if (all) part.loops.push({ bars, chords });
    else part.last = to;
    if (!piece) {
      // Played after the others, it would be all by itself.
      if (over && (all || to <= over.last)) {
        over.parts.set(player, part);
        return { from: first, to, next: over.last + 1, over: true };
      }
      const parts = new Map([...(over?.parts ?? [])].filter(([, { loops }]) => loops.length));
      const awaited = new Set([...band, player].filter((one) => !parts.has(one)));
      piece = { id, parts, named: new Map(), paces: new Map(), awaited, since: now, from: (over?.last ?? 0) + 1 };
      this.pieces.push(piece);
    }
    // Who goes along with a tune takes its tempo too.
    const led = piece.leader === undefined || (!all && !piece.parts.get(piece.leader)?.bars.size);
    if (tempo && led && piece.leader !== player) {
      piece.leader = player;
      piece.paces.clear();
    }
    if (tempo && piece.leader === player) piece.paces.set(first, { tempo, beats });
    /** Those who go along with this tune couldn't wait for it any longer: what they played until now leads to it. */
    const enters = !all && !!this.next && piece === this.pieces[0] && !written(piece).length;
    piece.parts.set(player, part);
    piece.awaited.delete(player);
    piece.heard = undefined;
    if (!all) {
      for (const [i, bar] of bars.entries())
        if (!over || first + i > over.last) part.bars.set(first + i, [...(part.bars.get(first + i) ?? []), ...bar]);
      for (const { bar, ...one } of chords)
        piece.named.set(first + bar, [...(piece.named.get(first + bar) ?? []), one]);
    }
    // It takes its place while the others are waited for.
    const [keys] = this.opening(piece, player);
    if (!this.next && piece === this.pieces[0] && keys) this.hands.reach(player, keys, LEAP_MS);
    if (enters && this.next) this.next = { ...this.next, bar: first };
    else
      for (const laid of this.laid)
        if (laid.piece === piece)
          this.perform(player, (all ? again(bars, laid.bar) : bars[laid.bar - first]) ?? [], laid);
    const sounds = this.laid.find(({ ends }) => ends > now);
    const next = sounds?.piece === piece && !enters ? sounds.bar : 0;
    this.goOn();
    return { from: first, to, next };
  }

  /** Until the end of what there is to play, from the next bar on. The first of a request says it for all of them. */
  pace(piece: string, tempo: number): number | undefined {
    if (!this.pieces.length) return;
    if (this.paced?.piece === piece) return this.paced.tempo;
    this.paced = { piece, tempo };
    for (const one of this.pieces) one.tempo = tempo;
    this.goOn();
    return tempo;
  }

  /** It plays no more of what it wrote. False: it had nothing left. */
  leaves(player: P): boolean {
    let plays = !!this.due.get(player)?.size;
    for (const { parts } of this.ended.values()) parts.delete(player);
    for (const { parts, awaited } of this.pieces) {
      awaited.delete(player);
      plays = parts.delete(player) || plays;
    }
    for (const drop of this.due.get(player) ?? []) drop();
    for (const up of [...(this.down.get(player)?.values() ?? [])]) up();
    this.due.delete(player);
    this.pressed.delete(player);
    if (plays) this.hands.rest(player);
    this.pieces = this.pieces.filter(({ parts }, i) => parts.size || (!i && this.next));
    this.goOn();
    return plays;
  }
  stop() {
    const players = new Set([...this.due.keys(), ...this.pieces.flatMap(({ parts }) => [...parts.keys()])]);
    this.pieces = [];
    for (const player of players) this.leaves(player);
  }

  /** What is being played: the bar, the last there is, how fast, and by whom. */
  playing(): { bar: number; last: number; tempo: number; players: P[] } | undefined {
    const now = this.clock.now();
    const [gathered] = this.pieces;
    const at = this.laid.find((one) => one.at <= now && one.ends > now) ?? this.laid.find((one) => one.ends > now);
    const [piece, bar] = [at?.piece ?? gathered, at?.bar ?? this.next?.bar];
    if (!piece?.parts.size || bar === undefined) return;
    return { bar, last: lastOf(barsOf(piece)), tempo: paceOf(piece, bar).tempo, players: [...piece.parts.keys()] };
  }

  /** All one plays in a bar. */
  private presses(piece: Piece<P>, player: P, bar: number): Press[] {
    const { bars, loops = [] } = piece.parts.get(player) ?? {};
    return [...(bars?.get(bar) ?? []), ...loops.flatMap((loop) => again(loop.bars, bar) ?? [])];
  }
  /** The keys of a press, once the bar's chord is known. */
  private keysOf(piece: Piece<P>, bar: number, { keys, tones = [], at }: Press): number[] {
    if (!tones.length) return keys;
    const chord = chordAt(piece, bar, at);
    const names = ({ of }: Tone) => (of === "X" ? chord : [chord[TONES.indexOf(of)] ?? (chord[0] as number)]);
    const found = tones.flatMap((tone) =>
      names(tone).flatMap((name) => this.hands.near(12 * (tone.octave + 1) + name) ?? []),
    );
    return [...new Set([...keys, ...found])];
  }
  /** The first keys somebody presses, from this bar on. */
  private opening(piece: Piece<P>, player: P, from = 1): number[][] {
    const all = barsOf(piece)
      .filter((bar) => bar >= from)
      .sort((a, b) => a - b);
    for (const bar of new Set(all)) {
      const [first] = this.presses(piece, player, bar).sort((a, b) => a.at - b.at);
      if (first) return [this.keysOf(piece, bar, first)];
    }
    return [];
  }

  /** Lays out what is near, and looks again when the next bar is. */
  private goOn() {
    this.wakes?.();
    this.wakes = undefined;
    const now = this.clock.now();
    this.laid = this.laid.filter(({ ends }) => ends > now);
    while (this.pieces[0]) {
      const [piece, after] = this.pieces;
      if (!this.next) {
        const until = piece.since + (written(piece).length ? GATHER_MS[piece.from > 1 ? "again" : "first"] : TUNE_MS);
        if (piece.awaited.size && until > now) return this.wake(until);
        const bars = barsOf(piece);
        // Everybody left before it began.
        if (!bars.length) {
          this.pieces.shift();
          continue;
        }
        this.next = { bar: firstOf(bars), at: this.count(piece, firstOf(bars)) };
      }
      const { next } = this;
      if (next.at - AHEAD_MS > now) return this.wake(next.at - AHEAD_MS);
      const left = barsOf(piece).filter((bar) => bar >= next.bar);
      if (left.length) {
        const bar = firstOf(left);
        const { tempo, beats } = paceOf(piece, bar);
        const beat = 60_000 / tempo;
        const laid = { piece, bar, at: next.at, beat, ends: next.at + beat * beats };
        this.laid.push(laid);
        for (const player of piece.parts.keys()) this.perform(player, this.presses(piece, player, bar), laid);
        this.next = { bar: bar + 1, at: laid.ends };
        continue;
      }
      if (!after && next.at > now) return this.wake(next.at);
      const bars = written(piece);
      const parts = new Map([...piece.parts].map(([player, part]) => [player, { ...part, bars: new Map() }]));
      this.ended.set(piece.id, { last: bars.length ? lastOf(bars) : 0, parts });
      this.pieces.shift();
      this.next = after && { bar: firstOf(barsOf(after)), at: next.at };
      for (const player of piece.parts.keys())
        if (!after?.parts.has(player)) this.later(player, next.at, () => this.hands.rest(player));
    }
    this.next = undefined;
  }
  private wake(at: number) {
    this.wakes = this.clock.at(at, () => this.goOn());
  }

  /** The beats before the first bar, with everybody on their first keys. When that bar begins. */
  private count(piece: Piece<P>, bar: number) {
    const now = this.clock.now();
    const { tempo, beats } = paceOf(piece, bar);
    const beat = 60_000 / tempo;
    const all = beats * beat > COUNT_MS ? Math.min(2, beats) : beats;
    for (const player of piece.parts.keys()) {
      const [keys] = this.opening(piece, player, bar);
      if (keys) this.hands.reach(player, keys, Math.min(LEAP_MS, beat));
      for (let i = 0; i < all; i++) this.later(player, now + i * beat, () => this.hands.beat(player));
    }
    return now + all * beat;
  }

  /** One's notes in a bar, each at its time. What is past already isn't played after the others. */
  private perform(player: P, all: Press[], { piece, bar, at, beat }: Laid<P>) {
    const now = this.clock.now();
    const { beats } = paceOf(piece, bar);
    const presses = all.map((press) => ({ ...press, keys: this.keysOf(piece, bar, press) }));
    for (const on of [...new Set(presses.map((press) => press.at))].sort((a, b) => a - b)) {
      const time = at + on * beat;
      // Four beats that go along with a tune in three end with its bar.
      if (time < now || on >= beats) continue;
      const both = presses.filter((press) => press.at === on);
      const keys = [...new Set(both.flatMap((press) => press.keys))].sort((a, b) => a - b);
      const leap = Math.max(0, Math.min(LEAP_MS, (time - (this.pressed.get(player) ?? 0)) * 0.8));
      this.pressed.set(player, time);
      this.later(player, time - leap, () => this.hands.reach(player, keys, Math.max(0, time - this.clock.now())));
      this.later(player, time, () => {
        if (this.clock.now() - time > LATE_MS) return;
        this.hands.strike(player, keys);
        for (const key of keys) {
          const long = Math.max(...both.map((press) => (press.keys.includes(key) ? press.long : 0)));
          const held = Math.max(DOWN_MS, long * beat - Math.max(UP_MS, Math.min(1, long) * beat * UP));
          this.later(player, time + held, this.press(player, key));
        }
      });
    }
  }
  private later(player: P, time: number, then: () => void) {
    const due = this.due.get(player) ?? new Set();
    this.due.set(player, due);
    const drop = this.clock.at(time, () => {
      due.delete(drop);
      then();
    });
    due.add(drop);
  }

  /** Puts a finger on a key. What it gives back takes it off, unless it was struck again since. */
  private press(player: P, key: number) {
    const mine = this.down.get(player) ?? new Map<number, () => void>();
    this.down.set(player, mine);
    const now = this.clock.now();
    const finger = this.fingers.get(key) ?? { count: 0, since: now };
    this.fingers.set(key, finger);
    if (!finger.count) this.hands.key(key, true);
    else if (now - finger.since > DOWN_MS) {
      this.hands.key(key, false);
      this.later(player, now + AGAIN_MS, () => finger.count && this.hands.key(key, true));
    }
    // Its own other hand may be on it.
    if (!mine.has(key)) finger.count++;
    finger.since = now;
    const up = () => {
      if (mine.get(key) !== up) return;
      mine.delete(key);
      if (--finger.count) return;
      this.fingers.delete(key);
      this.hands.key(key, false);
    };
    mine.set(key, up);
    return up;
  }
}
