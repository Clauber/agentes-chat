import { useComputerSetup } from "@agenteschat/client";
import { computerEdition } from "@agenteschat/client/lib/computer";
import { planHoldOf } from "@agenteschat/client/lib/no-ai";
import { useOrg } from "@/components/org-context";

// Apart from the plans' steps (`ConnectAiSteps.tsx`) and from the way to a plan (`HoldPlanButton.tsx`): cards everywhere
// (a message's, the Home's first steps, a shared file's) read the hold, and those come only with what shows them. What
// the public drive reaches leaves the first load's shared file for ones of its own (`vite-workspace-chunks.ts`).

/** The billing hold on this workspace that stops its plans (`planHoldOf`). */
export function usePlanHold() {
  const { org } = useOrg();
  return planHoldOf(computerEdition(useComputerSetup(org.id).data), org.standing);
}
