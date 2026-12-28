import type { LiveRoom } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useLatest } from "../../shared/parts";

/**
 * Says that what was in one's hands was just deleted, with the way to have it back. What was done since goes with it: a
 * file is taken back one step after another.
 */
export function useSaysDeleted(room: LiveRoom | null) {
  const { t } = useTranslation();
  const toast = useToast();
  return useLatest(() => {
    const undo = room?.undo;
    const step = undo?.undoStack.at(-1);
    toast({
      title: t("mobile.live.doc.deleted"),
      icon: "trash",
      action: {
        label: t("mobile.live.menu.undo"),
        onPress: () => {
          while (undo && step && undo.undoStack.includes(step)) undo.undo();
        },
      },
    });
  });
}
