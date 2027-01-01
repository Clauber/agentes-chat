import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { ApiError, type CallRing, type CallRingOverReason, type CallsRinging } from "@agenteschat/client";
import { forgetCallSeats } from "@agenteschat/client/lib/call-seat";
import { type SoundName, setSoundPlayer } from "@agenteschat/client/lib/sounds";
import { act } from "react";
import type { RoomMember } from "../../src/features/calls/logic";
import type { RoomHandlers } from "../../src/features/calls/room-sfu";
import type { CallsApi } from "../../src/features/calls/routes";
import type { SystemSaid } from "../../src/features/calls/system-call";
import type { CallView } from "../../src/features/calls/types";

/**
 * The app's calls as an iPhone's own (ADR 0355): what the person does on the phone's screens, with the app closed or
 * open, and what the phone is told of a call. The phone's side is modules/system-calls, tested in Swift.
 */

/** What the phone was asked, in order, and what it answers. */
let told: unknown[][] = [];
let rings = true;
let takes = true;
/** Something happened on the phone's own screens. */
let say: (said: SystemSaid) => void = () => undefined;
const native = {
  on: true,
  token: async () => "a1b2",
  ring: async (json: string) => {
    told.push(["ring", JSON.parse(json)]);
    return rings;
  },
  begin: async (callId: string, name: string, target: unknown, placed: string | null) => {
    told.push(["begin", callId, name, target, placed]);
    return takes;
  },
  show: async (callId: string, name: string, since: number | null, mic: boolean | null) =>
    void told.push(["show", callId, name, since ? "clock" : null, mic]),
  answer: async (ringId: string) => void told.push(["answer", ringId]),
  hangUp: async (call: string) => void told.push(["hang up", call]),
  over: async (call: string, why: string, onlyRinging: boolean) =>
    void told.push([onlyRinging ? "ring over" : "over", call, why]),
  forget: async (server: string, user: string) => void told.push(["forget", server, user]),
  names: async () => undefined,
  addListener: (_: "onCall", hear: typeof say) => {
    say = hear;
    return { remove: () => undefined };
  },
};
// Before anything of the app's is loaded: whether the phone has them is read once.
await import("../native");
const expo = { ...(await import("expo")) };
mock.module("expo", () => ({
  ...expo,
  requireOptionalNativeModule: (name: string) =>
    name === "SystemCalls" ? native : (expo.requireOptionalNativeModule as (name: string) => unknown)(name),
}));
const { controls, ORG_ID, phone, press, Stacked, seedState, show, words } = await import("../render");
const { pass, push, sockets } = await import("../chat");

