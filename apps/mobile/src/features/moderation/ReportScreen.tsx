import {
  MESSAGE_REPORT_REASONS,
  type MessageReportReason,
  useAuthConfig,
  useBlockedPeople,
  useMe,
  useReportMessage,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedFooter, GroupedList, GroupedRow, SheetScreen, Text, useToast } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useDirectory, useOrgId } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { goBack } from "../shared/parts";
import { BlockForm } from "./BlockScreen";
import { reportingNow } from "./draft";

/**
 * Reports a message to whoever runs the server (ADR 0347), the web's `ReportDialog` on the phone: one reason, then
 * where an answer would come, with a way to block its author when it is a person.
 */
export function ReportScreen() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const config = useAuthConfig().data;
  const team = config?.cloud === true || config?.feedbackRelay === true;
  const email = useMe().data?.user.email ?? "";
  const blocked = useBlockedPeople(orgId);
  const send = useReportMessage(orgId);
  const [message] = useState(reportingNow);
  const [reason, setReason] = useState<MessageReportReason | null>(null);
  const [blocking, setBlocking] = useState(false);
  if (!message) return <SheetScreen fit />;
  const { author } = message;
  const name = dir.nameOf(author);

  if (blocking && author.id) return <BlockForm userId={author.id} />;

  if (send.isSuccess)
    return (
      <SheetScreen fit>
        <View accessibilityLiveRegion="polite" style={styles.sent}>
          <SheetTitle title={t("moderation.report.sent")} />
          <Text variant="body" tone="ink2">
            {t(team ? "moderation.report.teamReads" : "moderation.report.serverReads", { email })}
          </Text>
        </View>
        {author.type === "person" && author.id && !blocked.has(author.id) ? (
          <GroupedList>
            <GroupedRow
              icon="hand"
              label={t("moderation.block.action", { name })}
              chevron
              onPress={() => setBlocking(true)}
            />
          </GroupedList>
        ) : null}
        <Button variant="primary" wide label={t("mobile.common.close")} onPress={() => goBack()} />
      </SheetScreen>
    );

  return (
    <SheetScreen fit>
      <SheetTitle title={t("moderation.report.title", { name })} />
      <View accessibilityRole="radiogroup" accessibilityLabel={t("moderation.report.reasons")}>
        <GroupedList>
          {MESSAGE_REPORT_REASONS.map((r) => (
            <GroupedRow
              key={r}
              label={t(`moderation.report.reason.${r}`)}
              checked={reason === r}
              disabled={send.isPending}
              onPress={() => setReason(r)}
            />
          ))}
        </GroupedList>
        <GroupedFooter>
          {t(team ? "moderation.report.goesTeam" : "moderation.report.goesServer", { name })}
        </GroupedFooter>
      </View>
      <View style={styles.acts}>
        <Button
          variant="primary"
          wide
          label={t("moderation.report.send")}
          disabled={!reason}
          loading={send.isPending}
          onPress={() =>
            reason &&
            send.mutate(
              { messageId: message.id, reason },
              { onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }) },
            )
          }
        />
        <Button variant="secondary" wide label={t("common.cancel")} onPress={() => goBack()} />
      </View>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  sent: { gap: SPACE[2] },
  acts: { gap: SPACE[2] },
});
