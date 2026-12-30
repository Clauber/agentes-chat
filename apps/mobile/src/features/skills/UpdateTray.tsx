import { type SkillDetail, type SkillSourceUpdate, useSkill, useSkillAction } from "@agenteschat/client";
import {
  changedByText,
  changesSinceLink,
  relightsSkillUpdate,
  skillPendingViews,
  skillTitle,
  skillUpdateErrorText,
  skillUpdateWords,
} from "@agenteschat/client/lib/skills";
import { diffLines } from "@agenteschat/ui/diff";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ACT_LINE, Button, DiffView, GroupedHeader, Locked, SheetFoot, SheetTitle, Text, useToast } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SHEET_GAP, SPACE } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { useFailed } from "../routines/hooks";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { WaitingCard } from "../shared/WaitingCard";
import { SkillDiff } from "./SkillDiff";
import { useUndoSkill } from "./useUndoSkill";

/** What an update from a skill's link is about, in words, and who changed the skill here since the link last did. */
function useUpdateWords(s: SkillDetail) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const by = changedByText(
    t,
    i18n.language,
    changesSinceLink(s),
    (id) => dir.agentById.get(id)?.name ?? t("channel.unknownAgent"),
  );
  const words = skillUpdateWords(t, i18n.language, s);
  return { ...words, lead: [by && `${by}.`, words.waiting?.lead].filter(Boolean).join(" ") };
}

/** An update that was let go comes back to be chosen. */
function useReopenUpdate() {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const action = useSkillAction(useOrgId());
  const reopen = (s: SkillDetail) =>
    void action.mutateAsync({ type: "reopenUpdate", id: s.id }).then(() => {
      successHaptic();
      toast({ title: t("skills.pending.reopened", { name: skillTitle(s) }), icon: "check" });
    }, failed);
  return { reopen, busy: action.isPending };
}

/**
 * What a skill's link asks of whoever keeps it, on its page: an update that waits for them to choose, since it would
 * change files that run or what the agents wrote. Or that they chose, with the way back. Or that it couldn't be read.
 */
