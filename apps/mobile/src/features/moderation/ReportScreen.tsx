import {
  MESSAGE_REPORT_REASONS,
  type Message,
  type MessageReportReason,
  useAuthConfig,
  useBlockedPeople,
  useMe,
  useReportMessage,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  Button,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  Text,
  useSheetWay,
  useToast,
} from "@/ui";
import { useDirectory, useOrgId } from "../shared/hooks";
import { BlockForm } from "./BlockScreen";
import { reportingNow } from "./draft";

/**
 * Reports a message to whoever runs the server (ADR 0347), the web's `ReportDialog` on the phone: one reason, then
 * where an answer would come, with a way to block its author when it is a person.
 */
export function ReportScreen() {
  const [message] = useState(reportingNow);
  return <SheetScreen fit>{message ? <Report message={message} /> : null}</SheetScreen>;
}

function Report({ message }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const { close, push } = useSheetWay();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const config = useAuthConfig().data;
  const team = config?.cloud === true || config?.feedbackRelay === true;
  const email = useMe().data?.user.email ?? "";
  const blocked = useBlockedPeople(orgId);
  const send = useReportMessage(orgId);
  const [reason, setReason] = useState<MessageReportReason | null>(null);
  const { author } = message;
  const name = dir.nameOf(author);
  const person = author.type === "person" ? author.id : null;

  if (send.isSuccess)
    return (
      <>
        <SheetTitle title={t("moderation.report.sent")} />
        <Text variant="body" tone="ink2" accessibilityLiveRegion="polite">
          {t(team ? "moderation.report.teamReads" : "moderation.report.serverReads", { email })}
        </Text>
        {person && !blocked.has(person) ? (
          <GroupedList>
            <GroupedRow
              icon="hand"
              label={t("moderation.block.action", { name })}
              chevron
              onPress={() => push?.(<BlockForm userId={person} />)}
            />
          </GroupedList>
        ) : null}
        <SheetFoot>
          <Button variant="primary" wide label={t("mobile.common.close")} onPress={() => close?.()} />
        </SheetFoot>
      </>
    );

  return (
    <>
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
      <SheetFoot>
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
      </SheetFoot>
    </>
  );
}
