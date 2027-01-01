import { ApiError, holdMySeat, seatAsked } from "@agenteschat/client";
import { answerWithin } from "@agenteschat/client/lib/errors";
import { placeAccounts } from "@/lib/server";
import { callsAt } from "./api";
import { JOIN_LIMIT_MS } from "./logic";
import { callLeft, callNow, forgetCall, joinCall } from "./session";

export interface PlacedCall {
  /** The server and account it is made as (`placeKey`), whatever the app has on screen. */
  place: string;
  orgId: string;
  channelId: string;
  /** Its conversation in words, where the caller knows them. */
  name?: string | undefined;
  /** The iPhone's system calls already, by this id. */
  placed?: string | undefined;
  /** The person hung up meanwhile. */
  left: () => boolean;
  /** The server has the call: its id, before this phone is in it. */
  began: (callId: string) => void;
}

/**
 * Calls a conversation, or joins the call live there, with none of the app's screens open as often as not: from the
 * phone's own list of calls, or a car (ADR 0355). `useStartCall` is what the app's own buttons do. Throws what the
 * person is told.
 */
export async function placeCall({ place, orgId, channelId, name, placed, left, began }: PlacedCall): Promise<void> {
  const meId = placeAccounts()[place]?.id;
  if (!meId) throw new ApiError(401, "auth.signed_out", "Nobody is signed in there");
  const calls = callsAt(place);
  const asked = { orgId, channelId, meId };
  const seat = holdMySeat(asked);
  let failed: unknown;
  try {
    await callLeft();
    if (left()) return;
    const { call, join } = await answerWithin(
      calls.start(orgId, channelId, `phone-${Date.now().toString(36)}`),
      JOIN_LIMIT_MS,
    );
    if (left()) return await calls.leave(orgId, call.id);
    began(call.id);
    if (callNow()?.status === "ended") forgetCall();
    const { kind, guest } = call;
    await joinCall({ place, calls, orgId, callId: call.id, channelId, meId, join, kind, guest, name, placed });
  } catch (error) {
    failed = error;
    throw error;
  } finally {
    seatAsked(seat, asked, calls, failed);
  }
}
