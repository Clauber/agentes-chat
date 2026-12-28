import { useLocalSearchParams } from "expo-router";
import { RoutineForm } from "@/features/routines/RoutineForm";
import { whenWay } from "@/features/routines/useRoutineSentence";
import { isSafeId } from "@/features/shared/logic";

/**
 * "Nova rotina", pushed over Rotinas; `?edit=<id>` is "Editar rotina", with `&when=<way>` the "when" that was picked on
 * its page and is set here, and `?agent=<id>` one already for that agent (presentation set in `_layout`).
 */
export default function NewRoutineRoute() {
  const { edit, agent, when } = useLocalSearchParams<{ edit?: string; agent?: string; when?: string }>();
  return (
    <RoutineForm editId={isSafeId(edit) ? edit : null} forAgent={isSafeId(agent) ? agent : null} when={whenWay(when)} />
  );
}
