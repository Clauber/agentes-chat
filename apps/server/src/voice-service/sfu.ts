import type {
  CallMarks,
  CallMediaList,
  CallTrack,
  Layer,
  MediaInput,
  MediaResponse,
  Sdp,
  TrackName,
} from "@agenteschat/adapters";
import { VoiceServiceError } from "@agenteschat/adapters";
import {
  Event,
  MediaStreamTrack,
  RTCPeerConnection,
  type RTCRtpTransceiver,
  type RtpPacket,
  useOPUS,
  useRepairedRtpStreamId,
  useSdesMid,
  useSdesRTPStreamId,
  useTransportWideCC,
  useVP8,
} from "werift";

type Owner = { kind: "device"; sessionId: string; transceiver: RTCRtpTransceiver } | { kind: "agent" };
/** Both a receiver and an agent write packets into the same source. */
export type Source = CallTrack & {
  kind: "audio" | "video";
  owner: Owner;
  packets: Event<[RtpPacket, string?]>;
  /** Whom alone its packets go to now; none: everyone. */
  only?: string;
  keyframe(layer?: Layer): void;
  stop(): void;
};
type Subscription = {
  source: Source;
  transceiver: RTCRtpTransceiver;
  track: MediaStreamTrack;
  layer?: Layer;
  pending?: Layer;
  stop(): void;
};
type Session = {
  id: string;
  identity: string;
  name: string;
  locale: string;
  pc: RTCPeerConnection;
  lastState: number;
  connected: boolean;
  subscriptions: Map<string, Subscription>;
  free: RTCRtpTransceiver[];
  release(): void;
};
export type MediaOptions = {
  address?: string;
  ports: [number, number];
  now(): number;
  reserve(): (() => void) | null;
  changed(list: CallMediaList): void;
  participant(identity: string, joined: boolean): void;
  source(source: Source): void;
};
/** The media list core takes has 100 members, and `MAX_AGENTS` of them may be agents. */
const MAX_PEOPLE = 88;
const fault = (code: string, status = 409) => new VoiceServiceError(code, status, code);
const keyOf = (identity: string, name: TrackName) => `${identity}/${name}`;
const local = (pc: RTCPeerConnection): Sdp => {
  if (!pc.localDescription) throw fault("media_gone", 404);
  // With no port left the library says nothing, and the device would wait for a sound that can't come.
  if (!/^a=candidate:/m.test(pc.localDescription.sdp)) throw fault("call_full");
  return { type: pc.localDescription.type as Sdp["type"], sdp: pc.localDescription.sdp };
};

export function createPeer(options: Pick<MediaOptions, "address" | "ports">) {
  return new RTCPeerConnection({
    bundlePolicy: "max-bundle",
    iceUseIpv6: false,
    iceServers: [],
    // The library asks a public STUN server when it is given none: seconds lost where it can't be reached, and a
    // server that means to keep its calls to itself told someone else about each.
    iceUseDefaultStunServer: false,
    icePortRange: options.ports,
    iceAdditionalHostAddresses: options.address ? [options.address] : [],
    headerExtensions: {
      audio: [Object.assign(useSdesMid(), { id: 4 }), Object.assign(useTransportWideCC(), { id: 3 })],
      video: [
        Object.assign(useSdesMid(), { id: 4 }),
        Object.assign(useSdesRTPStreamId(), { id: 10 }),
        Object.assign(useRepairedRtpStreamId(), { id: 11 }),
        Object.assign(useTransportWideCC(), { id: 3 }),
      ],
    },
    codecs: {
      audio: [useOPUS({ payloadType: 111, rtcpFeedback: [{ type: "transport-cc" }] })],
      video: [
        useVP8({
          payloadType: 96,
          rtcpFeedback: [
            { type: "nack" },
            { type: "nack", parameter: "pli" },
            { type: "ccm", parameter: "fir" },
            { type: "transport-cc" },
          ],
        }),
      ],
    },
  });
}