/** The app's own clients of the calls, whatever is on screen, and the places they were made for. */
let api: Partial<CallsApi> = {};
let places: string[] = [];
mock.module("../../src/features/calls/api", () => ({
  callsApiOf: () => api,
  callsAt: (place: string) => {
    places.push(place);
    return api;
  },
}));
/** The call's media, and whether the phone's audio was open for it. */
let media: RoomHandlers | undefined;
mock.module("../../src/features/calls/room-sfu", () => ({
  connectSfuRoom: async (_: unknown, h: RoomHandlers) => {
    told.push(["media"]);
    media = h;
    const done = async () => undefined;
    return { disconnect: done, setMic: async (on: boolean) => void told.push(["mic", on]), setVolume: () => undefined };
  },
}));
/** The microphone, as the person allowed it. */
let allowed = true;
mock.module("expo-audio", () => ({
  setAudioModeAsync: async () => undefined,
  getRecordingPermissionsAsync: async () => ({ granted: allowed }),
  requestRecordingPermissionsAsync: async () => ({ granted: allowed }),
  createAudioPlayer: () => ({ volume: 1, play: () => undefined, seekTo: async () => undefined }),
}));
mock.module("expo-network", () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
/** The call library's audio engine: off until the phone opens the audio. */
mock.module(require.resolve("@livekit/react-native-webrtc"), () => ({
  AudioDeviceModule: {
    setEngineAvailability: async (o: { isInputAvailable: boolean }) => void told.push(["engine", o.isInputAvailable]),
  },
  RTCAudioSession: {
    audioSessionDidActivate: () => void told.push(["audio opened"]),
    audioSessionDidDeactivate: () => void told.push(["audio closed"]),
  },
}));

await import("../../src/features/calls/lock-screen");
const { signOutOf } = await import("../../src/features/account");
const { default: CallRoute } = await import("../../app/(app)/call/[callId]");
const { useCallRings } = await import("../../src/features/calls/entry");
const { forgetRings, isRinging } = await import("../../src/features/calls/rings");
const { callNow, forgetCall, leaveCall } = await import("../../src/features/calls/session");
const { owedShown } = await import("../../src/features/calls/system-call-work");
const { markShown } = await import("../../src/features/launch/launched");
const { PushProvider } = await import("../../src/providers/push");
const { RealtimeProvider } = await import("../../src/providers/realtime");
const { markSignedIn, orgValueName, placeKey, rememberAccount } = await import("../../src/lib/server");
const { serverOf } = await import("../../src/lib/server-choice");
const { writeValue } = await import("../../src/lib/storage");

markShown();
const ME = seedState().me?.user.id ?? "";
const CALL = "0192f1a0-7c3e-7a11-9b2c-3d4e5f600002";
const RITA = "u-rita";
let rung = 0;
const nextRing = () => `0192f1a0-7c3e-7a11-9b2c-3d4e5f62${String(++rung).padStart(4, "0")}`;

/** A ring as the server pushes it to the phone's system. */
const pushed = (ringId: string, more: Record<string, unknown> = {}) =>
  JSON.stringify({
    aps: { alert: { title: "Rita Alves", body: "Calling you" } },
    from: { id: RITA, kind: "person", name: "Rita Alves" },
    body: {
      kind: "call_incoming",
      server: serverOf(placeKey()),
      user: ME,
      orgId: ORG_ID,
      callId: CALL,
      notificationId: ringId,
      channelId: "dm-1",
      dmId: "dm-1",
      endsAt: new Date(Date.now() + 45_000).toISOString(),
      ...more,
    },
  });

let asked: unknown[][] = [];
/** How the ring the server is asked about ended, once it did. */
let over: CallRingOverReason | null = null;
let picked = false;
let started: () => Promise<unknown>;
let sounds: SoundName[] = [];
const view = (): CallView =>
  ({
    id: CALL,
    channelId: "dm-1",
    kind: "dm",
    state: "live",
    startedAt: new Date().toISOString(),
    startedBy: { kind: "person", id: ME },
    participants: [
      { kind: "person", id: ME, state: "in", voice: null, joinedAt: new Date().toISOString() },
      {
        kind: "person",
        id: RITA,
        state: picked ? "in" : "ringing",
        voice: null,
        joinedAt: picked ? new Date().toISOString() : null,
      },
    ],
  }) as unknown as CallView;
const JOIN = { kind: "sfu", iceServers: [], expiresAt: "2030-01-01T00:00:00Z" };

beforeEach(() => {
  markSignedIn(placeKey());
  rememberAccount(placeKey(), { id: ME, name: "Walter", email: "walter@example.com" });
  told = [];
  asked = [];
  places = [];
  sounds = [];
  rings = takes = allowed = true;
  over = null;
  picked = false;
  media = undefined;
  started = async () => ({ call: view(), join: JOIN });
  setSoundPlayer((name) => void sounds.push(name));
  api = {
    ringing: async (id?: string): Promise<CallsRinging> => {
      asked.push(["ringing", id]);
      return { rings: [], over };
    },
    get: async () => view(),
    token: (async (org: string, call: string) => {
      asked.push(["token", org, call]);
      return JOIN;
    }) as CallsApi["token"],
    start: (async (org: string, channel: string) => {
      asked.push(["start", org, channel]);
      return started();
    }) as CallsApi["start"],
    decline: async (org, call) => void asked.push(["decline", org, call]),
    leave: async (org, call) => void asked.push(["leave", org, call]),
    marks: async () => undefined,
    activity: async () => undefined,
    live: async () => [],
    available: async () => ({ available: true }),
  };
});
afterEach(async () => {
  await leaveCall();
  say({ what: "audio", on: false });
  forgetCall();
  forgetCallSeats();
  act(forgetRings);
  act(owedShown);
});

/** Who the call's media has in the room, by their ids. */
const inRoom = (...ids: string[]) =>
  media?.onMembers(ids.map((id) => ({ identity: `u:${id}`, attributes: {}, marks: {} }) as unknown as RoomMember));
const of = (what: string) => told.filter(([did]) => did === what);
const does = (said: SystemSaid) =>
  act(async () => {
    say(said);
    await Bun.sleep(30);
  });

test("answered over the lock screen with the app closed, the call is joined, and its audio is the phone's to open", async () => {
  const id = nextRing();
  await does({ what: "ring", id, callId: CALL, push: pushed(id) });
  expect(asked).toEqual([["ringing", id]]);
  await does({ what: "answer", id, callId: CALL, push: pushed(id) });
  expect(asked.at(-1)).toEqual(["token", ORG_ID, CALL]);
  expect(callNow()).toMatchObject({ callId: CALL, channelId: "dm-1", status: "connecting" });
  // The engine waits, closed, for the phone's word: opened by the app, the phone would shut it.
  const order = told.map(([did, on]) => (did === "engine" ? `engine ${on ? "on" : "off"}` : did));
  expect(order.filter((did) => did !== "show" && did !== "ring over")).toEqual(["engine off", "begin", "media"]);
  await does({ what: "audio", on: true });
  expect(told.slice(-2)).toEqual([["audio opened"], ["engine", true]]);
});

test("hung up on the phone's screen, the call is left; declined there, the server is told, and the other end stops", async () => {
  const id = nextRing();
  await does({ what: "ring", id, callId: CALL, push: pushed(id) });
  await does({ what: "answer", id, callId: CALL, push: pushed(id) });
  act(() => media?.onStatus("connected"));
  await does({ what: "end", id, callId: CALL, push: pushed(id) });
  expect(callNow()?.end).toBe("left");
  expect(asked.at(-1)).toEqual(["leave", ORG_ID, CALL]);

  const next = nextRing();
  await does({ what: "ring", id: next, callId: CALL, push: pushed(next) });
  await does({ what: "end", id: next, callId: CALL, push: pushed(next) });
  expect(asked.at(-1)).toEqual(["decline", ORG_ID, CALL]);
  expect(isRinging({ ringId: next, callId: CALL })).toBe(false);
});

test("a ring answered on the computer stops on the phone, which nothing else tells", async () => {
  const id = nextRing();
  over = "answered";
  await does({ what: "ring", id, callId: CALL, push: pushed(id) });
  expect(told.at(-1)).toEqual(["ring over", id, "answered"]);
  // One of an account that left this phone.
  const other = nextRing();
  await does({ what: "ring", id: other, callId: CALL, push: pushed(other, { user: "u-nobody" }) });
  expect(told.at(-1)).toEqual(["ring over", other, "failed"]);
});

test("an answer the server refuses ends on the phone as failed, and the app says why once it is opened", async () => {
  api.token = async () => {
    throw new ApiError(409, "call.ended", "Over");
  };
  const id = nextRing();
  await does({ what: "ring", id, callId: CALL, push: pushed(id) });
  await does({ what: "answer", id, callId: CALL, push: pushed(id) });
  expect(told).toContainEqual(["over", CALL, "failed"]);
  expect(callNow()).toBeNull();
  await open();
  expect(words()).toContain("This call ended.");
});

test("called from a car or the phone's list, the call starts with none of the app's screens, rings back, and gets its clock once picked up", async () => {
  await does({
    what: "call",
    id: "s1",
    name: "Rita Alves",
    target: { server: serverOf(placeKey()), user: ME, orgId: ORG_ID, channelId: "dm-1" },
  });
  expect(asked[0]).toEqual(["start", ORG_ID, "dm-1"]);
  expect(of("begin")).toEqual([["begin", CALL, "Rita Alves", expect.anything(), "s1"]]);
  await does({ what: "audio", on: true });
  await act(async () => {
    media?.onStatus("connected");
    inRoom(ME);
    await Bun.sleep(3_000);
  });
  expect(sounds).toContain("ringBack");
  expect(of("show").at(-1)?.[3]).toBeNull();
  picked = true;
  await act(async () => {
    inRoom(ME, RITA);
    await Bun.sleep(2_200);
  });
  expect(of("show").at(-1)).toEqual(["show", CALL, "Rita Alves", "clock", true]);
}, 12_000);

test("somebody they never talked to is called from a car: their conversation is opened, and the call is in it", async () => {
  const opened: unknown[] = [];
  const fetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    opened.push([new URL(url).pathname, JSON.parse(String(init?.body))]);
    return Response.json({ channelId: "dm-2" });
  }) as typeof globalThis.fetch;
  const target = { server: serverOf(placeKey()), user: ME, orgId: ORG_ID, agentId: "a-iris" };
  await does({ what: "call", id: "s4", name: "Iris", target });
  globalThis.fetch = fetch;
  expect(opened).toEqual([[`/api/app/organizations/${ORG_ID}/dms`, { agentId: "a-iris" }]]);
  expect(asked[0]).toEqual(["start", ORG_ID, "dm-2"]);
  // The phone keeps the conversation with the call, for a call back from its list.
  expect(of("begin")[0]?.[3]).toMatchObject({ orgId: ORG_ID, channelId: "dm-2" });
});

