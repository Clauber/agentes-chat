import { type Memory, useMemoryAction } from "@agenteschat/client";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import {
  Button,
  confirmAction,
  GroupedList,
  GroupedRow,
  Locked,
  SHEET_GAP,
  SheetFoot,
  SheetTitle,
  useToast,
} from "@/ui";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { useKeptText } from "../shared/kept-text";
import { overLimit, TextArea } from "../shared/TextArea";

const MEMORY_LIMIT = { max: FIELD_LIMITS.memory };

/** "Corrigir uma memória": edit the text (the old one stays in the history) or forget it (archived). */
export function MemoryFix({
  memory: m,
  agentId,
  agentName,
  g,
  source,
  onSee,
  onDone,
  title: named,
}: {
  memory: Memory;
  agentId: string;
  agentName: string;
  g: string;
  source: string;
  onSee: (() => void) | undefined;
  onDone: () => void;
  /** In place of "Corrigir a memória de…" (the team's memory, ADR 0167). */
  title?: string;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const action = useMemoryAction(orgId, agentId);
  const { text, write, kept, forget: drop } = useKeptText(`memory:${m.id}`, m.text);
  const title = useKeptText(`memory-title:${m.id}`, m.summary ?? "");
  const dropAll = () => {
    drop();
    title.forget();
  };
  const heading = named ?? t(`mobile.intentAgents.fix.title${g}`, { name: agentName });
  const changed =
    text.trim() !== "" &&
    (text.trim() !== m.text.trim() || title.text.trim() !== (m.summary ?? "")) &&
    !overLimit(text, MEMORY_LIMIT);
  const failed = useErrorToast();
  const save = () =>
    action.mutate(
      { type: "edit", id: m.id, text: text.trim(), title: title.text.trim() },
      {
        onSuccess: () => {
          toast({ title: t("mobile.intentAgents.fix.saved"), agentId });
          dropAll();
          onDone();
        },
        onError: failed,
      },
    );
  // Asked first, as the profile's swipe asks: the agent stops using it at once.
  const forget = () =>
    confirmAction({
      title: t("mobile.intentAgents.knows.forgetTitle"),
      text: t("mobile.intentAgents.knows.forgetBody", agentGrammar(agentName)),
      action: t("mobile.intentAgents.knows.forget"),
      onConfirm: () =>
        action.mutate(
          { type: "archive", id: m.id, archived: true },
          {
            onSuccess: () => {
              toast({ title: t("mobile.intentAgents.fix.forgotten"), agentId });
              onDone();
            },
            onError: failed,
          },
        ),
    });
  return (
    <>
      <SheetTitle title={heading} />
      <Locked when={action.isPending} style={styles.fixFields}>
        <TextArea
          value={title.text}
          onChangeText={title.write}
          placeholder={t("wiki.form.title")}
          accessibilityLabel={t("wiki.form.title")}
          minHeight={44}
          maxLength={300}
          submitBehavior="blurAndSubmit"
        />
        <TextArea value={text} onChangeText={write} accessibilityLabel={heading} autoFocus limit={MEMORY_LIMIT} />
      </Locked>
      <GroupedList>
        <GroupedRow
          icon="chat"
          label={source}
          {...(onSee
            ? { action: { label: t("mobile.intentAgents.fix.see"), onPress: onSee, disabled: action.isPending } }
            : {})}
        />
        {kept || title.kept ? (
          <GroupedRow
            icon="undo"
            label={t("mobile.agentEdit.discard")}
            disabled={action.isPending}
            onPress={() => {
              dropAll();
              onDone();
            }}
          />
        ) : null}
        <GroupedRow
          icon="trash"
          label={t("mobile.intentAgents.fix.forget")}
          danger
          disabled={action.isPending}
          onPress={forget}
        />
      </GroupedList>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("mobile.intentAgents.fix.save")}
          loading={action.isPending}
          disabled={!changed}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({ fixFields: { gap: SHEET_GAP } });