export function SkillUpdate({ s }: { s: SkillDetail }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const failed = useFailed();
  const action = useSkillAction(useOrgId());
  const { reopen, busy } = useReopenUpdate();
  const { waiting, kept, lead } = useUpdateWords(s);
  const open = () => sheet.open(<UpdateTray s={s} />);
  return (
    <>
      {waiting ? (
        <View style={styles.card}>
          <WaitingCard
            title={waiting.title}
            titleLines={0}
            action={{ label: t("skills.history.show"), onPress: open }}
            onPress={open}
            accessibilityLabel={lead ? `${waiting.title}. ${lead}` : waiting.title}
          >
            {lead ? (
              <Text variant="small" tone="muted">
                {lead}
              </Text>
            ) : null}
          </WaitingCard>
        </View>
      ) : null}
      {kept ? (
        <View style={[ACT_LINE.row, styles.kept]}>
          <Text variant="small" tone="muted" style={ACT_LINE.text}>
            {kept}
          </Text>
          <Button variant="text" size="sm" label={t("skills.undo")} loading={busy} onPress={() => reopen(s)} />
        </View>
      ) : null}
      {s.updateError ? (
        <View style={styles.failed}>
          <Note icon="alert">{skillUpdateErrorText(t, s.updateError)}</Note>
          {relightsSkillUpdate(s.updateError) ? (
            <Button
              variant="secondary"
              size="sm"
              label={t("skills.updateFailed.relight")}
              loading={action.isPending}
              onPress={() =>
                void action.mutateAsync({ type: "update", id: s.id, patch: { autoUpdate: true } }).catch(failed)
              }
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

/**
 * An update from a skill's link, with what it changes in sight before it is chosen: what the agents wrote here beside
 * what the link has, or only the link's, and each file that will run on their computers.
 */
function UpdateTray({ s: opened }: { s: SkillDetail }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const undo = useUndoSkill();
  const action = useSkillAction(orgId);
  const chosen = useHoldWhileBusy(action.isPending);
  const [choice, setChoice] = useState<"apply" | "keep" | null>(null);
  // Chosen, it waits no more: what was read stays while the tray is leaving.
  const now = useSkill(orgId, opened.id).data;
  const last = useRef(opened);
  if (now?.pending && choice === null) last.current = now;
  const s = last.current;
  const { waiting, lead } = useUpdateWords(s);
  if (!waiting) return null;
  const choose = async (apply: boolean) => {
    setChoice(apply ? "apply" : "keep");
    const name = skillTitle(s);
    try {
      const done = await action.mutateAsync({ type: apply ? "approveUpdate" : "dismissUpdate", id: s.id });
      if (apply && (done as SkillSourceUpdate).status === "waiting") {
        // The link changed once more, past what was read here.
        setChoice(null);
        return toast({ title: t("skills.pending.changedAgain", { name }), icon: "info" });
      }
      successHaptic();
      // Kept as it is, the page says so where the card stood, with the way back: a toast would only say it twice.
      if (apply)
        toast({
          title: t(waiting.applied, { name }),
          icon: "check",
          action: { label: t("skills.undo"), onPress: () => void undo(s) },
        });
      chosen(sheet.close);
    } catch (error) {
      failed(error);
      setChoice(null);
    }
  };
  // Both changed it: each side's own change. Else what the link brings, where it changes the text at all.
  const views = skillPendingViews(s).filter((v) => v.id !== "compare" || !s.pending?.base);
  const files = s.pending?.files ?? [];
  const [only] = views;
  return (
    <>
      <SheetTitle title={t("skills.waitingChip")} subtitle={waiting.since} />
      <Locked when={action.isPending} style={styles.parts}>
        {lead ? (
          <Text variant="body" tone="ink2">
            {lead}
          </Text>
        ) : null}
        {!s.pending ? (
          <Text variant="small" tone="muted">
            {t("skills.diff.unavailable")}
          </Text>
        ) : null}
        {views.length > 1 ? (
          views.map((v) => (
            <View key={v.id}>
              <GroupedHeader>{t(`skills.diff.${v.id}`)}</GroupedHeader>
              <SkillDiff before={v.before} after={v.after} />
            </View>
          ))
        ) : only && (files.length === 0 || differs(only)) ? (
          <SkillDiff before={only.before} after={only.after} />
        ) : null}
        {files.length > 0 ? (
          <View>
            <GroupedHeader>{t("skills.diff.files")}</GroupedHeader>
            <View style={styles.files}>
              {files.map((f) => (
                <FileChange key={f.path} {...f} />
              ))}
            </View>
          </View>
        ) : null}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={waiting.apply}
          loading={choice === "apply"}
          disabled={choice === "keep"}
          onPress={() => void choose(true)}
        />
        <Button
          variant="secondary"
          wide
          label={waiting.keep}
          loading={choice === "keep"}
          disabled={choice === "apply"}
          onPress={() => void choose(false)}
        />
      </SheetFoot>
    </>
  );
}

const differs = ({ before, after }: ReturnType<typeof skillPendingViews>[number]) =>
  before.body !== after.body || before.description !== after.description;

/** A file that runs on the agents' computers, as the update would leave it. */
function FileChange({ path, before, after, large }: NonNullable<SkillDetail["pending"]>["files"][number]) {
  const { t } = useTranslation();
  return (
    <View style={styles.file}>
      <Text variant="small">
        {path}
        <Text variant="small" tone="muted">
          {` · ${t(before === null && !large ? "skills.diff.newFile" : "skills.diff.changedFile")}`}
        </Text>
      </Text>
      {large || after === null ? (
        <Text variant="small" tone="muted">
          {t("skills.diff.large")}
        </Text>
      ) : (
        <DiffView lines={diffLines(before?.split("\n") ?? [], after.split("\n"))} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: SCREEN_X, marginTop: SPACE[4] },
  kept: { alignItems: "center", columnGap: SPACE[3], marginHorizontal: PAGE_X, marginTop: SPACE[4] },
  failed: { gap: SPACE[2], marginHorizontal: PAGE_X, marginTop: SPACE[4] },
  parts: { gap: SHEET_GAP },
  files: { gap: SPACE[4] },
  file: { gap: SPACE[2] },
});
