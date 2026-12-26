import { afterEach, expect, test } from "bun:test";
import type { MediaInput, MediaRequest } from "@agenteschat/adapters";
import { MediaStreamTrack, type RTCPeerConnection, RtpHeader, RtpPacket } from "werift";
import { createPeer, Room } from "../src/voice-service/sfu";

const rooms: Room[] = [];
const peers: RTCPeerConnection[] = [];
afterEach(async () => {
  await Promise.all(rooms.splice(0).map((r) => r.close()));
  await Promise.all(peers.splice(0).map((p) => p.close()));
});
const permissions = { audio: true, video: true, screen: true };
const input = (identity: string, request: MediaRequest): MediaInput => ({
  identity,
  request,
  name: identity,
  publish: permissions,
});
const peer = () => {
  const p = createPeer({ ports: [50000, 50999] });
  peers.push(p);
  return p;
};
function room(now = () => Date.now(), capacity = 20) {
  let held = 0;
  const participants: { identity: string; joined: boolean }[] = [];
  const r = new Room({
    ports: [51000, 51999],
    now,
    reserve: () => {
      if (held >= capacity) return null;
      held++;
      return () => {
        held--;
      };
    },
    changed() {},
    source() {},
    participant(identity, joined) {
      participants.push({ identity, joined });
    },
  });
  rooms.push(r);
  return { r, participants };
}
async function publish(r: Room, identity: string) {
  const p = peer();
  const track = new MediaStreamTrack({ kind: "audio" });
  p.addTransceiver(track, { direction: "sendonly" });
  await p.setLocalDescription(await p.createOffer());
  const offer = p.localDescription;
  if (!offer) throw new Error("no offer");
  const opened = await r.step(
    input(identity, { op: "open", offer: { type: "offer", sdp: offer.sdp }, tracks: [{ mid: "0", name: "mic" }] }),
  );
  if (opened.op !== "open" || !opened.answer) throw new Error("no answer");
  await p.setRemoteDescription(opened.answer);
  return { p, track, id: opened.sessionId };
}
async function listen(r: Room, id: string, identity: string, source: string) {
  const p = peer();
  const received: RtpPacket[] = [];
  p.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((rtp) => received.push(rtp)));
  const sub = await r.step(
    input(identity, { op: "subscribe", sessionId: id, tracks: [{ identity: source, name: "mic" }] }),
  );
  if (sub.op !== "subscribe" || !sub.offer) throw new Error("no subscription");
  await p.setRemoteDescription(sub.offer);
  await p.setLocalDescription(await p.createAnswer());
  if (!p.localDescription) throw new Error("no answer");
  await r.step(
    input(identity, { op: "answer", sessionId: id, answer: { type: "answer", sdp: p.localDescription.sdp } }),
  );
  return { p, received, mid: sub.tracks[0]?.mid };
}
test("a call asks no outside server where it is: a person is in at once, and nobody else is told", async () => {
  const { r } = room();
  const started = Date.now();
  await publish(r, "u:ada");
  // Asked and unanswered, a public STUN server costs seconds; answered, it leaves this candidate.
  expect(Date.now() - started).toBeLessThan(2000);
  const opened = await r.step(input("u:ben", { op: "open" }));
  if (opened.op !== "open") throw new Error("not open");
  const { p } = await listen(r, opened.sessionId, "u:ben", "u:ada");
  expect(p.remoteDescription?.sdp).toContain("typ host");
  expect(p.remoteDescription?.sdp).not.toContain("typ srflx");
});

test("two connected people hear each other and simultaneous device opens leave one seat", async () => {
  const { r } = room();
  const a = await publish(r, "u:ada");
  const b = await publish(r, "u:ben");
  const packets = [[], []] as RtpPacket[][];
  for (const [index, device, identity, other] of [
    [0, a, "u:ada", "u:ben"],
    [1, b, "u:ben", "u:ada"],
  ] as const) {
    device.p.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((packet) => packets[index]?.push(packet)));
    const sub = await r.step(
      input(identity, { op: "subscribe", sessionId: device.id, tracks: [{ identity: other, name: "mic" }] }),
    );
    if (sub.op !== "subscribe" || !sub.offer) throw new Error("no offer");
    await device.p.setRemoteDescription(sub.offer);
    await device.p.setLocalDescription(await device.p.createAnswer());
    if (!device.p.localDescription) throw new Error("no answer");
    await r.step(
      input(identity, {
        op: "answer",
        sessionId: device.id,
        answer: { type: "answer", sdp: device.p.localDescription.sdp },
      }),
    );
  }
  await waitFor(() => a.p.connectionState === "connected" && b.p.connectionState === "connected");
  for (const [i, device] of [a, b].entries())
    device.track.writeRtp(
      new RtpPacket(
        new RtpHeader({ payloadType: 111, sequenceNumber: 1, timestamp: 960, ssrc: 100 + i }),
        Buffer.from([0xf8, 0xff, 0xfe]),
      ),
    );
  await waitFor(() => packets.every((p) => p.length > 0));
  expect(packets.map((p) => p[0]?.payload)).toEqual([Buffer.from([0xf8, 0xff, 0xfe]), Buffer.from([0xf8, 0xff, 0xfe])]);
  const opens = await Promise.all([r.step(input("u:ada", { op: "open" })), r.step(input("u:ada", { op: "open" }))]);
  expect(r.people()).toBe(2);
  const oldest = opens[0];
  if (oldest?.op !== "open") throw new Error("no session");
  await expect(r.step(input("u:ada", { op: "open", sessionId: oldest.sessionId }))).rejects.toMatchObject({
    code: "media_replaced",
  });
}, 10000);

