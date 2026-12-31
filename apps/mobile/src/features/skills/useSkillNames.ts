import type { SkillNames } from "@agenteschat/client/lib/skill-changes";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory, useMeId, useOwnerRoles } from "../shared/hooks";

/** What a skill's screens call the people, the agents and the roles whose ids it holds. */
export function useSkillNames(): SkillNames {
  const { t } = useTranslation();
  const dir = useDirectory();
  const me = useMeId() ?? "";
  const roles = useOwnerRoles();
  return useMemo(
    () => ({
      me,
      person: (id) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
      agent: (id) => dir.anyAgent(id)?.name ?? t("channel.unknownAgent"),
      role: (id) => roles?.find((r) => r.id === id)?.name ?? null,
    }),
    [dir, me, roles, t],
  );
}