test("hung up before the server had the call: it is left, never joined", async () => {
  let answer: () => void = () => undefined;
  started = () =>
    new Promise((r) => {
      answer = () => r({ call: view(), join: JOIN });
    });
  const target = { server: serverOf(placeKey()), user: ME, orgId: ORG_ID, channelId: "dm-1" };
  await does({ what: "call", id: "s2", name: "Rita Alves", target });
  await does({ what: "end", id: "s2", callId: "" });
  await act(async () => {
    answer();
    await Bun.sleep(30);
  });
  expect(asked.at(-1)).toEqual(["leave", ORG_ID, CALL]);
  expect(callNow()).toBeNull();
  expect(of("media")).toEqual([]);
});

test("a call that can't be placed ends on the phone as failed", async () => {
  started = async () => {
    throw new ApiError(409, "call.unavailable", "No calls here");
  };
  const target = { server: serverOf(placeKey()), user: ME, orgId: ORG_ID, channelId: "dm-1" };
  await does({ what: "call", id: "s3", name: "Rita Alves", target });
  expect(told.at(-1)).toEqual(["over", "s3", "failed"]);
});

test("muted on the phone's screen or the earphones, the call is muted; on hold for a phone call, it goes quiet and comes back", async () => {
  const id = nextRing();
  await does({ what: "ring", id, callId: CALL, push: pushed(id) });
  await does({ what: "answer", id, callId: CALL, push: pushed(id) });
  await does({ what: "mute", callId: CALL, on: true });
  expect(callNow()?.mic).toBe(false);
  expect(of("show").at(-1)?.[4]).toBe(false);
  await does({ what: "mute", callId: CALL, on: false });
  await does({ what: "hold", callId: CALL, on: true });
  expect(callNow()).toMatchObject({ mic: true, onHold: true });
  expect(of("mic").at(-1)).toEqual(["mic", false]);
  await does({ what: "hold", callId: CALL, on: false });
  expect(of("mic").at(-1)).toEqual(["mic", true]);
  // One of a call that is over changes nothing.
  await does({ what: "mute", callId: "another", on: true });
  expect(callNow()?.mic).toBe(true);
});