async function waitFor(check: () => boolean) {
  const end = Date.now() + 4000;
  while (!check()) {
    if (Date.now() >= end) throw new Error("media timed out");
    await Bun.sleep(10);
  }
}

test("a real peer hears the other person's packets, unsubscribe stops them and reuses its slot", async () => {
  const { r } = room();
  const a = await publish(r, "u:ada");
  const opened = await r.step(input("u:ben", { op: "open" }));
  if (opened.op !== "open") throw new Error("no session");
  const b = await listen(r, opened.sessionId, "u:ben", "u:ada");
  await waitFor(() => a.p.connectionState === "connected" && b.p.connectionState === "connected");
  a.track.writeRtp(
    new RtpPacket(
      new RtpHeader({ payloadType: 111, sequenceNumber: 1, timestamp: 960, ssrc: 42 }),
      Buffer.from([0xf8, 0xff, 0xfe]),
    ),
  );
  await waitFor(() => b.received.length > 0);
  expect(b.received[0]?.payload).toEqual(Buffer.from([0xf8, 0xff, 0xfe]));
  if (!b.mid) throw new Error("no mid");
  await r.step(input("u:ben", { op: "unsubscribe", sessionId: opened.sessionId, mids: [b.mid] }));
  const count = b.received.length;
  a.track.writeRtp(
    new RtpPacket(
      new RtpHeader({ payloadType: 111, sequenceNumber: 2, timestamp: 1920, ssrc: 42 }),
      Buffer.from([0xf8, 0xff, 0xfe]),
    ),
  );
  await Bun.sleep(30);
  expect(b.received.length).toBe(count);
  const next = await r.step(
    input("u:ben", { op: "subscribe", sessionId: opened.sessionId, tracks: [{ identity: "u:ada", name: "mic" }] }),
  );
  if (next.op !== "subscribe") throw new Error("no subscription");
  expect(next.tracks[0]?.mid).toBe(b.mid);
}, 10000);

test("a replacement stays replaced; expiry loses a session and viewers are never members", async () => {
  let clock = 0;
  const { r, participants } = room(() => clock);
  const a = await r.step(input("u:ada", { op: "open" }));
  const b = await r.step(input("u:ada", { op: "open" }));
  if (a.op !== "open" || b.op !== "open") throw new Error("no session");
  await expect(r.step(input("u:ada", { op: "open", sessionId: a.sessionId }))).rejects.toMatchObject({
    code: "media_replaced",
    status: 409,
  });
  await expect(
    r.step(input("u:ben", { op: "state", sessionId: b.sessionId, mic: true, camera: false, screen: false })),
  ).rejects.toMatchObject({ code: "media_gone" });
  await r.step(input("r:film", { op: "open" }));
  expect(r.list().members).toEqual(["u:ada"]);
  clock = 30001;
  r.sweep();
  await expect(
    r.step(input("u:ada", { op: "state", sessionId: b.sessionId, mic: true, camera: false, screen: false })),
  ).rejects.toMatchObject({ code: "media_gone", status: 404 });
  expect(participants).toContainEqual({ identity: "u:ada", joined: false });
});

test("a room cannot subscribe to another call and refuses a full room", async () => {
  const { r } = room(Date.now, 1);
  const other = room().r;
  other.addAgent("a:voice");
  const a = await r.step(input("u:ada", { op: "open" }));
  if (a.op !== "open") throw new Error("no session");
  const result = await r.step(
    input("u:ada", { op: "subscribe", sessionId: a.sessionId, tracks: [{ identity: "a:voice", name: "mic" }] }),
  );
  expect(result).toMatchObject({ offer: null, tracks: [{ mid: null, error: "not_found" }] });
  await expect(r.step(input("u:ben", { op: "open" }))).rejects.toMatchObject({ code: "call_full" });
});

test("a viewer cannot publish a microphone even with a forged metadata list", async () => {
  const { r } = room();
  const p = peer();
  p.addTransceiver(new MediaStreamTrack({ kind: "audio" }), { direction: "sendonly" });
  await p.setLocalDescription(await p.createOffer());
  if (!p.localDescription) throw new Error("no offer");
  await expect(
    r.step({
      ...input("u:ada", {
        op: "open",
        offer: { type: "offer", sdp: p.localDescription.sdp },
        tracks: [{ mid: "0", name: "mic" }],
      }),
      publish: { audio: false, video: false, screen: false },
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
});
