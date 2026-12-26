import { expect, test } from "bun:test";
import type { MediaRequest } from "@agenteschat/adapters";
import { Event, RtpHeader, RtpPacket } from "werift";
import { createPeer, Room, type Source } from "../src/voice-service/sfu";

test("a subscriber switches video layers only at a keyframe, preserving RTP continuity and asking the source for one", async () => {
  const asks: (string | undefined)[] = [];
  const room = new Room({
    ports: [54000, 54999],
    now: Date.now,
    reserve: () => () => {},
    changed() {},
    participant() {},
    source() {},
  });
  const source: Source = {
    identity: "u:ada",
    name: "camera",
    kind: "video",
    gen: 1,
    muted: false,
    layers: ["q", "h", "f"],
    owner: { kind: "agent" },
    packets: new Event(),
    keyframe(layer) {
      asks.push(layer);
    },
    stop() {
      source.packets.allUnsubscribe();
    },
  };
  room.sources.set("u:ada/camera", source);
  const pc = createPeer({ ports: [55000, 55999] });
  const heard: RtpPacket[] = [];
  pc.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((p) => heard.push(p)));
  const step = (request: MediaRequest) =>
    room.step({ identity: "u:ben", name: "Ben", publish: { audio: true, video: true, screen: true }, request });
  const until = async (check: () => boolean) => {
    const end = Date.now() + 4000;
    while (!check()) {
      if (Date.now() > end) throw new Error("video timed out");
      await Bun.sleep(10);
    }
  };
  try {
    const open = await step({ op: "open" });
    if (open.op !== "open") throw new Error("no session");
    const sub = await step({
      op: "subscribe",
      sessionId: open.sessionId,
      tracks: [{ identity: "u:ada", name: "camera", layer: "q" }],
    });
    if (sub.op !== "subscribe" || !sub.offer || !sub.tracks[0]?.mid) throw new Error("no subscription");
    await pc.setRemoteDescription(sub.offer);
    await pc.setLocalDescription(await pc.createAnswer());
    if (!pc.localDescription) throw new Error("no answer");
    await step({ op: "answer", sessionId: open.sessionId, answer: { type: "answer", sdp: pc.localDescription.sdp } });
    await until(() => pc.connectionState === "connected");
    const packet = (seq: number, stamp: number, key: boolean, rid: string) =>
      source.packets.execute(
        new RtpPacket(
          new RtpHeader({ payloadType: 96, sequenceNumber: seq, timestamp: stamp, ssrc: 42 }),
          Buffer.from([0x10, key ? 0 : 1]),
        ),
        rid,
      );
    packet(100, 9000, true, "q");
    await until(() => heard.length === 1);
    await step({ op: "layer", sessionId: open.sessionId, mid: sub.tracks[0].mid, layer: "h" });
    expect(asks).toContain("h");
    packet(1, 1000, false, "h");
    await Bun.sleep(20);
    expect(heard.length).toBe(1);
    packet(101, 12000, false, "q");
    await until(() => heard.length === 2);
    packet(2, 4000, true, "h");
    await until(() => heard.length === 3);
    expect(heard[2]?.header.sequenceNumber).toBe(102);
    expect(heard[2]?.header.timestamp).toBe(15000);
    packet(102, 15000, false, "q");
    await Bun.sleep(20);
    expect(heard.length).toBe(3);
    const transceiver = pc.getTransceivers().find((tr) => tr.kind === "video");
    if (!transceiver || !heard[2]) throw new Error("no video");
    await transceiver.receiver.sendRtcpPLI(heard[2].header.ssrc);
    const count = asks.length;
    await until(() => asks.length > count);
  } finally {
    await room.close();
    await pc.close();
  }
}, 10000);
