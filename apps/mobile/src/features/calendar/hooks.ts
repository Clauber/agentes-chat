import { type Actor, useCalendar, useChannels, useDms, useExternalCalendar } from "@agenteschat/client";
import type { CalItem } from "@agenteschat/client/lib/calendar";
import { useCallback } from "react";
import { Linking } from "react-native";
import { useStartCall } from "../calls/entry";
import { liveCallIn } from "../calls/logic";
import { useCallsAvailable, useLiveCalls } from "../calls/queries";
import { openLink } from "../links/open-link";
import { useOrgId } from "../shared/hooks";
import { type CallPlace, eventsByKey, joinOf, ownRange, readRange } from "./logic";

/**
 * The event of the calendar's key, read from the same range the calendar read (`from`, `to`, passed in the route), so
 * both stay one cache; without them, the range the calendar reads for today.
 */
export function useListedEvent(key: string | undefined, from: string | undefined, to: string | undefined) {
  const orgId = useOrgId();
  const bounds = from && to ? { from, to } : readRange(new Date());
  const range = useCalendar(orgId, bounds.from, bounds.to);
  const event = key ? eventsByKey(range.data).get(key) : undefined;
  return { range, event, bounds };
}

/** Whether a key is of an event of the person's own Google Calendar (`toItems`). */
export const isOwnKey = (key: string | undefined) => key?.startsWith("google-") === true;

/** The one it names, from what the calendar read of it for that range. */
export function useOwnEvent(key: string | undefined, from: string | undefined, to: string | undefined) {
  const bounds = ownRange(from && to ? { from, to } : readRange(new Date()));
  const own = useExternalCalendar(useOrgId(), bounds.from, bounds.to);
  return { own, event: own.data?.events.find((e) => `google-${e.id}` === key) };
}

/** The route's own words for that read: the event's key and the range it came from. */
export const listedParams = (key: string, from: string, to: string) =>
  `key=${encodeURIComponent(key)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

/** Where a call's channel is, for its words and its mark; null for one that isn't in this person's lists. */
export function useCallPlaces(): (channelId: string | null | undefined) => CallPlace | null {
  const orgId = useOrgId();
  const channels = useChannels(orgId).data;
  const dms = useDms(orgId).data;
  return useCallback(
    (channelId) => {
      const dm = channelId && dms?.find((d) => d.channelId === channelId);
      if (dm) return { name: dm.with.name, dm: true, voice: false };
      const channel = channelId && channels?.find((c) => c.id === channelId);
      return channel ? { name: channel.name, dm: false, voice: channel.voice === true } : null;
    },
    [channels, dms],
  );
}

type Held = Pick<CalItem, "call" | "channelId" | "inCall">;

/**
 * Who is in the calls that are on, kept current as the app's other call lines are (`enabled` while one is on): the
 * calendar itself isn't read again as people come and go, so what it says is only the first answer.
 */
export function useWhoIsIn(enabled: boolean): (e: Held) => Actor[] {
  const available = useCallsAvailable();
  const live = useLiveCalls(enabled && available).data;
  return useCallback(
    (e) => {
      if (!e.call || !e.channelId) return [];
      if (!live) return e.inCall ?? [];
      const call = liveCallIn(live, e.channelId);
      if (!call || call.meetingId) return [];
      return call.participants.filter((p) => p.state === "in").map((p) => ({ type: p.kind, id: p.id }));
    },
    [live],
  );
}

/** Join, for what has one: its channel's call as the channel's own button starts it, or the outside meeting's app. */
export function useJoin() {
  const available = useCallsAvailable();
  const { start, pending } = useStartCall();
  const live = useLiveCalls(available).data;
  const joinFor = (e: Parameters<typeof joinOf>[0]): (() => void) | null => {
    const to = joinOf(e, available);
    if (!to) return null;
    if ("channelId" in to)
      // Lodi in an outside meeting from there: nobody joins that call.
      return liveCallIn(live, to.channelId)?.meetingId ? null : () => void start(to.channelId);
    return () => void Linking.openURL(to.url).catch(() => openLink(to.url));
  };
  return { joinFor, pending };
}
