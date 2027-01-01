import type { ApiClient } from "@agenteschat/client";
import * as Notifications from "expo-notifications";
import type { TFunction } from "i18next";
import { type PushData, readPushData } from "@/lib/push-payload";
import { callsApiOf } from "./api";
import { endRing, RING_MS, type RingHeard, startRing } from "./rings";

/**
 * A call that rings this person (ADR 0298): the push's kind, and on an iPhone its category, whose buttons are Decline
 * (the call is told no, nothing opens) and Answer (the app opens on the call and answers it).
 */
export const RING_CATEGORY = "call_incoming";

export function registerCallActions(t: TFunction) {
  return Notifications.setNotificationCategoryAsync(RING_CATEGORY, [
    {
      identifier: "decline",
      buttonTitle: t("mobile.phoneCall.decline"),
      options: { opensAppToForeground: false, isDestructive: true },
    },
    { identifier: "answer", buttonTitle: t("mobile.phoneCall.answer"), options: { opensAppToForeground: true } },
  ]).catch(() => undefined);
}

/**
 * Decline pressed on a ringing call's notification: it stops ringing here, the server is told, and nothing opens. True
 * when it was that.
 */
export function runCallAction(api: ApiClient, orgId: string, d: PushData, action: string): boolean {
  if (d.kind !== RING_CATEGORY || !d.callId || action !== "decline") return false;
  endRing({ ringId: d.notificationId, callId: d.callId, orgId }, "declined");
  void callsApiOf(api)
    .decline(orgId, d.callId)
    .catch(() => undefined);
  return true;
}

/** Who calls, as each system's push says it (`PushFrom`, packages/adapters/src/push.ts). */
interface PushSender {
  id?: unknown;
  kind?: unknown;
  name?: unknown;
  photo?: unknown;
}

function senderOf(json: string | undefined): PushSender | null {
  try {
    return JSON.parse(json ?? "null") as PushSender | null;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** An iPhone's push as Apple hands it over. */
interface IosPush {
  aps?: { alert?: { subtitle?: unknown; body?: unknown } };
  from?: PushSender;
  body?: Record<string, unknown>;
}

/**
 * The ring a push is of, whole enough for its page: who calls, why and until when. Null for any other push, and for one
 * that doesn't say who calls (an older server's).
 */
function ringSaid(said: {
  data: Record<string, unknown> | null | undefined;
  from: PushSender | null | undefined;
  workspace: unknown;
  reason: unknown;
}): RingHeard | null {
  const data = readPushData(said.data);
  const { orgId, callId, channelId, notificationId: ringId } = data;
  if (data.kind !== RING_CATEGORY || !ringId || !orgId || !callId) return null;
  const { from } = said;
  const id = text(from?.id);
  const name = text(from?.name);
  if (!id || !name) return null;
  const agent = from?.kind === "agent";
  const reason = agent ? text(said.reason) : "";
  const endsAt = text(said.data?.endsAt);
  return {
    ringId,
    callId,
    orgId,
    orgName: text(said.workspace),
    ...(channelId ? { channelId } : {}),
    kind: channelId && !data.dmId ? "channel" : "dm",
    from: { kind: agent ? "agent" : "person", id, name, image: text(from?.photo) || null },
    ...(reason ? { reason } : {}),
    ...(endsAt ? { endsAt } : {}),
  };
}

/** The ring a pressed notification is of. Null once its time is up here, too. */
function ringOfPush({ date, request }: Notifications.Notification): RingHeard | null {
  const { payload, remoteMessage } = (request.trigger ?? {}) as Partial<Notifications.PushNotificationTrigger>;
  const android = remoteMessage?.data as Record<string, string> | null | undefined;
  // As sent: what an iPhone shows was written anew by the notification's extension.
  const { aps, from } = (payload ?? {}) as IosPush;
  const ring = ringSaid({
    data: request.content.data,
    from: android ? senderOf(android.sender) : from,
    workspace: android ? android.subtitle : aps?.alert?.subtitle,
    reason: android ? android.message : aps?.alert?.body,
  });
  if (!ring) return null;
  // Only an Android that rings by itself is told the end. An iPhone's date is in seconds, Android's in milliseconds.
  const shownAt = date < 1e11 ? date * 1000 : date;
  const endsAt = ring.endsAt ?? (shownAt ? new Date(shownAt + RING_MS).toISOString() : "");
  return Date.parse(endsAt) > Date.now() ? { ...ring, endsAt, pushed: true } : null;
}

/** The ring the iPhone's system rings for, from its push as JSON (`system-call.ts`). */
export function ringOfSystem(push: string): RingHeard | null {
  try {
    const { aps, from, body } = JSON.parse(push) as IosPush;
    return ringSaid({ data: body, from, workspace: aps?.alert?.subtitle, reason: aps?.alert?.body });
  } catch {
    return null;
  }
}

/** The same the other way round, for a ring the open app heard of: what the server's push of it would say. */
export function pushOfRing(
  ring: RingHeard,
  words: string,
  whose: { server: string; user: string | undefined },
): string | null {
  const { ringId, callId, orgId, orgName, channelId, kind, from, reason, endsAt } = ring;
  if (!ringId || !from?.name) return null;
  const push: IosPush = {
    aps: { alert: { ...(orgName ? { subtitle: orgName } : {}), body: reason ?? words } },
    from: { id: from.id, kind: from.kind, name: from.name, photo: from.image ?? undefined },
    body: {
      ...whose,
      kind: RING_CATEGORY,
      notificationId: ringId,
      callId,
      orgId,
      endsAt,
      ...(channelId ? { channelId, ...(kind === "dm" ? { dmId: channelId } : {}) } : {}),
    },
  };
  return JSON.stringify(push);
}

/**
 * A press on a ring's notification opens the ring's page, drawn from it at once: the server may take seconds to say more.
 * Its Answer begins there only where the push says when the ring ends, as that phone is told of an earlier end too.
 * Elsewhere the ring may be answered on another device, whose seat this one would take: the call is read first.
 */
export function ringPressed({ actionIdentifier, notification }: Notifications.NotificationResponse) {
  if (actionIdentifier === "answer" && !notification.request.content.data?.endsAt) return;
  const ring = ringOfPush(notification);
  if (ring) startRing(ring);
}