/** The app open on its home, its live connection up. */
function Home() {
  useCallRings();
  return <p>Home</p>;
}
async function open() {
  sockets.length = 0;
  await writeValue(orgValueName(placeKey()), ORG_ID);
  await show(
    <PushProvider>
      <RealtimeProvider>
        <Stacked first={<Home />} screens={{ "/call/[callId]": CallRoute }} />
      </RealtimeProvider>
    </PushProvider>,
    { state: seedState() },
  );
  await pass();
  await act(async () => sockets.at(-1)?.open());
  await push({ type: "ready", orgId: ORG_ID, userId: ME });
}
const opened = () => phone.opened.filter((to) => String(to).startsWith("/call/"));
/** The server's word of a ring, over the app's live connection. */
async function heard(more: Partial<CallRing> = {}) {
  const ring: CallRing = {
    ringId: nextRing(),
    callId: CALL,
    orgId: ORG_ID,
    orgName: "Acme",
    channelId: "dm-1",
    kind: "dm",
    from: { kind: "person", id: RITA, name: "Rita Alves", image: null },
    endsAt: new Date(Date.now() + 45_000).toISOString(),
    alert: true,
    ...more,
  };
  await push({ type: "event", scope: "user", event: { type: "call.ring", ...ring } });
  return ring;
}

test("with the app open, the phone rings and not the app; answered there, the call's page comes up", async () => {
  await open();
  phone.opened = [];
  const ring = await heard();
  expect(of("ring")).toHaveLength(1);
  expect(opened()).toEqual([]);
  expect(sounds).not.toContain("ring");
  // What the phone got from the app reads as what the server pushes.
  const json = JSON.stringify(of("ring")[0]?.[1]);
  await does({ what: "ring", id: ring.ringId, callId: CALL, push: json });
  await does({ what: "answer", id: ring.ringId, callId: CALL, push: json });
  await pass();
  expect(callNow()).toMatchObject({ callId: CALL, channelId: "dm-1" });
  expect(opened()).toEqual([`/call/${CALL}`]);
});

test("where the phone doesn't ring, or such pushes are off, the app rings by itself", async () => {
  await open();
  phone.opened = [];
  rings = false;
  await heard();
  expect(opened()).toEqual([`/call/${CALL}`]);
  expect(sounds).toContain("ring");
  expect(controls()).toEqual(["Decline", "Answer"]);
  await press("Decline");
  await pass(620);

  told = [];
  rings = true;
  await heard({ alert: false });
  expect(of("ring")).toEqual([]);
  expect(controls()).toEqual(["Decline", "Answer"]);
});

test("a ring the phone has, opened in the app, makes no second sound, and its Answer is the phone's", async () => {
  await open();
  const ring = await heard();
  const { router } = await import("../../src/ui/navigation");
  sounds = [];
  await act(async () => router.push(`/call/${CALL}`));
  await pass();
  expect(controls()).toEqual(["Decline", "Answer"]);
  expect(sounds).toEqual([]);
  await press("Answer");
  expect(told.at(-1)).toEqual(["answer", ring.ringId]);
  expect(asked.filter(([what]) => what === "token")).toEqual([]);
});

test("signed out, the phone forgets whom that account called, and nobody else's", async () => {
  await signOutOf(placeKey());
  expect(of("forget")).toEqual([["forget", serverOf(placeKey()), ME]]);
});
