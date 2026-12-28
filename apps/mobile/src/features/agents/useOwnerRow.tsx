import type { Agent } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { type GroupedRowProps, ROW_ICON, RoleMark } from "@/ui";
import { Face } from "../shared/Face";
import { useAgentRights } from "./rights";

/** Who answers for an agent, as a row: the person with their face, or the role with its mark. Null for nobody. */
export function useOwnerRow(agent: Agent): GroupedRowProps | null {
  const { t } = useTranslation();
  const { owner, ownerRole } = useAgentRights(agent.id);
  if (!owner) return null;
  return {
    icon: "person",
    label: t("mobile.agent.responsible"),
    value: owner,
    wholeValue: true,
    valueLeading: ownerRole ? (
      <RoleMark color={ownerRole.color} icon={ownerRole.icon} size={ROW_ICON} />
    ) : agent.ownerUserId ? (
      <Face who={{ type: "person", id: agent.ownerUserId }} size={ROW_ICON} live={false} />
    ) : undefined,
  };
}
