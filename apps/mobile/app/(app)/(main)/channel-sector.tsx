import { useLocalSearchParams } from "expo-router";
import { PickSectorScreen } from "@/features/channel-sectors/PickSectorScreen";
import { LandOn } from "@/ui/navigation";

/** "Seção" of a channel (`?channelId=`) or an agent (`?agentId=`) (ADR 0260); neither: the home. */
export default function ChannelSectorRoute() {
  const { channelId, agentId } = useLocalSearchParams<{ channelId?: string; agentId?: string }>();
  if (channelId) return <PickSectorScreen channelId={channelId} />;
  if (agentId) return <PickSectorScreen agentId={agentId} />;
  return <LandOn href="/" />;
}
