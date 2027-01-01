import type { CallRingOverReason } from "@agenteschat/client";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import type { CallEnd } from "./logic";

/**
 * This iPhone's calls as calls of its own (modules/system-calls, ADR 0355): they ring over the lock screen and in a car,
 * are answered, muted and hung up there, and stay in the Phone app's list. Only what is asked of the system is here:
 * what it says is done by `system-call-work.ts`. Nothing on Android, which rings by `system-ring.ts`, nor in a build
 * without it.
 */

/**
 * Where a call goes: its conversation, on the server and as the account it was made with. From a car, somebody they have
 * no conversation with yet: whom, in its place (`agentId`, `userId`).
 */
export type CallTarget = Partial<
  Record<"server" | "user" | "orgId" | "channelId", string> & Record<"agentId" | "userId", string>
>;

/** What the person did on the system's screens, or the system by itself. `push`: the ring as it was pushed, as JSON. */
export type SystemSaid =
  | { what: "ring"; id: string; callId: string; push: string }
  | { what: "answer"; id: string; callId: string; push?: string }
  /** Declined, or hung up. `callId` is empty for a call placed there that the app hadn't begun yet. */
  | { what: "end"; id: string; callId: string; push?: string }
  | { what: "mute"; callId: string; on: boolean }
  | { what: "hold"; callId: string; on: boolean }
  /** It opened the audio for the call, or took it back. */
  | { what: "audio"; on: boolean }
  /** This phone's calls are pushed somewhere else now (`callAddress`). */
  | { what: "token" }
  /** Somebody is called from there, the phone's list or a car. `id`: the system calls already; none, it took no call. */
  | { what: "call"; id?: string; target: CallTarget; name?: string };

/** Somebody Siri can call, by name. `org`: their workspace's name, which tells two by the same name apart. */
export interface CallName {
  id: string;
  name: string;
  org: string;
  target: CallTarget;
}

interface SystemCallsNative {
  on: boolean;
  token(): Promise<string | null>;
  ring(push: string): Promise<boolean>;
  begin(callId: string, name: string, target: CallTarget | null, placed: string | null): Promise<boolean>;
  show(callId: string, name: string, since: number | null, mic: boolean | null): Promise<void>;
  answer(ringId: string): Promise<void>;
  hangUp(callId: string): Promise<void>;
  over(call: string, why: string, onlyRinging: boolean): Promise<void>;
  forget(server: string, user: string): Promise<void>;
  siri(): boolean | null;
  askSiri(): Promise<boolean>;
  names(people: CallName[]): Promise<void>;
  addListener(event: "onCall", hear: (said: SystemSaid) => void): { remove(): void };
}

const native = Platform.OS === "ios" ? requireOptionalNativeModule<SystemCallsNative>("SystemCalls") : null;

/** The phone's system holds the app's calls. */
export const systemCalls = native?.on === true;

const did = (asked: Promise<boolean> | undefined) => (asked ?? Promise.resolve(false)).catch(() => false);
const ask = (asked: Promise<unknown> | undefined) => void asked?.catch(() => undefined);

export function onSystemCalls(hear: (said: SystemSaid) => void) {
  if (systemCalls) native?.addListener("onCall", hear);
}

/** What the person allowed: behind the lock screen, where a call is answered, nobody can be asked for it. */
async function micAllowed() {
  const { getRecordingPermissionsAsync } = require("expo-audio") as typeof import("expo-audio");
  return (await getRecordingPermissionsAsync().catch(() => null))?.granted === true;
}

/** Where the server pushes this phone's calls; null where they ring as notifications. */
export async function callAddress(): Promise<string | null> {
  if (!systemCalls || !(await micAllowed())) return null;
  return native?.token().catch(() => null) ?? null;
}

const addressed = new Set<() => void>();
export const callAddressChanged = () => {
  for (const hear of addressed) hear();
};
export const onCallAddress = (hear: () => void) => {
  addressed.add(hear);
  return () => void addressed.delete(hear);
};

/** The phone rings for a call the open app heard of. False: it doesn't (a Focus, another build), and the app does. */
export const ringPhone = async (push: string) => systemCalls && (await micAllowed()) && did(native?.ring(push));

/** Answer pressed on the app's own page of a ring the system has. */
export const answerInSystem = (ringId: string) => ask(native?.answer(ringId));

/** That ring is over: the phone stops, if it still rings. */
export const systemRingOver = (ringId: string | undefined, why: CallRingOverReason | "failed") => {
  if (systemCalls && ringId) ask(native?.over(ringId, why === "removed" ? "ended" : why, true));
};

/**
 * The app joins a call: the system has it from here on, the one that rings there, the one `placed` there (its id) or a
 * new one. False: it has none, or that one was hung up meanwhile. `target` null: a call this person can't call back, as
 * a guest's.
 */
export const beginInSystem = (callId: string, name: string, target: CallTarget | null, placed?: string) =>
  did(native?.begin(callId, name, target, placed ?? null));

/** The call as it is now. `since` 0: it has no clock yet. */
export function showInSystem(call: { callId: string; name: string; since: number; mic: "on" | "off" | "blocked" }) {
  if (systemCalls)
    ask(native?.show(call.callId, call.name, call.since || null, call.mic === "blocked" ? null : call.mic === "on"));
}

const ENDS = { ended: "ended", removed: "ended", failed: "failed", lost: "failed", moved: "answered" } as const;

/** `call`: its own id, or the one it was placed there with. */
export function endInSystem(call: string, end: CallEnd) {
  if (!systemCalls) return;
  if (end === "left" || end === "idle") ask(native?.hangUp(call));
  else ask(native?.over(call, ENDS[end], false));
}

/** That account signed out of this phone: whom it called is forgotten, and the phone's own list leads to none of them. */
export const forgetCallsOf = (server: string, user: string) => {
  if (systemCalls) ask(native?.forget(server, user));
};

/** Siri may call whom the person names. Null: they weren't asked. Undefined: this phone's Siri has nobody here to call. */
export const siriCalls = () => (systemCalls ? native?.siri() : undefined);
export const askSiri = () => did(native?.askSiri());
/** Whom it can call, whoever they talked to last first: found with the app closed (apps/mobile/call-intents). */
export const leaveNames = (people: CallName[]) => {
  if (systemCalls) ask(native?.names(people));
};
