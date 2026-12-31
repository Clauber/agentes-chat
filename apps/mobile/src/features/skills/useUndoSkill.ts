import { type Skill, useSkillAction } from "@agenteschat/client";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";

/**
 * Takes a skill's last change back, whoever made it, and says so: from what says it was made, and from its history.
 * Answers whether it went.
 */
export function useUndoSkill() {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const action = useSkillAction(useOrgId());
  return (s: Pick<Skill, "id" | "name" | "title">): Promise<boolean> =>
    action.mutateAsync({ type: "undoUpdate", id: s.id }).then(
      () => {
        successHaptic();
        toast({ title: t("skills.one.undone", { name: skillTitle(s) }), icon: "check" });
        return true;
      },
      (error) => {
        failed(error);
        return false;
      },
    );
}
