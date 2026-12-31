import { useLocalSearchParams } from "expo-router";
import { AgentSignatureScreen } from "@/features/agents/SignatureScreen";

/** What stands under an agent's emails. */
export default function AgentEmailSignatureRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AgentSignatureScreen key={id} id={id} />;
}
