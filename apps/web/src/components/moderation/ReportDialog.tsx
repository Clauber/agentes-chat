import {
  MESSAGE_REPORT_REASONS,
  type Message,
  type MessageReportReason,
  useAuthConfig,
  useBlockedPeople,
  useReportMessage,
} from "@agenteschat/client";
import { Button, Dialog, DialogBody, DialogFooter, Locked, OptionList, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { BlockDialog } from "./BlockDialog";

/**
 * Reports a message to whoever runs the server (ADR 0347): one reason, then where an answer would come, with a way to
 * block its author when it is a person. The phone's `ReportScreen`.
 */
export function ReportDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const config = useAuthConfig().data;
  const team = config?.cloud === true || config?.feedbackRelay === true;
  const blocked = useBlockedPeople(org.id);
  const report = useReportMessage(org.id);
  const [reason, setReason] = useState<MessageReportReason | null>(null);
  const [blocking, setBlocking] = useState(false);
  const { author } = message;
  const personId = author.type === "person" ? author.id : null;
  const name = useDirectory(org.id).authorName(author);
  if (blocking && personId) return <BlockDialog userId={personId} name={name} onClose={onClose} />;
  const sent = report.isSuccess;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={sent ? t("moderation.report.sent") : t("moderation.report.title", { name })}
      closeLabel={t("common.close")}
      size="sm"
    >
      {sent ? (
        <>
          <DialogBody>
            <p role="status">
              {t(team ? "moderation.report.teamReads" : "moderation.report.serverReads", { email: me.user.email })}
            </p>
            {personId && !blocked.has(personId) && (
              <SettingRows dialog>
                <SettingRow title={t("moderation.block.action", { name })} onOpen={() => setBlocking(true)} />
              </SettingRows>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="primary" onClick={onClose}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <Locked when={report.isPending}>
            <DialogBody>
              <OptionList<MessageReportReason | "">
                aria-label={t("moderation.report.reasons")}
                value={reason ?? ""}
                onValueChange={(r) => r && setReason(r)}
                options={MESSAGE_REPORT_REASONS.map((r) => ({
                  value: r,
                  title: t(`moderation.report.reason.${r}`),
                }))}
              />
              <p className="small muted">
                {t(team ? "moderation.report.goesTeam" : "moderation.report.goesServer", { name })}
              </p>
            </DialogBody>
          </Locked>
          <DialogFooter>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              disabled={!reason || report.isPending}
              loading={report.isPending}
              onClick={() => reason && report.mutate({ messageId: message.id, reason })}
            >
              {t("moderation.report.send")}
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
