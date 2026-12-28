import type { Seat } from "@agenteschat/client/lib/seat";
import { router } from "@/ui/navigation";

/**
 * Opens an agent's computer full screen. `seat`: the right hand's shared place on the workspace's computer instead
 * of the viewer's own (ADR 0175). `call`: opened from this call, whose people go on watching once control is taken.
 */
export const openComputer = (agentId: string, seat?: Seat, call?: string) =>
  router.push(
    seat || call
      ? { pathname: "/computer/[agentId]", params: { agentId, ...(seat && { seat }), ...(call && { call }) } }
      : `/computer/${agentId}`,
  );
