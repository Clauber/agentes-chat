import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { wholeOf } from "@/features/new/written";
import { RoutineForm } from "@/features/routines/RoutineForm";
import { whenWay } from "@/features/routines/useRoutineSentence";
import { isSafeId } from "@/features/shared/logic";

/**
 * "Nova rotina", pushed over Rotinas; `?edit=<id>` is "Editar rotina", with `&when=<way>` the "when" that was picked
 * where it comes from and is set here, and `?written=` goes on with what was written of a new one in one line
 * (presentation set in `_layout`).
 */
export default function NewRoutineRoute() {
  const { edit, when, written } = useLocalSearchParams<{ edit?: string; when?: string; written?: string }>();
  const [begun] = useState(() => wholeOf("routine", written));
  return <RoutineForm editId={isSafeId(edit) ? edit : null} when={whenWay(when)} begun={begun} />;
}
