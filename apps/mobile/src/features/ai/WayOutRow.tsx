import { GroupedRow } from "@/ui";
import { useAiWayOut } from "./way-out";

/** The agent's way out (`useAiWayOut`) as a row of a card: under what says it stands still for its AI. */
export function WayOutRow({ agentId }: { agentId: string }) {
  const way = useAiWayOut(agentId);
  if (!way) return null;
  return (
    <GroupedRow
      icon={way.to === "ask" ? "send" : "brain"}
      label={way.label}
      chevron={way.to !== "ask"}
      disabled={way.disabled}
      onPress={way.onPress}
    />
  );
}
