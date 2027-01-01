import { useUpdateAgent } from "@agenteschat/client";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { excerpt } from "@agenteschat/client/lib/text";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  Disclosure,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Icon,
  Locked,
  PressScale,
  SheetFoot,
  SheetTitle,
  Text,
  textLineOf,
  useFontScale,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { MessageText } from "../../chat/MessageText";
import { useColors, useErrorToast, useOrgId } from "../../shared/hooks";
import { useKeptText } from "../../shared/kept-text";
import { successHaptic, useSurface } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { overLimit, TextArea } from "../../shared/TextArea";
import { useAgentRights } from "../rights";
import { Part } from "./Part";

/** How much of it the card says: about six lines on a phone, whole sentences while they fit. */
const SAID = 240;
const LIMIT = { max: FIELD_LIMITS.instructions };

/**
 * What an agent does, in the words that tell it so (its instructions): their start on the page, and all of them a touch
 * away, to change there for whoever may. The right hand's are the workspace's own business: only for who may change them.
 */
export function AgentDoes({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const surface = useSurface();
  const sheet = useSheet();
  const line = textLineOf("body", useFontScale()).height;
  const { agent, fields, rightHand } = useAgentRights(agentId);
  const edits = fields.has("instructions");
  const says = excerpt(agent?.instructions ?? "", SAID);
  if (!agent || !(edits || (says && !rightHand))) return null;
  const heading = t(rightHand ? "rightHand.instructions.everyone" : "mobile.agent.does");
  const words =
    says ||
    (rightHand ? t("rightHand.instructions.everyoneEmpty") : t("agent.noInstructions", agentGrammar(agent.name)));
  return (
    <Part>
      <GroupedHeader>{heading}</GroupedHeader>
      <PressScale
        to={0.985}
        haptic={false}
        onPress={() => sheet.open(<Instructions agentId={agentId} />)}
        accessibilityRole="button"
        accessibilityLabel={`${heading}, ${words}`}
        style={surface}
        contentStyle={styles.card}
      >
        <Text variant="body" tone={says ? "ink" : "muted"} style={styles.words}>
          {words}
        </Text>
        <View style={[styles.mark, { height: line }]}>
          {edits ? <Icon name="pen" size={20} color={c.muted} /> : <Disclosure />}
        </View>
      </PressScale>
    </Part>
  );
}

/** All of them in a tray, on the sheet itself: to write in, or to read as the chat reads them. */
function Instructions({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const failed = useErrorToast();
  const update = useUpdateAgent(orgId, agentId);
  const { agent, org, fields, rightHand } = useAgentRights(agentId);
  const saved = agent?.instructions ?? "";
  const { text, write, kept, forget } = useKeptText(`agent-does:${agentId}`, saved);
  // As it opened: a save shows on the agent at once, before the server's answer.
  const [again] = useState(kept);
  const name = agentGrammar(agent?.name ?? "");
  const title = rightHand ? t("rightHand.instructions.everyone") : t("agentPage.overview.does", name);
  const hint = rightHand
    ? t(modeKey(org, "rightHand.instructions.everyoneHint"))
    : org
      ? t(modeKey(org, "agent.instructionsHelp"), { ...name, org: org.name })
      : undefined;
  if (!fields.has("instructions"))
    return (
      <>
        <SheetTitle title={title} hint={hint} />
        <MessageText body={saved} />
      </>
    );
  const drop = () => {
    forget();
    sheet.close();
  };
  const save = () =>
    void update.mutateAsync({ instructions: text }).then(() => {
      successHaptic();
      drop();
    }, failed);
  return (
    <>
      <SheetTitle title={title} hint={hint} />
      <Locked when={update.isPending}>
        <TextArea
          plain
          value={text}
          onChangeText={write}
          limit={LIMIT}
          minHeight={96}
          scrollEnabled={false}
          autoFocus={!saved}
          placeholder={t("newAgent.instructionsPlaceholder")}
          accessibilityLabel={title}
        />
      </Locked>
      {again ? (
        <GroupedList>
          <GroupedRow icon="undo" label={t("mobile.agentEdit.discard")} disabled={update.isPending} onPress={drop} />
        </GroupedList>
      ) : null}
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={update.isPending}
          disabled={!update.isPending && (text === saved || overLimit(text, LIMIT))}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", gap: SPACE[3], padding: SPACE[4] },
  words: { flex: 1, minWidth: 0 },
  // On the first line's middle.
  mark: { justifyContent: "center" },
});
