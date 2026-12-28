import { type SkillDetail, type SkillEvent, type SkillUse, useSkill } from "@agenteschat/client";
import { capitalize, whenAt } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { diffLines } from "@agenteschat/ui/diff";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, SHEET_PICTURE, SheetFoot, SheetTitle, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SHEET_GAP } from "@/ui/rhythm";
import { chatHref } from "../links/logic";
import { Face } from "../shared/Face";
import { useDirectory, useOrgId } from "../shared/hooks";
import { ProseDiff } from "../shared/ProseDiff";
import { Tile } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { TIMES_MOST, Times, type TimesRow } from "../shared/Times";
import { skillHistory } from "./logic";
import { useUndoSkill } from "./useUndoSkill";

/** Where a skill was used lately: the words that asked for it, who used it and where. A press opens that message. */
export function SkillUses({ uses }: { uses: readonly SkillUse[] }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const rowOf = (u: SkillUse, i: number): TimesRow => {
    const agent = dir.agentById.get(u.agentId)?.name ?? t("channel.unknownAgent");
    const who = agentGrammar(agent);
    const { channelId, messageId, threadId } = u;
    return {
      id: `${u.at}-${i}`,
      at: u.at,
      words: !(channelId && messageId)
        ? t("skills.one.usedPrivately")
        : u.excerpt
          ? t("skills.one.quoted", { words: u.excerpt })
          : t("skills.one.openConversation"),
      sub:
        u.channelKind === "channel" && u.channelName
          ? t("skills.one.inChannel", { agent, channel: u.channelName, ...who })
          : u.channelKind === "dm"
            ? t("skills.one.inDm", who)
            : u.channelKind === "task"
              ? t("skills.one.inTask", who)
              : t("skills.one.somewhere", who),
      onPress:
        channelId && messageId ? () => router.push(chatHref(channelId, threadId, messageId) as never) : undefined,
    };
  };
  return (
    <Times
      title={t("skills.one.lastTimes")}
      rows={uses.slice(0, TIMES_MOST).map(rowOf)}
      none={t("skills.one.noUses")}
    />
  );
}

/** Who did a line of a skill's history, and what, in words. */
function useEventSays() {
  const { t } = useTranslation();
  const dir = useDirectory();
  return (e: SkillEvent): string => {
    const by = e.by;
    if (e.kind === "link" || !by) return t("skills.one.event.link");
    const name =
      by.type === "agent"
        ? (dir.agentById.get(by.id)?.name ?? t("channel.unknownAgent"))
        : (dir.memberById.get(by.id)?.name ?? t("channel.unknownPerson"));
    return t(`skills.one.event.${e.kind}`, { name, ...(by.type === "agent" ? agentGrammar(name) : {}) });
  };
}

/** The words a change was asked for with, in quotes. */
const useAsked = () => {
  const { t } = useTranslation();
  return (e: SkillEvent) => (e.kind === "rewritten" && e.words ? t("skills.one.quoted", { words: e.words }) : null);
};

const changed = (e: SkillEvent) => e.before !== null && e.after !== null && e.before !== e.after;

/**
 * What happened to a skill, from how it came to its last change. One opens in a tray with what it changed, and the last
 * one is taken back there (`mayUndo`).
 */
export function SkillChanges({ s, mayUndo }: { s: SkillDetail; mayUndo: boolean }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const says = useEventSays();
  const asked = useAsked();
  const rowOf = (e: SkillEvent): TimesRow => ({
    id: e.id,
    at: e.at,
    words: says(e),
    sub: [asked(e), e.undone ? t("skills.history.undone") : null].filter(Boolean).join(" · ") || undefined,
    onPress:
      changed(e) || (e.undoable && mayUndo)
        ? () => sheet.open(<ChangeTray s={s} e={e} mayUndo={mayUndo} />)
        : undefined,
  });
  return (
    <Times
      title={t("skills.one.changes")}
      rows={skillHistory(s).slice(0, TIMES_MOST).map(rowOf)}
      none={t("skills.one.noChanges")}
    />
  );
}

/**
 * One change to a skill: who made it, what it was asked with and what it changed. The last one is taken back here, while
 * it still is the last.
 */
function ChangeTray({ s, e, mayUndo }: { s: SkillDetail; e: SkillEvent; mayUndo: boolean }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const says = useEventSays();
  const asked = useAsked();
  const undo = useUndoSkill();
  // Another change may have come over this one since it was opened: that is the one an undo would take back.
  const now = useSkill(useOrgId(), s.id).data;
  const [undoing, setUndoing] = useState(false);
  const undoable =
    mayUndo && e.undoable && (undoing || !now || skillHistory(now).some((x) => x.id === e.id && x.undoable));
  const words = asked(e);
  return (
    <>
      <SheetTitle
        title={says(e)}
        subtitle={[
          capitalize(whenAt(t, i18n.language, e.at), i18n.language),
          e.undone ? t("skills.history.undone") : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        leading={
          e.by ? <Face who={e.by} size={SHEET_PICTURE} live={false} /> : <Tile icon="link" size={SHEET_PICTURE} />
        }
      />
      <View style={styles.parts}>
        {words ? (
          <Text variant="small" tone="muted">
            {words}
          </Text>
        ) : null}
        {changed(e) ? <ProseDiff lines={diffLines((e.before ?? "").split("\n"), (e.after ?? "").split("\n"))} /> : null}
      </View>
      {undoable ? (
        <SheetFoot>
          <Button
            variant="secondary"
            wide
            label={t("skills.undo")}
            loading={undoing}
            onPress={() => {
              setUndoing(true);
              void undo(s).then((went) => (went ? sheet.close() : setUndoing(false)));
            }}
          />
        </SheetFoot>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ parts: { gap: SHEET_GAP } });
