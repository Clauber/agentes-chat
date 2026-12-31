import {
  type SkillChange,
  type SkillDetail,
  useDecideSkillChange,
  useSaveSkillText,
  useSkill,
} from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { skillSavesText, skillViewer } from "@agenteschat/client/lib/skill-changes";
import { type SkillText, skillChangedMeanwhile, skillTextOn, skillTitle } from "@agenteschat/client/lib/skills";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { placeKey } from "@/lib/server";
import { useOrg } from "@/providers/org";
import { Button, GroupedHeader, Locked, SheetFoot, SheetTitle, Text, TOUCH, useSheetWay } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useMeId, useOrgId } from "../shared/hooks";
import { Loaded, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";
import { SkillDiff } from "./SkillDiff";
import { SkillWaits } from "./SkillWaits";
import { useSecretGuard } from "./useSecretGuard";
import { useSkillNames } from "./useSkillNames";
import { useSkillSaved } from "./useSkillSaved";

/** How much each text holds (the server's own limits). */
const WHEN = { max: 1024 };
const HOW = { max: 200_000 };

/** A skill's text while it is written. */
interface Editing {
  text: SkillText;
  /** What it was as one started: only what was written since is asked about before it is dropped. */
  began: SkillText;
  /** The version it is saved over, and what that one says. */
  on: SkillText & { version: number };
  /** What somebody changed in the skill meanwhile, found out as a save was refused. */
  since?: { before: SkillText; after: SkillText };
}

const same = (a: SkillText, b: SkillText) => a.description === b.description && a.body === b.body;

const begin = (s: SkillDetail, from?: SkillText): Editing => {
  const on = skillTextOn(s);
  const text = from ? { description: from.description, body: from.body } : on;
  return { text, began: text, on };
};

/** What was being written as its writer left for where a key found in it is kept, to go on with here. In memory only. */
const left = new Map<string, Editing>();

interface Opened {
  id: string;
  /** It starts from this text: an agent's proposal, or `change`'s. */
  from?: SkillText | undefined;
  /** The change it starts on: the person's own to fix, or one that waits for them, which saving then lets in. */
  change?: SkillChange | undefined;
  onSaved?: (() => void) | undefined;
}

/**
 * A skill's own text, to write in: when it is for, and how it is done. Saved, it is the skill's next version, with the
 * way back in what is said, or a change that waits, as its foot says (ADR 0348).
 */
export function SkillTextTray(props: Opened) {
  const { t } = useTranslation();
  const skill = useSkill(useOrgId(), props.id);
  if (!skill.data) return <SkillWaits title={t("skills.edit")} skill={skill} />;
  return <Editor s={skill.data} read={() => skill.refetch().then((r) => r.data)} {...props} />;
}

function Editor({
  s,
  read,
  from,
  change,
  onSaved,
}: Opened & {
  s: SkillDetail;
  /** The skill as the server has it now. */
  read: () => Promise<SkillDetail | undefined>;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const { startAt } = useSheetWay();
  const failed = useFailed();
  const says = useSkillSaved();
  const guard = useSecretGuard();
  const names = useSkillNames();
  const { orgId, org } = useOrg();
  const you = skillViewer(s, useMeId() ?? "", can(org, "manage_agents"));
  const save = useSaveSkillText(orgId, s.id);
  const approve = useDecideSkillChange(orgId);
  // Somebody else may decide it meanwhile: saving still says so, and never makes a change of the person's own.
  const [theirs] = useState(() => (change?.mayDecide ? change : null));
  const pending = save.isPending || approve.isPending;
  const kept = `${placeKey()}|${s.id}|${change?.id ?? ""}`;
  const [now, setNow] = useState(() => (from && !change ? undefined : left.get(kept)) ?? begin(s, from));
  useEffect(() => {
    left.delete(kept);
  }, [kept]);
  const { text, on, since } = now;
  const typed = !same(text, now.began);
  // Nothing written yet: one starts from what the skill says by now.
  if (!from && !typed && save.isIdle && s.version !== on.version) setNow(begin(s));
  const leave = useUnsavedGuard(typed);
  const saved = useHoldWhileBusy(pending);
  const write = (part: Partial<SkillText>) => setNow((was) => ({ ...was, text: { ...was.text, ...part } }));

  const saveIt = async () => {
    try {
      const done = theirs
        ? await approve.mutateAsync({ type: "approve", changeId: theirs.id, version: on.version, text })
        : await save.mutateAsync({ ...text, version: on.version });
      successHaptic();
      onSaved?.();
      says(s, done);
      leave();
      saved(sheet.close);
    } catch (error) {
      failed(error);
      if (!skillChangedMeanwhile(error)) return;
      // What was written stays, to be saved over what the skill says now, under what changed in it meanwhile.
      const fresh = await read();
      if (!fresh) return;
      const after = skillTextOn(fresh);
      setNow((was) => ({ ...was, on: after, since: { before: was.since?.before ?? was.on, after } }));
      startAt?.(0);
    }
  };
  const when = t("skills.description");
  const how = t("skills.one.text");
  const edits = you.level === "edit";
  const empty = !text.description.trim() || !text.body.trim();
  return (
    <>
      <SheetTitle
        title={t("skills.edit")}
        subtitle={skillTitle(s)}
        hint={s.source === "url" && s.sourceUrl ? t("skills.editLinkNote") : undefined}
      />
      <Locked when={pending}>
        {since ? (
          <Loaded>
            <GroupedHeader>{t("skills.one.changes")}</GroupedHeader>
            <SkillDiff {...since} />
          </Loaded>
        ) : null}
        <GroupedHeader hint={{ name: t("common.about", { label: when }), text: t("skills.descriptionHelp") }}>
          {when}
        </GroupedHeader>
        <TextArea
          plain
          scrollEnabled={false}
          value={text.description}
          onChangeText={(description) => write({ description })}
          limit={WHEN}
          minHeight={TOUCH}
          accessibilityLabel={when}
        />
        <GroupedHeader>{how}</GroupedHeader>
        <TextArea
          plain
          scrollEnabled={false}
          value={text.body}
          onChangeText={(body) => write({ body })}
          limit={HOW}
          minHeight={BODY}
          accessibilityLabel={how}
        />
      </Locked>
      <SheetFoot>
        <Text variant="footnote" tone="muted" style={styles.says}>
          {skillSavesText(t, s, you, names, theirs)}
        </Text>
        <Button
          variant="primary"
          wide
          label={t(edits ? "common.save" : "skills.change.sendForApproval")}
          loading={pending}
          disabled={
            !pending && (same(text, on) || empty || overLimit(text.description, WHEN) || overLimit(text.body, HOW))
          }
          onPress={() =>
            guard(`${text.description}\n${text.body}`, {
              saved: `${on.description}\n${on.body}`,
              save: () => void saveIt(),
              onRemove: (out, leaves) => {
                const next = { ...now, text: { description: out(text.description), body: out(text.body) } };
                if (leaves) left.set(kept, next);
                setNow(next);
              },
            })
          }
        />
      </SheetFoot>
    </>
  );
}

/** Room to write in, when there is little yet. */
const BODY = 160;

const styles = StyleSheet.create({ says: { textAlign: "center" } });