/** A bundle cannot give the same number two meanings. Keep the device's extension and codec ids in later offers. */
function learn(pc: RTCPeerConnection, sdp: string) {
  const ids = new Map([...sdp.matchAll(/^a=extmap:(\d+)(?:\/\w+)? (\S+)/gm)].map((m) => [m[2], Number(m[1])]));
  const pts = new Map(
    [...sdp.matchAll(/^a=rtpmap:(\d+) (opus|VP8)\//gim)].reverse().map((m) => [m[2]?.toLowerCase(), Number(m[1])]),
  );
  for (const kind of ["audio", "video"] as const) {
    for (const ext of pc.config.headerExtensions[kind] ?? []) ext.id = ids.get(ext.uri) ?? ext.id;
    for (const codec of pc.config.codecs[kind] ?? [])
      codec.payloadType = pts.get(codec.mimeType.split("/")[1]?.toLowerCase()) ?? codec.payloadType;
  }
}

/** The VP8 payload descriptor precedes the frame's keyframe bit. */
export function isKeyframe(payload: Buffer) {
  let i = 0;
  const first = payload[i++];
  if (first === undefined || !(first & 0x10) || first & 0x0f) return false;
  if (first & 0x80) {
    const ext = payload[i++];
    if (ext === undefined) return false;
    if (ext & 0x80) {
      const pic = payload[i++];
      if (pic !== undefined && pic & 0x80) i++;
    }
    if (ext & 0x40) i++;
    if (ext & 0x30) i++;
  }
  const frame = payload[i];
  return frame !== undefined && !(frame & 1);
}

export class Room {
  readonly sessions = new Map<string, Session>();
  readonly sources = new Map<string, Source>();
  readonly agents = new Set<string>();
  private readonly replaced = new Map<string, string>();
  private readonly steps = new Map<string, Promise<MediaResponse>>();
  private readonly marks: Record<string, CallMarks> = {};
  private version = 0;
  private changeQueued = false;
  private closed = false;
  constructor(readonly options: MediaOptions) {}

  list(): CallMediaList {
    return {
      version: this.version,
      members: [
        ...new Set(
          [...this.sessions.values()]
            .map((s) => s.identity)
            .filter((id) => id.startsWith("u:"))
            .concat([...this.agents]),
        ),
      ],
      tracks: [...this.sources.values()].map(({ identity, name, gen, muted, layers }) => ({
        identity,
        name,
        gen,
        muted,
        layers: [...layers],
      })),
      marks: Object.fromEntries(Object.entries(this.marks).map(([id, mark]) => [id, { ...mark }])),
    };
  }
  people() {
    return [...this.sessions.values()].filter((s) => s.identity.startsWith("u:")).length;
  }
  person(identity: string) {
    return [...this.sessions.values()].find((s) => s.identity === identity);
  }
  mark(identity: string, mark: CallMarks) {
    const next = { ...this.marks[identity], ...mark };
    if (JSON.stringify(next) === JSON.stringify(this.marks[identity])) return;
    this.marks[identity] = next;
    this.changed();
  }
  private changed() {
    this.version++;
    if (this.changeQueued || this.closed) return;
    this.changeQueued = true;
    queueMicrotask(() => {
      this.changeQueued = false;
      if (!this.closed) this.options.changed(this.list());
    });
  }
  addAgent(identity: string): Source {
    this.agents.add(identity);
    const source: Source = {
      identity,
      name: "mic",
      gen: ++this.version,
      muted: false,
      layers: [],
      kind: "audio",
      owner: { kind: "agent" },
      packets: new Event(),
      keyframe() {},
      stop() {
        source.packets.allUnsubscribe();
      },
    };
    this.setSource(source);
    return source;
  }
  removeAgent(identity: string) {
    this.agents.delete(identity);
    this.removeSource(keyOf(identity, "mic"));
    delete this.marks[identity];
    this.changed();
  }
  private setSource(source: Source) {
    this.removeSource(keyOf(source.identity, source.name));
    this.sources.set(keyOf(source.identity, source.name), source);
    this.options.source(source);
    this.changed();
  }
  private removeSource(key: string) {
    const source = this.sources.get(key);
    if (!source) return;
    source.stop();
    this.sources.delete(key);
    for (const session of this.sessions.values())
      for (const [mid, sub] of session.subscriptions) {
        if (sub.source !== source) continue;
        this.unsubscribe(session, mid);
      }
  }
  mute(identity: string) {
    const source = this.sources.get(keyOf(identity, "mic"));
    if (source) {
      source.muted = true;
      this.changed();
    }
  }
  removePerson(identity: string) {
    for (const s of [...this.sessions.values()]) if (s.identity === identity) this.drop(s);
  }
  sweep() {
    for (const s of [...this.sessions.values()]) if (this.options.now() - s.lastState >= 30_000) this.drop(s);
  }
  async close() {
    this.closed = true;
    for (const source of this.sources.values()) source.stop();
    this.sources.clear();
    await Promise.all([...this.sessions.values()].map((s) => this.drop(s)));
  }
  private drop(s: Session, notify = true): Promise<void> {
    if (!this.sessions.delete(s.id)) return Promise.resolve();
    for (const mid of [...s.subscriptions.keys()]) this.unsubscribe(s, mid);
    for (const [key, source] of this.sources)
      if (source.owner.kind === "device" && source.owner.sessionId === s.id) this.removeSource(key);
    delete this.marks[s.identity];
    s.release();
    if (notify && s.identity.startsWith("u:")) this.options.participant(s.identity, false);
    this.changed();
    return s.pc.close();
  }
  private unsubscribe(session: Session, mid: string) {
    const sub = session.subscriptions.get(mid);
    if (!sub) return;
    sub.stop();
    sub.transceiver.setDirection("inactive");
    sub.transceiver.sender.detachTrack();
    session.free.push(sub.transceiver);
    session.subscriptions.delete(mid);
  }
  /** What a device is answered or offered. One that got no way in is let go, for nothing more would come of it. */
  private async described(session: Session) {
    try {
      return local(session.pc);
    } catch (error) {
      await this.drop(session);
      throw error;
    }
  }
  private async publish(
    session: Session,
    offer: Sdp,
    tracks: { mid: string; name: TrackName; layers?: Layer[] }[],
    input: MediaInput,
  ): Promise<Sdp> {
    for (const track of tracks) {
      const permission =
        track.name === "mic"
          ? input.publish.audio
          : track.name === "screen"
            ? input.publish.screen
            : input.publish.video;
      if (!permission || input.identity.startsWith("r:")) throw fault("forbidden", 403);
    }
    // Reject an unlisted sender too: granting permission by the metadata alone would let a viewer publish sound.
    const sections = offer.sdp.split(/(?=^m=)/m).filter((m) => /^m=/.test(m));
    for (const section of sections) {
      if (!/^a=(?:sendonly|sendrecv)\r?$/m.test(section)) continue;
      const mid = /^a=mid:(.+)\r?$/m.exec(section)?.[1]?.trim();
      if (
        !tracks.some((t) => t.mid === mid) &&
        ![...this.sources.values()].some(
          (p) => p.owner.kind === "device" && p.owner.sessionId === session.id && p.owner.transceiver.mid === mid,
        )
      )
        throw fault("forbidden", 403);
    }
    learn(session.pc, offer.sdp);
    await session.pc.setRemoteDescription(offer);
    if (this.closed || !this.sessions.has(session.id)) throw fault("media_gone", 404);
    for (const track of tracks) {
      const tr = session.pc.getTransceivers().find((t) => t.mid === track.mid);
      if (!tr || tr.kind !== (track.name === "mic" ? "audio" : "video")) throw fault("invalid_track", 400);
      const off: (() => void)[] = [];
      const source: Source = {
        identity: session.identity,
        name: track.name,
        gen: this.version + 1,
        muted: false,
        layers: track.layers ?? [],
        kind: tr.kind as "audio" | "video",
        owner: { kind: "device", sessionId: session.id, transceiver: tr },
        packets: new Event(),
        keyframe(layer) {
          for (const t of tr.receiver.tracks)
            if (t.ssrc && (!layer || !t.rid || t.rid === layer)) void tr.receiver.sendRtcpPLI(t.ssrc).catch(() => {});
        },
        stop() {
          for (const stop of off) stop();
          source.packets.allUnsubscribe();
        },
      };
      const hook = (t: MediaStreamTrack) =>
        off.push(
          t.onReceiveRtp.subscribe((rtp) => {
            if (!source.muted) source.packets.execute(rtp, t.rid);
          }).unSubscribe,
        );
      for (const t of tr.receiver.tracks) hook(t);
      off.push(tr.onTrack.subscribe(hook).unSubscribe);
      this.setSource(source);
    }
    await session.pc.setLocalDescription(await session.pc.createAnswer());
    return this.described(session);
  }
  async step(input: MediaInput): Promise<MediaResponse> {
    const previous = this.steps.get(input.identity) ?? Promise.resolve();
    const step = previous.catch(() => {}).then(() => this.takeStep(input));
    this.steps.set(input.identity, step);
    try {
      return await step;
    } catch (error) {
      if (error instanceof Error && /EADDRINUSE|no available port/i.test(error.message)) throw fault("call_full");
      throw error;
    } finally {
      if (this.steps.get(input.identity) === step) this.steps.delete(input.identity);
    }
  }
  private async takeStep(input: MediaInput): Promise<MediaResponse> {
    if (this.closed) throw fault("media_gone", 404);
    this.sweep();
    const { request: req, identity } = input;
    const mine = [...this.sessions.values()].filter((s) => s.identity === identity);
    if (req.op === "open") {
      if (req.sessionId && this.replaced.get(req.sessionId) === identity) throw fault("media_replaced");
      for (const old of mine) {
        if (old.id !== req.sessionId) this.replaced.set(old.id, identity);
        await this.drop(old, false);
      }
      if (identity.startsWith("u:") && this.people() >= MAX_PEOPLE) throw fault("call_full");
      const release = this.options.reserve();
      if (!release) throw fault("call_full");
      const session: Session = {
        id: crypto.randomUUID(),
        identity,
        name: input.name,
        locale: input.locale ?? "en",
        pc: createPeer(this.options),
        lastState: this.options.now(),
        connected: false,
        subscriptions: new Map(),
        free: [],
        release,
      };
      this.sessions.set(session.id, session);
      session.pc.connectionStateChange.subscribe((state) => {
        if (state !== "connected" || session.connected || !this.sessions.has(session.id)) return;
        session.connected = true;
        if (identity.startsWith("u:")) this.options.participant(identity, true);
      });
      try {
        const answer = req.offer ? await this.publish(session, req.offer, req.tracks ?? [], input) : null;
        this.changed();
        return { op: "open", sessionId: session.id, answer, ...this.list() };
      } catch (error) {
        await this.drop(session);
        if (error instanceof Error && /port|EADDRINUSE/i.test(error.message)) throw fault("call_full");
        throw error;
      }
    }
    if (req.op === "close") {
      for (const s of mine) if (!req.sessionId || req.sessionId === s.id) await this.drop(s);
      return { op: "close" };
    }
    const session = this.sessions.get(req.sessionId);
    if (!session || session.identity !== identity) {
      if (this.replaced.get(req.sessionId) === identity) throw fault("media_replaced");
      throw fault("media_gone", 404);
    }
    switch (req.op) {
      case "publish":
        return { op: "publish", answer: await this.publish(session, req.offer, req.tracks, input) };
      case "unpublish": {
        const answer = await this.publish(session, req.offer, [], input);
        for (const [key, source] of this.sources)
          if (
            source.owner.kind === "device" &&
            source.owner.sessionId === session.id &&
            req.mids.includes(source.owner.transceiver.mid ?? "")
          )
            this.removeSource(key);
        this.changed();
        return { op: "unpublish", answer };
      }
      case "subscribe": {
        const made: { identity: string; name: TrackName; mid: string | null; error?: string; sub?: Subscription }[] =
          [];
        for (const want of req.tracks) {
          const source = this.sources.get(keyOf(want.identity, want.name));
          if (!source) {
            made.push({ identity: want.identity, name: want.name, mid: null, error: "not_found" });
            continue;
          }
          const existing = [...session.subscriptions.entries()].find(([, sub]) => sub.source === source);
          if (existing) {
            made.push({ identity: want.identity, name: want.name, mid: existing[0] });
            continue;
          }
          const track = new MediaStreamTrack({ kind: source.kind });
          const reuse = session.free.findIndex((t) => t.kind === source.kind);
          const tr =
            (reuse >= 0 ? session.free.splice(reuse, 1)[0] : undefined) ??
            session.pc.addTransceiver(track, { direction: "sendonly" });
          if (reuse >= 0) {
            await tr.sender.replaceTrack(track);
            tr.setDirection("sendonly");
          }
          tr.headerExtensions = (session.pc.config.headerExtensions[source.kind] ?? []).filter((ext) =>
            /sdes:mid|transport-wide/.test(ext.uri),
          );
          const sub: Subscription = {
            source,
            transceiver: tr,
            track,
            layer: want.layer ?? source.layers[0],
            stop() {
              for (const off of offs) off();
              track.stop();
            },
          };
          const offs = [
            source.packets.subscribe((rtp, rid) => {
              if (source.only && source.only !== identity) return;
              if (sub.pending && rid === sub.pending && isKeyframe(rtp.payload)) {
                sub.layer = sub.pending;
                sub.pending = undefined;
                tr.sender.replaceRTP(rtp.header, true, 3000);
              }
              if (!sub.layer || !rid || rid === sub.layer) track.writeRtp(rtp.clone());
            }).unSubscribe,
          ];
          const pli = () => source.keyframe(sub.pending ?? sub.layer);
          if (source.kind === "video") {
            offs.push(
              tr.sender.onPictureLossIndication.subscribe(pli).unSubscribe,
              tr.sender.onReady.subscribe(pli).unSubscribe,
            );
            pli();
          }
          made.push({ identity: want.identity, name: want.name, mid: null, sub });
        }
        if (!made.some((m) => m.sub)) return { op: "subscribe", offer: null, tracks: made };
        let offer: Sdp;
        try {
          await session.pc.setLocalDescription(await session.pc.createOffer());
          offer = await this.described(session);
        } catch (error) {
          for (const item of made) item.sub?.stop();
          throw error;
        }
        for (const item of made)
          if (item.sub) {
            item.mid = item.sub.transceiver.mid;
            if (item.mid) session.subscriptions.set(item.mid, item.sub);
          }
        return { op: "subscribe", offer, tracks: made.map(({ sub: _sub, ...item }) => item) };
      }
      case "answer":
        await session.pc.setRemoteDescription(req.answer);
        return { op: "answer" };
      case "unsubscribe":
        for (const mid of req.mids) this.unsubscribe(session, mid);
        return { op: "unsubscribe" };
      case "layer": {
        const sub = session.subscriptions.get(req.mid);
        if (sub?.source.layers.includes(req.layer) && sub.layer !== req.layer) {
          sub.pending = req.layer;
          sub.source.keyframe(req.layer);
        }
        return { op: "layer" };
      }
      case "agent_camera":
        this.mark(`a:${req.agentId}`, { camera: req.on });
        return { op: "agent_camera" };
      case "state": {
        session.lastState = this.options.now();
        let changed = false;
        const on = { mic: req.mic, camera: req.camera, screen: req.screen };
        for (const source of this.sources.values())
          if (source.identity === identity && source.muted === on[source.name]) {
            source.muted = !on[source.name];
            changed = true;
          }
        this.mark(identity, {
          ...(req.hand === undefined ? {} : { hand: req.hand }),
          ...(req.weak === undefined ? {} : { weak: req.weak }),
        });
        if (changed) this.changed();
        return { op: "state", ...this.list() };
      }
    }
  }
}
