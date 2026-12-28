import { useAiStatus, useWorkingRuns } from "@agenteschat/client";
import { waitingComputerByAgent } from "@agenteschat/client/lib/machine-outages";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { noInternetAgents } from "@agenteschat/client/lib/outages";
import { useMemo } from "react";
import { useOrg } from "@/providers/org";
import { usePlanHold } from "../ai/parts";
import { useWaitingItems } from "../chats/useWaitingItems";
import { useMachineOutages } from "../outages/queries";
import { useOrgId } from "../shared/hooks";
import { useWorkingNow } from "../shared/queries";
import { usePresenceOf } from "../status/hooks";
import { routinesNow, type TeamReads } from "./team-list";

/** What says how any agent stands for me (`teamStates`): read once, for the whole team or for one agent's page. */
export function useTeamReads() {
  const orgId = useOrgId();
  const { org } = useOrg();
  const runs = useWorkingRuns(orgId);
  const { items: waiting, refetch: waitingAgain } = useWaitingItems();
  const work = useWorkingNow();
  const outages = useMachineOutages();
  const presence = usePresenceOf();
  const ai = useAiStatus(orgId).data;
  // On a billing hold an AI comes after the plan: nobody is told that a team just made has none.
  const held = usePlanHold(orgId, org) !== null;
  const reads = useMemo<TeamReads>(
    () => ({
      waiting,
      work,
      routines: routinesNow(runs.data),
      presence,
      offline: waitingComputerByAgent(outages.outages),
      cutOff: noInternetAgents(outages.data),
      noAi: (id) => !held && aiStateOf(ai, id) === "no_ai",
    }),
    [waiting, work, runs.data, presence, outages.outages, outages.data, held, ai],
  );
  return { reads, runs, outages, waitingAgain };
}
