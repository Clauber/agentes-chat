import { useCallback } from "react";
import { useToast } from "@/ui";
import { errorHaptic, useLatest } from "../../shared/parts";

/** Runs an edit of a live file. True once it went; refused, nothing changed and `says` tells why. */
export function useAttempt(says: (error: unknown) => string) {
  const toast = useToast();
  const why = useLatest(says);
  return useCallback(
    (edit: () => void): boolean => {
      try {
        edit();
        return true;
      } catch (error) {
        errorHaptic();
        toast({ title: why(error), icon: "x" });
        return false;
      }
    },
    [toast, why],
  );
}
