import { useLocalSearchParams } from "expo-router";
import { AGENT_VIEWS } from "@/features/agents/view-link";
import { AgentViewScreen } from "@/features/agents/views/AgentViewScreen";
import { FocusLive } from "@/features/shared/parts";

/** One part of an agent on its own screen (`?v=`, `AGENT_VIEWS`), pushed from its page. */
export default function AgentViewRoute() {
  const { id, v } = useLocalSearchParams<{ id: string; v?: string }>();
  const view = AGENT_VIEWS.find((x) => x === v) ?? "access";
  return (
    <FocusLive>
      <AgentViewScreen key={`${id}:${view}`} id={id} view={view} />
    </FocusLive>
  );
}
