import { type SkillDetail, type SkillProposal, useSaveSkillText, useSkill } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { skillSavesText, skillViewer } from "@agenteschat/client/lib/skill-changes";
import { skillChangedMeanwhile } from "@agenteschat/client/lib/skills";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { drafts } from "@/lib/drafts";
import { useOrg } from "@/providers/org";
import { Button, Locked, SHEET_PICTURE, SheetFoot, SheetTitle, Text, useSheetWay } from "@/ui";
import { SHEET_GAP } from "@/ui/rhythm";
import { useFailed } from "../routines/hooks";
import { AgentFace } from "../shared/Face";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useMeId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { SkillDiff } from "./SkillDiff";
import { SkillTextTray } from "./SkillTextTray";
import { SkillWaits } from "./SkillWaits";
import { useSecretGuard } from "./useSecretGuard";
import { useSkillNames } from "./useSkillNames";
import { useSkillSaved } from "./useSkillSaved";
import { useWriting, writings } from "./writings";

/** A skill's text as an agent wrote it again, and the words it was asked with, until it is applied. */
export interface Proposed {
  proposal: SkillProposal;
  words: string;
}

/**
 * What an agent proposes to change in a skill, to read before it counts: nothing is saved until it is sent, or taken
 * into one's own hands first ("Edit first"). Closed, it waits in the page's glass (`useWritesGlass`). `at`: where it is
 * kept (`writings`), with the words that asked for it.
 */
export function ProposalTray({ at, id }: { at: string; id: string }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const me = useMeId() ?? "";
  const names = useSkillNames();
  const dir = useDirectory();
  const sheet = useSheet();
  const { push } = useSheetWay();
  const failed = useFailed();
  const says = useSkillSaved();
  const guard = useSecretGuard();
  const save = useSaveSkillText(orgId, id);
  const applied = useHoldWhileBusy(save.isPending);
  const skill = useSkill(orgId, id);
  const writing = useWriting<Proposed>(at);
  // Applied, the skill already reads as the change does: what was compared stays while the tray is leaving.
  const last = useRef<{ now: Proposed; s: SkillDetail } | null>(null);
  if (writing?.at === "written" && skill.data && !save.isPending && !save.isSuccess)
    last.current = { now: writing.result, s: skill.data };
  const hand = rightHandOf(dir.agents);
  const title = t("skills.one.proposal", agentGrammar(hand?.name ?? RIGHT_HAND_DEFAULT.name));
  if (!last.current) return writing?.at === "written" ? <SkillWaits title={title} skill={skill} /> : null;
  const { now, s } = last.current;
  const { proposal, words } = now;
  const you = skillViewer(s, me, can(org, "manage_agents"));

  const letGo = () => {
    drafts.set(at, "");
    drafts.left();
    writings.drop(at);
  };
  const apply = async () => {
    try {
      const done = await save.mutateAsync({ ...proposal, words });
      successHaptic();
      letGo();
      says(s, done);
      applied(sheet.close);
    } catch (error) {
      failed(error);
      if (!skillChangedMeanwhile(error)) return;
      // Changed meanwhile: it is compared with what the skill says now, and applied over that if it is still wanted.
      const fresh = (await skill.refetch()).data;
      if (fresh) writings.change<Proposed>(at, (p) => ({ ...p, proposal: { ...p.proposal, version: fresh.version } }));
    }
  };
  return (
    <>
      <SheetTitle
        title={title}
        leading={hand ? <AgentFace agentId={hand.id} size={SHEET_PICTURE} live={false} /> : undefined}
      />
      <Locked when={save.isPending} style={{ gap: SHEET_GAP }}>
        <Text variant="small" tone="muted">
          {t("skills.one.proposalAsked", { words })}
        </Text>
        <SkillDiff before={s} after={proposal} />
      </Locked>
      <SheetFoot>
        <Text variant="footnote" tone="muted" style={styles.says}>
          {skillSavesText(t, s, you, names)}
        </Text>
        <Button
          variant="primary"
          wide
          label={t(you.level === "edit" ? "common.save" : "skills.change.sendForApproval")}
          loading={save.isPending}
          onPress={() =>
            guard(`${proposal.description}\n${proposal.body}\n${words}`, {
              saved: `${s.description}\n${s.body}`,
              save: () => void apply(),
              onRemove: (out) =>
                writings.change<Proposed>(at, (p) => ({
                  words: out(p.words),
                  proposal: { ...p.proposal, description: out(p.proposal.description), body: out(p.proposal.body) },
                })),
            })
          }
        />
        <Button
          variant="secondary"
          wide
          label={t("skills.one.editFirst")}
          disabled={save.isPending}
          onPress={() => push?.(<SkillTextTray id={id} from={proposal} onSaved={letGo} />)}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({ says: { textAlign: "center" } });
