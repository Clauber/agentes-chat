import { type DirectMessage, dmsQuery, keys, useApi, useDmsPick } from "@agenteschat/client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useStartCall } from "../calls/entry";
import { useErrorToast, useOrgId } from "../shared/hooks";

const dmWith = (dms: DirectMessage[] | undefined, agentId: string) =>
  dms?.find((d) => d.with.type === "agent" && d.with.id === agentId)?.channelId ?? null;

/** My direct conversation with an agent, where there is one: drawn again only when that changes. */
export function useAgentDm(agentId: string): string | null {
  const pick = useCallback((dms: DirectMessage[]) => dmWith(dms, agentId), [agentId]);
  return useDmsPick(useOrgId(), pick) ?? null;
}

/**
 * Calls an agent from its page or its menu: in our direct conversation, or in the one the server opens for the call when
 * we never talked. `pending`: on its way, so a second press does nothing.
 */
export function useCallAgent(): { call: (agentId: string) => void; pending: boolean } {
  const api = useApi();
  const orgId = useOrgId();
  const qc = useQueryClient();
  const failed = useErrorToast();
  const { start, pending } = useStartCall();
  const [opening, setOpening] = useState(false);
  const call = useCallback(
    (agentId: string) => {
      const known = dmWith(qc.getQueryData(dmsQuery(api, orgId).queryKey), agentId);
      if (known) return void start(known);
      setOpening(true);
      api.dms
        .open(orgId, { agentId })
        .then(({ channelId }) => {
          void qc.invalidateQueries({ queryKey: keys.dms(orgId) });
          return start(channelId);
        })
        .catch(failed)
        .finally(() => setOpening(false));
    },
    [api, orgId, qc, failed, start],
  );
  return { call, pending: pending || opening };
}
