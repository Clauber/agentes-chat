import type { Skill } from "@agenteschat/client";
import { useSkillAction } from "@agenteschat/client";
import { lockedForSkill } from "@agenteschat/client/lib/right-hand";
import { Button, Dialog, DialogBody, DialogFooter, Locked } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentSwitches } from "@/components/AgentSwitches";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { skillTitle } from "./common";

/**
 * "Agentes", from a skill's page or its row in the list: which agents know it, and whether the ones made from now on do
 * (`newAgents`, for who manages a team skill), saved together.
 */
export function SkillAgentsDialog({
  skill,
  newAgents = false,
  onClose,
}: {
  skill: Pick<Skill, "id" | "name" | "title" | "agentIds" | "defaultForNewAgents" | "ownerUserId">;
  newAgents?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const action = useSkillAction(org.id);
  const locked = lockedForSkill(t, org, useDirectory(org.id).agents, skill);
  const [who, setWho] = useState<string[]>(skill.agentIds ?? []);
  const [born, setBorn] = useState(skill.defaultForNewAgents);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const save = async () => {
    const before = new Set(skill.agentIds ?? []);
    const after = new Set(who);
    const changed = [...new Set([...before, ...after])].filter((a) => before.has(a) !== after.has(a));
    setSaving(true);
    try {
      for (const agentId of changed)
        await action.mutateAsync({
          type: "assign",
          agentId,
          skills: [{ skillId: skill.id, enabled: after.has(agentId) }],
        });
      if (newAgents && born !== skill.defaultForNewAgents)
        await action.mutateAsync({ type: "update", id: skill.id, patch: { defaultForNewAgents: born } });
      if (changed.length > 0 || born !== skill.defaultForNewAgents) toast.show(t("skills.one.agentsSaved"));
      onClose();
    } catch {
      // The app's error toast says why; the dialog stays open on what was picked.
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !saving && onClose()}
      title={t("skills.one.agents")}
      description={t("skills.one.agentsText", { name: skillTitle(skill) })}
      closeLabel={t("common.close")}
      size="sm"
    >
      <Locked when={saving}>
        <DialogBody>
          <AgentSwitches
            value={who}
            onChange={setWho}
            locked={locked}
            last={
              newAgents
                ? {
                    checked: born,
                    onChange: setBorn,
                    label: t("skills.one.newAgents"),
                    detail: t("skills.one.newAgentsText"),
                  }
                : undefined
            }
          />
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button disabled={saving} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" loading={saving} disabled={saving} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
