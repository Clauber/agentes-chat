import { newClientId, postMessageMutation, useApi } from "@agenteschat/client";
import { MutationObserver, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { AskEnd } from "./AskGlass";
import { useMeId, useOrgId } from "./hooks";

export interface Saying {
  channelId: string;
  /** The conversation is a thread of that channel (a file's, a task's). */
  threadId?: string;
  body: string;
  meta?: Record<string, unknown>;
  /** The agents the words reach: they show as thinking right away. */
  calls?: readonly string[];
}

/**
 * Says something in a conversation from wherever one is, and answers what became of it. It never fails: a message
 * refused, or one that waits for the internet, stands in the conversation with its reason and its retry.
 */
export function useSayIn() {
  const api = useApi();
  const orgId = useOrgId();
  const meId = useMeId();
  const qc = useQueryClient();
  return useCallback(
    async ({ channelId, calls = [], ...message }: Saying): Promise<AskEnd> => {
      let how: AskEnd = "sent";
      await new MutationObserver(
        qc,
        postMessageMutation(api, qc, orgId, channelId, {
          me: { id: meId ?? "" },
          mentioned: () => [...calls],
          onFailed: (_error, { waits }) => {
            how = waits ? "waits" : "refused";
          },
        }),
      )
        .mutate({ ...message, clientId: newClientId() })
        .catch(() => {});
      return how;
    },
    [api, orgId, meId, qc],
  );
}
