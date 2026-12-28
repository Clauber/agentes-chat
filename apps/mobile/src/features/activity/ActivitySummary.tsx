import { type AppNotification, type Approval, useChannels } from "@agenteschat/client";
import { approvalDoing } from "@agenteschat/client/lib/approval-words";
import { briefQuestion, type InboxBrief, messageSubject } from "@agenteschat/client/lib/inbox-brief";
import { excerpt } from "@agenteschat/client/lib/text";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Button, GroupedHeader, GroupedList, GroupedRow, Sheet, SheetFoot, SheetTitle, Text } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { approvalDoingLine, joinRequestLine } from "./logic";
import { useNoticeTitle } from "./noticeTitle";

function SummaryItem({
  item,
  approval,
  onPress,
}: {
  item: AppNotification;
  approval: Approval | undefined;
  onPress: () => void;
}) {
  const { t, i18n } = useTranslation();
  const notice = useNoticeTitle(item);
  const question = briefQuestion(item, i18n.language);
  const join = item.kind === "join_request";
  const subject = join
    ? joinRequestLine(t, item).text
    : approval
      ? approvalDoingLine(t, notice.names, approvalDoing(t, approval, i18n.language), i18n.language).whole
      : item.kind === "approval"
        ? t("notifications.source.approval")
        : question?.title || messageSubject(t, item) || notice.title;
  const context = question
    ? [notice.names, question.detail].filter(Boolean).join(" · ")
    : item.kind === "approval" && item.latest.text
      ? excerpt(item.latest.text, 160)
      : join
        ? item.source.label
        : undefined;
  return <GroupedRow label={subject} labelLines={0} sub={context} subLines={0} chevron onPress={onPress} />;
}

/** A read-only overview, in a tray. It is gone before a question's screen or a request's own tray opens. */
export function ActivitySummary({
  open,
  onClose: close,
  brief,
  approvals,
  onSelect,
  onWaiting,
}: {
  open: boolean;
  onClose: () => void;
  brief: InboxBrief;
  approvals: ReadonlyMap<string, Approval>;
  onSelect: (item: AppNotification) => void;
  onWaiting: () => void;
}) {
  const { t } = useTranslation();
  const afterClose = useRef<(() => void) | null>(null);
  const channels = useChannels(useOrgId());
  const visit = (next: () => void) => {
    afterClose.current = next;
    close();
  };
  const onGone = () => {
    const run = afterClose.current;
    afterClose.current = null;
    run?.();
  };
  const row = (item: AppNotification) => (
    <SummaryItem
      key={item.id}
      item={item}
      approval={item.source.approvalId ? approvals.get(item.source.approvalId) : undefined}
      onPress={() => visit(() => onSelect(item))}
    />
  );
  const first = brief.first;
  const title = t("notifications.brief.title");
  return (
    <Sheet open={open} onClose={close} onGone={onGone}>
      <SheetTitle title={title} />
      {first ? (
        <SheetFoot>
          <Button
            variant="primary"
            wide
            label={t("notifications.brief.review")}
            onPress={() => visit(() => onSelect(first))}
          />
          {brief.hasMoreWaiting ? (
            <Button variant="secondary" wide label={t("notifications.more")} onPress={() => visit(onWaiting)} />
          ) : null}
        </SheetFoot>
      ) : (
        <Text variant="body" tone="ink2">
          {t("notifications.noneWaiting")}
        </Text>
      )}
      {Array.from(brief.groups, ([key, items]) => {
        const channel = channels.data?.find((c) => c.id === key);
        return (
          <View key={key}>
            <GroupedHeader>
              {key === "join"
                ? t("notifications.brief.workspace")
                : channel
                  ? t("notifications.source.channel", { name: channel.name })
                  : t("notifications.wait.title")}
            </GroupedHeader>
            <GroupedList>{items.map(row)}</GroupedList>
          </View>
        );
      })}
      {brief.updates.length ? (
        <View>
          <GroupedHeader>{t("notifications.brief.follow")}</GroupedHeader>
          <GroupedList>{brief.updates.map(row)}</GroupedList>
        </View>
      ) : null}
    </Sheet>
  );
}
