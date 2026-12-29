import { useSkills } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { skillsSplit } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedRow } from "@/ui";
import { useDirectory } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";

/**
 * Whose skills are here: whether the team's and each person's own are apart (`splits`), and whether the team's are
 * theirs to change (`admin`), since one who doesn't manage agents only keeps skills of their own.
 */
export function useSkillScopes() {
  const { orgId, org } = useOrg();
  const people = useDirectory().memberById.size;
  const skills = useSkills(orgId).data;
  return { splits: skillsSplit(people, skills ?? []), admin: can(org, "manage_agents") };
}

/** "Para quem": a skill for the whole team, or only for the person. */
export function WhoseRow({ personal, onChange }: { personal: boolean; onChange: (personal: boolean) => void }) {
  const { t } = useTranslation();
  const pick = async () => {
    const picked = await pickOne({
      title: t("skills.personal.forWhom"),
      value: personal ? "me" : "team",
      options: [
        { key: "team", label: t("skills.teach.forTeam"), leading: { kind: "icon", name: "members" } },
        { key: "me", label: t("skills.teach.forMe"), leading: { kind: "icon", name: "person" } },
      ],
    });
    if (picked && (picked === "me") !== personal) onChange(!personal);
  };
  return (
    <GroupedRow
      label={t("skills.personal.forWhom")}
      value={t(personal ? "skills.teach.forMe" : "skills.teach.forTeam")}
      menu
      onPress={() => void pick()}
    />
  );
}
