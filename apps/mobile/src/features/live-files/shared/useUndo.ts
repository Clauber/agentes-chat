import type { LiveRoom } from "@agenteschat/client";
import { useCallback, useSyncExternalStore } from "react";

/** What tells that there is another step to undo or to do again. */
const EVENTS = ["stack-item-added", "stack-item-popped", "stack-cleared"] as const;

/** Whether this person's last change to a file can be undone, and the last one they undid done again. */
export function useUndo(room: LiveRoom | null): { undoes: boolean; redoes: boolean } {
  const undo = room?.undo;
  const heard = useCallback(
    (tell: () => void) => {
      for (const event of EVENTS) undo?.on(event, tell);
      return () => {
        for (const event of EVENTS) undo?.off(event, tell);
      };
    },
    [undo],
  );
  const undoes = useSyncExternalStore(heard, () => undo?.canUndo() ?? false);
  const redoes = useSyncExternalStore(heard, () => undo?.canRedo() ?? false);
  return { undoes, redoes };
}
