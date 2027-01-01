import { type CarRow, useApi } from "@agenteschat/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { placeKey, usePlace, usePlaceAccounts, useServer } from "@/lib/server";
import { useAppActive } from "@/lib/useAppActive";
import { askSiri, type CallName, leaveNames, siriCalls } from "./system-call";

/** Whom Siri can call: each by name, and where that call goes. A call going on has nobody's name. */
export function namesOf(rows: readonly CarRow[], from: { server: string; user: string }): CallName[] {
  return rows.flatMap(({ kind, whoId, orgId, orgName, channelId, name }) => {
    if (!whoId) return [];
    const whom = channelId ? { channelId } : kind === "agent" ? { agentId: whoId } : { userId: whoId };
    return [{ id: whoId, name, org: orgName, target: { ...from, orgId, ...whom } }];
  });
}

/** Whether Siri may call for them (`siriCalls`), read again as they come back from the phone's question or its settings. */
function useSiri() {
  const active = useAppActive();
  const [on, setOn] = useState(siriCalls);
  useEffect(() => {
    if (active) setOn(siriCalls());
  }, [active]);
  return on;
}

/** Their switch for it. The phone asks once: from then on only its own settings change the answer. */
export function useSiriSwitch() {
  const on = useSiri();
  return { on, turn: () => void (on === null ? askSiri() : Linking.openSettings()) };
}

const FRESH_MS = 15 * 60_000;

/**
 * Leaves Siri everyone this person can call (ADR 0356), from the first time they let it, and again as the app comes back
 * to the front: "call Iris on agentes" finds her with the app closed. Mounted once, in the signed-in app.
 */
export function useSiriNames() {
  const api = useApi();
  const place = usePlace();
  const server = useServer();
  const user = usePlaceAccounts()[place]?.id;
  const allowed = useSiri() === true;
  const { data } = useQuery({
    queryKey: ["siri-names", place],
    // A server from before cars lists nobody.
    queryFn: async () => (await api.car?.everyone?.()) ?? null,
    enabled: allowed && user !== undefined,
    staleTime: FRESH_MS,
  });
  useEffect(() => {
    if (data && user) leaveNames(namesOf([...data.agents, ...data.people], { server, user }));
  }, [data, server, user]);
}

/** Signed out of `place`: Siri finds nobody of it. */
export function forgetNames(place: string) {
  if (place === placeKey()) leaveNames([]);
}
