import { type SkillDetail, useSaveSkillText, useSkill } from "@agenteschat/client";
import { type SkillText, skillChangedMeanwhile, skillTextOn, skillTitle } from "@agenteschat/client/lib/skills";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { placeKey } from "@/lib/server";
import { Button, GroupedHeader, Locked, SheetFoot, SheetTitle, TOUCH, useSheetWay, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useOrgId } from "../shared/hooks";
import { Loaded, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";
import { SkillDiff } from "./SkillDiff";
import { SkillWaits } from "./SkillWaits";
import { useSecretGuard } from "./useSecretGuard";
import { useUndoSkill } from "./useUndoSkill";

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

/**
 * A skill's own text, to write in: when it is for, and how it is done. Saved, it is the skill's next version, with the
 * way back in what is said. `from`: it starts from this text (an agent's proposal), and `onSaved` once it is saved.
 */
export function SkillTextTray(props: { id: string; from?: SkillText; onSaved?: () => void }) {
  const { t } = useTranslation();
  const skill = useSkill(useOrgId(), props.id);
  if (!skill.data) return <SkillWaits title={t("skills.one.editText")} skill={skill} />;
  return <Editor s={skill.data} read={() => skill.refetch().then((r) => r.data)} {...props} />;
}

function Editor({
  s,
  read,
  from,
  onSaved,
}: {
  s: SkillDetail;
  /** The skill as the server has it now. */
  read: () => Promise<SkillDetail | undefined>;
  from?: SkillText;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const { startAt } = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const undo = useUndoSkill();
  const guard = useSecretGuard();
  const save = useSaveSkillText(useOrgId(), s.id);
  const kept = `${placeKey()}|${s.id}`;
  const [now, setNow] = useState(() => (from ? undefined : left.get(kept)) ?? begin(s, from));
  useEffect(() => {
    left.delete(kept);
  }, [kept]);
  const { text, on, since } = now;
  const typed = !same(text, now.began);
  // Nothing written yet: one starts from what the skill says by now.
  if (!from && !typed && save.isIdle && s.version !== on.version) setNow(begin(s));
  const leave = useUnsavedGuard(typed);
  const saved = useHoldWhileBusy(save.isPending);
  const write = (part: Partial<SkillText>) => setNow((was) => ({ ...was, text: { ...was.text, ...part } }));

  const saveIt = async () => {
    try {
      await save.mutateAsync({ ...text, version: on.version });
      successHaptic();
      onSaved?.();
      toast({
        title: t("skills.saved", { name: skillTitle(s) }),
        icon: "check",
        action: { label: t("skills.undo"), onPress: () => void undo(s) },
      });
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
  const how = t("skills.one.how");
  const empty = !text.description.trim() || !text.body.trim();
  return (
    <>
      <SheetTitle
        title={t("skills.one.editText")}
        subtitle={skillTitle(s)}
        hint={s.source === "url" && s.sourceUrl ? t("skills.editLinkNote") : undefined}
      />
      <Locked when={save.isPending}>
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
        <Button
          variant="primary"
          wide
          label={t("skills.one.saveAs", { version: on.version + 1 })}
          loading={save.isPending}
          disabled={
            !save.isPending &&
            (same(text, on) || empty || overLimit(text.description, WHEN) || overLimit(text.body, HOW))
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
