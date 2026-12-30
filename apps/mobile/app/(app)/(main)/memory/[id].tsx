import { useLocalSearchParams } from "expo-router";
import { MemoryPage } from "@/features/memory/MemoryPage";
import { isSafeId } from "@/features/shared/logic";

/** One memory: what it says, where it came from, and fixing or forgetting it. `agent`: whose, to find it in that agent's own list. */
export default function MemoryDetailRoute() {
  const { id, agent } = useLocalSearchParams<{ id: string; agent?: string }>();
  return <MemoryPage id={id} agent={isSafeId(agent) ? agent : undefined} />;
}
