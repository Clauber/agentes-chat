import { dmsQuery, keys, useApi } from "@agenteschat/client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { router } from "@/ui/navigation";
import { chatHref } from "../links/logic";
import type { AskSent } from "./AskGlass";
import { useOrgId } from "./hooks";
import { useSayIn } from "./useSayIn";

/**
 * Says something to an agent in its direct conversation with this person, made on first use, from wherever they are
 * (`useAskGlass`): once it is there it answers what became of it and the way there. It fails only where there is no
 * conversation to say it in.
 */
export function useSayToAgent() {
  const api = useApi();
  const orgId = useOrgId();
  const qc = useQueryClient();
  const say = useSayIn();
  return useCallback(
    async (agentId: string, body: string): Promise<AskSent> => {
      const known = qc
        .getQueryData(dmsQuery(api, orgId).queryKey)
        ?.find((d) => d.with.type === "agent" && d.with.id === agentId);
      const { channelId } = known ?? (await api.dms.open(orgId, { agentId }));
      if (!known) void qc.invalidateQueries({ queryKey: keys.dms(orgId) });
      const how = await say({ channelId, body, calls: [agentId] });
      return { how, open: () => router.push(chatHref(channelId)) };
    },
    [api, orgId, qc, say],
  );
}
