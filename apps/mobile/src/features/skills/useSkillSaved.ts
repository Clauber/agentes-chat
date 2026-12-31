import type { SkillChange, SkillDetail } from "@agenteschat/client";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useUndoSkill } from "./useUndoSkill";

/**
 * Says that a skill changed, with the way back: from what saving its text answered, or a change let in. One that isn't
 * live yet says nothing here: its page shows where it stands.
 */
export function useSkillSaved() {
  const { t } = useTranslation();
  const toast = useToast();
  const undo = useUndoSkill();
  return (s: SkillDetail, saved: SkillDetail | SkillChange) => {
    const change = "status" in saved ? saved : saved.change;
    if (change && change.status !== "applied") return;
    toast({
      title: t("skills.change.approved", {
        name: skillTitle(s),
        version: change?.appliedVersion ?? ("version" in saved ? saved.version : ""),
      }),
      icon: "check",
      action: { label: t("skills.undo"), onPress: () => void undo(s) },
    });
  };
}
