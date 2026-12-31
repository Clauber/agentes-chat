import { type SkillDetail, useDecideSkillChange, useSkill, useSkillVersion } from "@agenteschat/client";
import { upperFirst } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import {
  mayUndoVersion,
  type SkillVersionRow,
  skillEventText,
  skillVersionFacts,
  skillVersionRows,
  skillVersionText,
  skillViewer,
} from "@agenteschat/client/lib/skill-changes";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, DecisionRow, EmptyState, SkeletonList, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { LoadFailed } from "../shared/FirstUse";
import { useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, Loaded, successHaptic } from "../shared/parts";
import { ByFace, SkillCard } from "./ChangeCard";
import { SkillMarked } from "./SkillMarked";
import { TextWaits } from "./TextWaits";
import { useSkillNames } from "./useSkillNames";
import { useUndoSkill } from "./useUndoSkill";

/**
 * One version of a skill (`event`: its line of the history), pushed over its page: who made it and who let it in, over
 * its text with what it changed marked in it. At its foot, the way back to it.
 */
export function SkillVersionScreen({ id, event }: { id: string; event: string }) {
  const { t, i18n } = useTranslation();
  const { orgId } = useOrg();
  const names = useSkillNames();
  const skill = useSkill(orgId, id);
  const pull = usePullRefresh(() => skill.refetch());
  const s = skill.data;
  // What it is as it opened: undone or brought back, its line may change while the page is leaving.
  const now = s ? skillVersionRows(t, i18n.language, s, names).find((r) => r.id === event) : undefined;
  if (!s)
    return (
      <PaperScreen title={t("skills.versions.title")} pull={pull}>
        {skill.isError ? (
          <LoadFailed error={skill.error} onRetry={() => void skill.refetch()} size="page" />
        ) : (
          <SkeletonList rows={4} />
        )}
      </PaperScreen>
    );
  if (!now)
    return (
      <PaperScreen title={t("skills.versions.title")} subtitle={skillTitle(s)} pull={pull}>
        <EmptyState size="page" icon="clock" title={t("skills.one.goneTitle")} />
      </PaperScreen>
    );
  return <Version s={s} r={now} pull={pull} />;
}

function Version({ s, r, pull }: { s: SkillDetail; r: SkillVersionRow; pull: ReturnType<typeof usePullRefresh> }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const me = useMeId() ?? "";
  const names = useSkillNames();
  const toast = useToast();
  const failed = useFailed();
  const undo = useUndoSkill();
  const restore = useDecideSkillChange(orgId);
  const kept = useSkillVersion(orgId, s.id, r.version);
  const [undoing, setUndoing] = useState(false);
  const you = skillViewer(s, me, can(org, "manage_agents"));
  const title = skillTitle(s);
  const { by } = r.event;
  const mayUndo = mayUndoVersion(r.event, you, me);
  const version = r.event.restorable && you.level !== "use" ? r.version : null;
  const takeBack = async () => {
    setUndoing(true);
    if (await undo(s)) goBack();
    else setUndoing(false);
  };
  const bringBack = (n: number) =>
    void restore.mutateAsync({ type: "restore", id: s.id, version: n }).then((done) => {
      successHaptic();
      // One that isn't live yet stands on the skill's page, where its author follows it.
      if (!("change" in done && done.change))
        toast({
          title: t("skills.versions.used", { name: title, version: n }),
          icon: "check",
          action: { label: t("skills.undo"), onPress: () => void undo(s) },
        });
      goBack();
    }, failed);
  const back = mayUndo ? (
    <Button
      variant="secondary"
      wide
      label={t("skills.undo")}
      loading={undoing}
      disabled={restore.isPending}
      onPress={() => void takeBack()}
    />
  ) : null;
  const foot =
    version !== null ? (
      <DecisionRow
        main={
          <Button
            variant="primary"
            wide
            label={t(you.level === "edit" ? "skills.versions.use" : "skills.versions.request")}
            loading={restore.isPending}
            disabled={undoing}
            onPress={() => bringBack(version)}
          />
        }
        other={back}
      />
    ) : (
      back
    );
  return (
    <PaperScreen
      title={r.version === null ? title : r.current ? t("skills.versions.nameCurrent", { version: r.version }) : r.name}
      subtitle={r.version === null ? undefined : title}
      pull={pull}
      {...(foot ? { foot } : {})}
    >
      <SkillCard
        lead={<ByFace by={by} />}
        title={skillEventText(t, r.event, names)}
        line={upperFirst(skillVersionFacts(t, i18n.language, r.event, names))}
      />
      {r.version !== null && kept.isPending && kept.fetchStatus !== "idle" ? (
        <TextWaits />
      ) : (
        <Loaded>
          <SkillMarked {...skillVersionText(s, r.event, kept.data)} title={title} />
        </Loaded>
      )}
    </PaperScreen>
  );
}
