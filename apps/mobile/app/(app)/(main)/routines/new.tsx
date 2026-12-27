import { useLocalSearchParams } from "expo-router";
import { RoutineForm } from "@/features/routines/RoutineForm";
import { isSafeId } from "@/features/shared/logic";

/** "Nova rotina", pushed over Rotinas or an agent's routines; `?edit=<id>` is "Editar rotina", `?agentId=<id>` pre-picks the agent. */
export default function NewRoutineRoute() {
  const { edit, agentId } = useLocalSearchParams<{ edit?: string; agentId?: string }>();
  return <RoutineForm editId={isSafeId(edit) ? edit : null} initialAgentId={isSafeId(agentId) ? agentId : null} />;
}
