import { useLocalSearchParams } from "expo-router";
import { MemoryPage } from "@/features/memory/MemoryPage";

/** One memory: what it says, where it came from, and fixing or forgetting it. */
export default function MemoryDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MemoryPage id={id} />;
}
