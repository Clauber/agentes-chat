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
const SOUND = Buffer.from([0xf8, 0xff, 0xfe]);
/** Sends one more packet of a voice at each call. */
const talker = (send: (rtp: RtpPacket) => void, ssrc: number) => {
  let n = 0;
  return (sound = SOUND) =>
    send(new RtpPacket(new RtpHeader({ payloadType: 111, sequenceNumber: ++n, timestamp: n * 960, ssrc }), sound));
};
const peer = () => {
  const p = createPeer({ ports: [50000, 50999] });
  peers.push(p);
  return p;
};
function room(now = () => Date.now(), capacity = 20, ports: [number, number] = [51000, 51999]) {
  let held = 0;
  const participants: { identity: string; joined: boolean }[] = [];
  const r = new Room({
    ports,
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
  const talk = [a, b].map((device, i) => talker((rtp) => device.track.writeRtp(rtp), 100 + i));
  await waitFor(
    () => packets.every((p) => p.length > 0),
    () => {
      for (const say of talk) say();
    },
  );
  expect(packets.map((p) => p[0]?.payload)).toEqual([SOUND, SOUND]);
  const opens = await Promise.all([r.step(input("u:ada", { op: "open" })), r.step(input("u:ada", { op: "open" }))]);
  expect(r.people()).toBe(2);
  const oldest = opens[0];
  if (oldest?.op !== "open") throw new Error("no session");
  await expect(r.step(input("u:ada", { op: "open", sessionId: oldest.sessionId }))).rejects.toMatchObject({
    code: "media_replaced",
  });
}, 10000);

/** `meanwhile`: what goes on until then, as a microphone does: one packet alone may be lost on its way. */
async function waitFor(check: () => boolean, meanwhile?: () => void) {
  const end = Date.now() + 4000;
  while (!check()) {
    if (Date.now() >= end) throw new Error("media timed out");
    meanwhile?.();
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
  const say = talker((rtp) => a.track.writeRtp(rtp), 42);
  await waitFor(
    () => b.received.length > 0,
    () => say(),
  );
  expect(b.received[0]?.payload).toEqual(SOUND);
  if (!b.mid) throw new Error("no mid");
  await r.step(input("u:ben", { op: "unsubscribe", sessionId: opened.sessionId, mids: [b.mid] }));
  // Those already on their way come in first.
  await Bun.sleep(50);
  const count = b.received.length;
  for (let i = 0; i < 5; i++) say();
  await Bun.sleep(50);
  expect(b.received.length).toBe(count);
  const next = await r.step(
    input("u:ben", { op: "subscribe", sessionId: opened.sessionId, tracks: [{ identity: "u:ada", name: "mic" }] }),
  );
  if (next.op !== "subscribe") throw new Error("no subscription");
  expect(next.tracks[0]?.mid).toBe(b.mid);
}, 10000);

test("what an agent says to one person alone reaches that person's device and no other", async () => {
  const { r } = room();
  const agent = r.addAgent("a:luma");
  const [ada, ben] = await Promise.all(
    ["u:ada", "u:ben"].map(async (identity) => {
      const opened = await r.step(input(identity, { op: "open" }));
      if (opened.op !== "open") throw new Error("not open");
      return listen(r, opened.sessionId, identity, "a:luma");
    }),
  );
  if (!ada || !ben) throw new Error("no devices");
  await waitFor(() => [ada, ben].every((d) => d.p.connectionState === "connected"));
  const say = talker((rtp) => agent.packets.execute(rtp), 7);
  const privately = Buffer.from([0xf8, 1, 1]);
  const heard = (d: typeof ada, sound: Buffer) => d.received.filter((rtp) => rtp.payload.equals(sound)).length;
  agent.only = "u:ben";
  await waitFor(
    () => heard(ben, privately) >= 5,
    () => say(privately),
  );
  agent.only = undefined;
  await waitFor(
    () => heard(ada, SOUND) >= 5 && heard(ben, SOUND) >= 5,
    () => say(),
  );
  expect(heard(ada, privately)).toBe(0);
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

test("a call takes no more people than its list can tell core of, and one already there may come back", async () => {
  const { r } = room(() => 0, 200);
  const open = (n: number) => r.step(input(`u:p${n}`, { op: "open" }));
  for (let n = 0; n < 88; n++) await open(n);
  await expect(open(88)).rejects.toMatchObject({ code: "call_full" });
  expect(await open(5)).toMatchObject({ op: "open" });
  expect(r.people()).toBe(88);
}, 20000);

test("with every port taken by something else a device is refused, never let in without a way to be heard", async () => {
  const take = (port: number) => Bun.udpSocket({ hostname: "0.0.0.0", port, socket: { data() {} } });
  const [one, next] = await (async () => {
    for (;;) {
      const socket = await take(0);
      const neighbour = await take(socket.port + 1).catch(() => null);
      if (neighbour) return [socket, neighbour];
      socket.close();
    }
  })();
  const { r } = room(() => Date.now(), 20, [one.port, next.port]);
  try {
    await expect(publish(r, "u:ada")).rejects.toMatchObject({ code: "call_full" });
    expect(r.people()).toBe(0);
    const agent = r.addAgent("a:luma");
    const opened = await r.step(input("u:ben", { op: "open" }));
    if (opened.op !== "open") throw new Error("not open");
    await expect(listen(r, opened.sessionId, "u:ben", "a:luma")).rejects.toMatchObject({ code: "call_full" });
    expect(r.people()).toBe(0);
    expect(agent.packets.length).toBe(0);
  } finally {
    one.close();
    next.close();
  }
}, 20000);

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
