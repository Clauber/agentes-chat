import { type Agent, useUpdateAgent } from "@agenteschat/client";
import { ownerPatchOf, ownerRoles, ownerValueOf, roleOwnerValue } from "@agenteschat/client/lib/agent-owner";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { type GroupedRowProps, ROW_ICON, RoleMark, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { Face } from "../shared/Face";
import { useOrgId, useOwnerRoles } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { successHaptic } from "../shared/parts";
import { useAgentRights } from "./rights";

const NO_OWNER = "__none__";

/** Who answers for an agent, as a row: the person with their face, or the role with its mark. Null for nobody unless editable. */
export function useOwnerRow(agent: Agent): GroupedRowProps | null {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const allRoles = useOwnerRoles();
  const update = useUpdateAgent(orgId, agent.id);
  const { dir, owner, ownerRole } = useAgentRights(agent.id);
  const editable = managesAgent(agent) && !isRightHand(agent);
  if (!owner && !editable) return null;

  const currentValue = ownerValueOf(agent, NO_OWNER);
  const pick = () => {
    const assignableRoles = ownerRoles(allRoles ?? []);
    const members = [...dir.memberById.values()];
    void pickOne({
      title: t("newAgent.owner"),
      value: currentValue,
      options: [
        ...assignableRoles.map((r) => ({
          key: roleOwnerValue(r.id),
          label: r.name,
          leading: { kind: "node" as const, node: <RoleMark color={r.color} icon={r.icon} size={24} /> },
        })),
        ...members.map((m) => ({
          key: m.userId,
          label: m.name,
          leading: { kind: "person" as const, userId: m.userId },
        })),
        {
          key: NO_OWNER,
          label: t("newAgent.noOwnerOption"),
          leading: { kind: "icon" as const, name: "shield" as const },
        },
      ],
    }).then((picked) => {
      if (picked === null || picked === currentValue) return;
      update.mutate(ownerPatchOf(picked, NO_OWNER), {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("mobile.agentEdit.saved"), agentId: agent.id });
        },
        onError: failed,
      });
    });
  };

  return {
    icon: "person",
    label: t("mobile.agent.responsible"),
    value: owner ?? t("newAgent.noOwnerOption"),
    wholeValue: true,
    valueLeading: ownerRole ? (
      <RoleMark color={ownerRole.color} icon={ownerRole.icon} size={ROW_ICON} />
    ) : agent.ownerUserId ? (
      <Face who={{ type: "person", id: agent.ownerUserId }} size={ROW_ICON} live={false} />
    ) : undefined,
    ...(editable ? { menu: true, disabled: update.isPending, onPress: pick } : {}),
  };
}
