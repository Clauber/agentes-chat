import { type Memory, useMemoryAction, useOwnInstructions } from "@agenteschat/client";
import { formatInt } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { ownInstructionRoom } from "@agenteschat/client/lib/memories";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  Button,
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Locked,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  SwipeRow,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { AgentMissing } from "../agents/AgentMissing";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { useKeptText } from "../shared/kept-text";
import { successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";

/** The row that opens what the person told their own right hand to always do, as on the web (ADR 0137). */
export function OwnInstructionsRow({ agentId }: { agentId: string }) {
  const { t, i18n } = useTranslation();
  const count = useOwnInstructions(useOrgId(), agentId).list?.length;
  return (
    <GroupedRow
      icon="note"
      label={t("rightHand.instructions.mine")}
      sub={t("rightHand.instructions.mineNote")}
      {...(count ? { value: formatInt(i18n.language, count) } : {})}
      chevron
      onPress={() => router.push("/settings/right-hand-instructions" as never)}
    />
  );
}

/** "Your instructions": a tap changes one in a sheet, a swipe removes it, and the last row writes another. */
export function OwnInstructionsScreen() {
  return (
    <SheetHostProvider>
      <OwnInstructions />
    </SheetHostProvider>
  );
}

function OwnInstructions() {
  const { t } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const failed = useErrorToast();
  const sheet = useSheet();
  const orgId = useOrgId();
  const agent = rightHandOf(useDirectory().agents);
  const agentId = agent?.id ?? "";
  const { memory, list } = useOwnInstructions(orgId, agentId);
  const act = useMemoryAction(orgId, agentId);
  const title = t("rightHand.instructions.mine");
  if (!agent)
    return (
      <SettingsPage title={title}>
        <AgentMissing />
      </SettingsPage>
    );
  const g = agentGrammar(agent.name);
  if (!list)
    return (
      <SettingsPage title={title}>
        {memory.isError ? (
          <LoadFailed error={memory.error} onRetry={() => void memory.refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )}
      </SettingsPage>
    );
  const write = (editing?: Memory) =>
    sheet.open(<Write agentId={agentId} name={agent.name} list={list} {...(editing ? { editing } : {})} />);
  const ask = (m: Memory) =>
    confirmAction({
      title: t("mobile.intentAgents.knows.ruleTitle"),
      text: m.text,
      action: t("agentPage.memory.removeRule"),
      onConfirm: () =>
        void act
          .mutateAsync({ type: "archive", id: m.id, archived: true })
          .then(() => toast({ title: t("rightHand.instructions.removed"), agentId }), failed),
    });
  return (
    <SettingsPage title={title} subtitle={t("rightHand.instructions.mineNote")}>
      <Gap />
      <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("rightHand.instructions.hint", g) }}>
        {t("rightHand.settings.groupMine")}
      </GroupedHeader>
      <GroupedList>
        {list.map((m) => (
          <SwipeRow
            key={m.id}
            right={{
              label: t("agentPage.memory.removeRule"),
              icon: "trash",
              danger: true,
              onAction: () => ask(m),
            }}
          >
            {/* The swipe's key stands under the row, so the row is opaque, in the list's own color. */}
            <View style={{ backgroundColor: c.raised }}>
              <GroupedRow
                label={m.text}
                labelLines={6}
                chevron
                onPress={() => write(m)}
                swiped={{ label: t("agentPage.memory.removeRule"), onPress: () => ask(m) }}
              />
            </View>
          </SwipeRow>
        ))}
        <GroupedRow icon="plus" label={t("rightHand.instructions.new")} onPress={() => write()} />
      </GroupedList>
      <GroupedFooter>
        {t("common.joinSentences", {
          a: list.length === 0 ? t("rightHand.instructions.empty", g) : "",
          b: t("rightHand.instructions.help", g),
        }).trim()}
      </GroupedFooter>
      {list.length === 0 ? <GroupedFooter>{t("rightHand.instructions.example")}</GroupedFooter> : null}
    </SettingsPage>
  );
}

/** One of them in a sheet: a new one, or `editing` changed. */
function Write({ agentId, name, list, editing }: { agentId: string; name: string; list: Memory[]; editing?: Memory }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useErrorToast();
  const { add } = useOwnInstructions(orgId, agentId);
  const act = useMemoryAction(orgId, agentId);
  const saved = editing?.text ?? "";
  const { text, write, forget } = useKeptText(`own-instruction:${editing?.id ?? "new"}`, saved);
  const limit = { max: ownInstructionRoom(list, editing?.id) };
  const pending = add.isPending || act.isPending;
  const title = t(editing ? "rightHand.instructions.edit" : "rightHand.instructions.new");
  const said = text.trim();
  const save = () =>
    void (
      editing ? act.mutateAsync({ type: "edit", id: editing.id, text: said, title: "" }) : add.mutateAsync(said)
    ).then(() => {
      successHaptic();
      forget();
      sheet.close();
      toast({
        title: editing ? t("rightHand.instructions.saved") : t("rightHand.instructions.added", agentGrammar(name)),
        agentId,
      });
    }, failed);
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={pending}>
        <TextArea value={text} onChangeText={write} accessibilityLabel={title} autoFocus limit={limit} />
      </Locked>
      <Text variant="footnote" tone="muted">
        {t("rightHand.instructions.example")}
      </Text>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t(editing ? "agentPage.memory.save" : "rightHand.instructions.add")}
          loading={pending}
          disabled={!said || said === saved || overLimit(text, limit)}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}
