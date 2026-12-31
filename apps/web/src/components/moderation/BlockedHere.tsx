import { type Message, useSetPersonBlock } from "@agenteschat/client";
import { formatTime } from "@agenteschat/client/lib/format";
import { Button, EventPill, EventPillAction, Icon } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { NO_QUOTE } from "@/components/QuoteSelection";
import "@/components/agent-actions.css";

/** In place of the composer, in the direct conversation with somebody I blocked: that, and the way back (ADR 0347). */
export function BlockedNote({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const block = useSetPersonBlock(org.id);
  return (
    <div className="agent-owner-note" role="note">
      <span>{t("moderation.block.blocked", { name })}</span>
      <Button
        size="sm"
        disabled={block.isPending}
        loading={block.isPending}
        onClick={() => block.mutate({ userId, on: false })}
      >
        {t("moderation.block.undo")}
      </Button>
    </div>
  );
}

/** A message of somebody I blocked, among the others: one line, and the message itself for who asks for it. */
export function FoldedMessage({ message, onShow }: { message: Message; onShow: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <EventPill
      className="cn-pill"
      mark={<Icon name="eyeOff" size={14} />}
      time={formatTime(i18n.language, message.createdAt)}
      actions={<EventPillAction onClick={onShow}>{t("moderation.block.show")}</EventPillAction>}
      data-message-id={message.id}
      {...{ [NO_QUOTE]: "" }}
    >
      {t("moderation.block.foldedLine")}
    </EventPill>
  );
}
