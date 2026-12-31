import { useSkill, useSkillChange } from "@agenteschat/client";
import { useNavigate } from "@tanstack/react-router";
import { useOrg } from "@/components/org-context";
import { ChangeCard } from "./ChangeCard";
import { skillTitle } from "./common";
import { SkillMarked } from "./SkillMarked";
import "./skills.css";

/**
 * A notice of a change to a skill, read where it is: the same card and marked text as the skill's page, while the change
 * is still someone's to decide or fix. Anything else, the notice's own words say.
 */
export function SkillChangeRead({ skillId, changeId }: { skillId: string; changeId: string }) {
  const { org } = useOrg();
  const navigate = useNavigate();
  const skill = useSkill(org.id, skillId).data;
  const change = useSkillChange(org.id, changeId).data;
  if (!skill || !change || !(change.mayDecide || (change.mine && ["returned", "waiting"].includes(change.status))))
    return null;
  return (
    <div className="sk-read">
      <ChangeCard
        skill={skill}
        change={change}
        onEdit={() =>
          void navigate({
            to: "/org/$orgId/skills/$skillId",
            params: { orgId: org.id, skillId },
            search: { change: changeId, edit: 1 },
          })
        }
      />
      <SkillMarked before={change.before} after={change.after} files={change.files} title={skillTitle(skill)} />
    </div>
  );
}
