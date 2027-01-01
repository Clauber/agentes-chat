import { ApiError } from "@agenteschat/client";
import { callSeats } from "@agenteschat/client/lib/call-seat";
import { answerWithin } from "@agenteschat/client/lib/errors";
import { playSound } from "@agenteschat/client/lib/sounds";
import { useSyncExternalStore } from "react";
import { createApi } from "@/lib/api";
import { placeAccounts, placeOfPush } from "@/lib/server";
import { setupI18n } from "@/providers/i18n";
import { callsAt } from "./api";
import { systemAudio } from "./audio-route";
import { declineRing, readRing, sleep } from "./decline";
import { answerLocked, RECORDING_ASKED_MS } from "./locked";
import { clockStart, JOIN_LIMIT_MS, roomIdentities } from "./logic";
import { placeCall } from "./place-call";
import { ringOfSystem } from "./push";
import { isCapturing, liveRecordingOf } from "./recording";
import { endRing, isRinging, type RingHeard, rungBySystem } from "./rings";
import type { CallsApi } from "./routes";
import { callNow, holdCall, leaveCall, noteOngoing, ringBackWhile, setMic } from "./session";
import { type CallTarget, callAddressChanged, endInSystem, type SystemSaid, systemRingOver } from "./system-call";

/**
 * What the person does of the app's calls on the iPhone's own screens (`system-call.ts`): the lock screen, the Phone
 * app's list, their earphones, a car. Loaded at the first of them, and with none of the app's screens up as often as
 * not, so nothing here waits for one: what the person has to see is owed to them (`useOwed`).
 */
export function systemSaid(said: SystemSaid) {
  setupI18n();
  switch (said.what) {
    case "ring":
      return rung(said);
    case "answer":
      return void answered(said);
    case "end":
      return hungUp(said);
    case "mute":
      return void (isOn(said.callId) && setMic(!said.on));
    case "hold":
      return void (isOn(said.callId) && holdCall(said.on));
    case "audio":
      return void systemAudio(said.on).catch(() => undefined);
    case "token":
      return callAddressChanged();
    case "call":
      return void called(said);
  }
}

type Said<What extends SystemSaid["what"]> = Extract<SystemSaid, { what: What }>;

const isOn = (callId: string | undefined) => {
  const on = callNow();
  return Boolean(callId) && on?.callId === callId && on?.status !== "ended";
};

/** The calls hung up there, by the system's ids: what still answers or begins one gives it up. */
const gone = new Set<string>();
/** The calls placed there, by the system's ids. */
const placed = new Map<string, string>();

/** A ring's push as the app's other code takes it: its data alone. */
const dataOf = (push: string): string => {
  try {
    return JSON.stringify((JSON.parse(push) as { body?: unknown }).body ?? {});
  } catch {
    return "{}";
  }
};

/** How often the server is asked about a call nothing else tells of: whether it still rings, whether they picked up. */
const ASKED_MS = 2_000;
const SOON_MS = 500;

function rung({ id, push }: Said<"ring">) {
  const ring = ringOfSystem(push);
  const place = placeOfPush(readRing(dataOf(push)));
  // Signed out of there since.
  if (!ring || !place) return systemRingOver(id, "failed");
  if (!rungBySystem(ring)) return systemRingOver(id, "ended");
  void whileRung(callsAt(place), ring);
}

/** A push can only ring an iPhone, never stop it: the server is asked, for as long as it rings. */
async function whileRung(calls: CallsApi, ring: RingHeard) {
  while (isRinging(ring)) {
    const said = await answerWithin(calls.ringing(ring.ringId), JOIN_LIMIT_MS).catch(() => null);
    if (said?.over) return endRing(ring, said.over);
    await sleep(ASKED_MS);
  }
}

async function answered({ id, callId, push = "" }: Said<"answer">) {
  const data = dataOf(push);
  const ring = ringOfSystem(push);
  owe({ callId });
  void whileAlone(callId, { name: ring?.from?.name, face: ring?.from?.id });
  try {
    await answerLocked(readRing(data), () => gone.has(id));
  } catch (error) {
    if (gone.has(id)) return;
    endInSystem(callId, "failed");
    void declineRing(data);
    owe({ error });
  } finally {
    settle(callId);
  }
}

