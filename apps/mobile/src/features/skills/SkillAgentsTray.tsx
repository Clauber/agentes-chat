import type { Skill } from "@agenteschat/client";
import { useSkillAction, useSkills } from "@agenteschat/client";
import { answerWithin, noAnswer } from "@agenteschat/client/lib/errors";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFailed } from "../routines/hooks";
import { AgentsTray } from "../shared/AgentsTray";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useKnowers } from "./useKnowers";

/**
 * By workspace and skill, what is still being saved: one after another, also by a tray closed and opened again meanwhile,
 * so an agent touched twice ends as they were touched last.
 */
const saves = new Map<string, Promise<void>>();
/** How long one is waited for: one that never gets an answer would hold every later one of its skill. */
const ANSWER_MS = 30_000;

/** Which agents know a skill, each touch saved: on, they use it whenever the work asks for it. */
export function SkillAgentsTray({ skill }: { skill: Pick<Skill, "id" | "name" | "title" | "agentIds"> }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const action = useSkillAction(orgId);
  const failed = useFailed();
  // The tray is drawn once with what it was opened with: who knows it now is read from the library.
  const now = useSkills(orgId).data?.find((s) => s.id === skill.id) ?? skill;
  const known = useKnowers(now).map((a) => a.id);
  // What was touched here stands from that moment, before the library is read again.
  const [touched, setTouched] = useState<ReadonlyMap<string, boolean>>(new Map());
  const key = `${orgId}:${skill.id}`;
  const save = (agentIds: string[], enabled: boolean) => {
    setTouched((all) => new Map([...all, ...agentIds.map((id) => [id, enabled] as const)]));
    const saving = (saves.get(key) ?? Promise.resolve()).then(async () => {
      let refusal: unknown;
      for (const [i, agentId] of agentIds.entries())
        try {
          const skills = [{ skillId: skill.id, enabled }];
          await answerWithin(action.mutateAsync({ type: "assign", agentId, skills }), ANSWER_MS);
        } catch (error) {
          refusal ??= error;
          // One refused is only theirs; with no answer from the server, the rest isn't asked for either.
          const back = noAnswer(error) ? agentIds.slice(i) : [agentId];
          // The library says again whether they know it.
          setTouched((all) => new Map([...all].filter(([id]) => !back.includes(id))));
          if (noAnswer(error)) break;
        }
      // Said once, however many of them it refused.
      if (refusal !== undefined) failed(refusal);
      if (saves.get(key) === saving) saves.delete(key);
    });
    saves.set(key, saving);
  };
  return (
    <AgentsTray
      title={t("skills.agents.dialogTitle", { name: skillTitle(now) })}
      subtitle={t("skills.agents.dialogText")}
      agents={dir.agents}
      picked={dir.agents.filter((a) => touched.get(a.id) ?? known.includes(a.id)).map((a) => a.id)}
      onPick={(agentId, on) => save([agentId], on)}
      onAll={save}
    />
  );
}
