import { useLocalSearchParams } from "expo-router";
import { AgentSectionScreen } from "@/features/agents/AgentSectionScreen";
import { isAgentSectionView } from "@/features/agents/sections";
import { FocusLive } from "@/features/shared/parts";

/** One part of an agent's profile on its own screen (`?v=access|memory|did|instructions|routines|skills|files|channels`). */
export default function AgentViewRoute() {
  const { id, v } = useLocalSearchParams<{ id: string; v?: string }>();
  const view = isAgentSectionView(v) ? v : "access";
  return (
    <FocusLive>
      <AgentSectionScreen key={`${id}:${view}`} id={id} view={view} />
    </FocusLive>
  );
}