function hungUp({ id, callId, push }: Said<"end">) {
  gone.add(id);
  if (isOn(callId || placed.get(id))) void leaveCall("left");
  else if (push) void declineRing(dataOf(push));
}

/** Their conversation, opened where they have none yet; null: the target names nobody. */
async function conversationWith(place: string, orgId: string, { channelId, agentId, userId }: CallTarget) {
  if (channelId) return channelId;
  const who = agentId ? { agentId } : userId ? { userId } : null;
  return who && (await answerWithin(createApi(place).dms.open(orgId, who), JOIN_LIMIT_MS)).channelId;
}

async function called({ id, target, name }: Said<"call">) {
  const { orgId } = target;
  const place = placeOfPush(target);
  const left = () => id !== undefined && gone.has(id);
  const began = (callId: string) => {
    if (id) placed.set(id, callId);
    owe({ callId });
    void whileAlone(callId, { name });
  };
  try {
    const channelId = place && orgId && (await conversationWith(place, orgId, target));
    if (!place || !orgId || !channelId) throw new ApiError(404, "call.not_found", "That conversation isn't here");
    if (left()) return;
    await placeCall({ place, orgId, channelId, name, placed: id, left, began });
  } catch (error) {
    if (left()) return;
    if (id) endInSystem(id, "failed");
    owe({ error });
  }
}

/** How many of the app's trees see to the call themselves (`OngoingCallNotice`, `CallerRing`, `RecordingMark`). */
let screens = 0;
/** The app's screens came up. The function returned: they are gone. */
export function holdCallScreens(): () => void {
  screens++;
  return () => {
    screens--;
  };
}

/**
 * What those do of a call, while there are none: its name and its clock for the system, the caller's ring until somebody
 * picks up, and the sound of a recording that starts or stops, as nobody sees its mark.
 */
async function whileAlone(callId: string, who: { name?: string | undefined; face?: string | undefined }) {
  // Its seat may still be asked for.
  for (let waited = 0; !isOn(callId) && waited < JOIN_LIMIT_MS; waited += SOON_MS) await sleep(SOON_MS);
  let records: boolean | null = null;
  while (isOn(callId)) {
    let soon = callNow()?.status === "connecting";
    const call = screens ? null : await askCall(callId);
    const now = callNow();
    if (call && now && isOn(callId) && !screens) {
      const line = callSeats(call, roomIdentities(now.members), placeAccounts()[now.place]?.id ?? "");
      ringBackWhile(now.started && now.status === "connected" && line.tone);
      noteOngoing(who.name ?? "", line.ringing ? 0 : clockStart(line, now.startedAt), who.face);
      const captures = isCapturing(liveRecordingOf(call));
      if (records !== null && captures !== records) playSound(captures ? "recordingStart" : "recordingStop");
      records = captures;
      soon ||= line.ringing;
    }
    await sleep(soon ? ASKED_MS : RECORDING_ASKED_MS);
  }
  settle(callId);
}

const askCall = async (callId: string) => {
  const on = callNow();
  return on && answerWithin(callsAt(on.place).get(on.orgId, callId), JOIN_LIMIT_MS).catch(() => null);
};

/** The call's page, or why there is no call: shown once the person has the app in front of them. */
export type Owed = { callId: string } | { error: unknown };
let owed: Owed | null = null;
const listeners = new Set<() => void>();
const owe = (next: Owed | null) => {
  owed = next;
  for (const l of listeners) l();
};

/** Over before anybody saw its page. */
const settle = (callId: string) => {
  if (!isOn(callId) && owed && "callId" in owed && owed.callId === callId) owe(null);
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const owedNow = () => owed;
export const useOwed = () => useSyncExternalStore(subscribe, owedNow);
export const owedShown = () => owe(null);

/** This call was answered or placed there, and this phone is on its way into it. */
export const useAnsweredThere = (callId: string) => {
  const now = useOwed();
  return now !== null && "callId" in now && now.callId === callId;
};
