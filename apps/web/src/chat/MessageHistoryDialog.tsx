import { type Message, useMessageVersions } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { dayAndTime } from "@agenteschat/client/lib/format";
import { namedMentions } from "@agenteschat/client/lib/markdown";
import { foldedChange, versionLines } from "@agenteschat/client/lib/message-history";
import { Dialog, DialogBody, Diff } from "@agenteschat/ui";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ActorAvatar } from "@/components/AgentAvatar";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { ClippedBody } from "./ClippedBody";
import "./message-history.css";

/** One version: its words with what changed from the one before (`before` null: the first, nothing to compare). */
function Version({ id, text, before }: { id: string; text: string; before: string | null }) {
  const { t } = useTranslation();
  const lines = useMemo(() => versionLines(before, text), [before, text]);
  const short = useMemo(() => foldedChange(lines), [lines]);
  return (
    <ClippedBody id={id} lead={short ? "" : undefined}>
      {(clip, lead) => (
        <Diff
          words
          className={clip}
          lines={lead === undefined || !short ? lines : short}
          addedLabel={t("proposals.added")}
          removedLabel={t("proposals.removed")}
        />
      )}
    </ClippedBody>
  );
}

/** What a message said before each edit: its words now first, each version marked with what it changed. */
export function MessageHistoryDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const versions = useMessageVersions(org.id, message.id);
  const name = dir.authorName(message.author, message.meta);
  const list = useMemo(
    () => (versions.data ?? []).map((v) => ({ ...v, body: namedMentions(v.body, dir.mentionName) })),
    [versions.data, dir.mentionName],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("channel.editHistory")}
      closeLabel={t("common.close")}
      size="md"
    >
      <DialogBody>
        <div className="msg-history">
          {message.author.id && message.author.type !== "app" && (
            <p className="msg-history__who">
              <ActorAvatar actor={{ type: message.author.type, id: message.author.id }} name={name} size="sm" />
              <span>{name}</span>
            </p>
          )}
          {versions.data && !isGone(versions.error) ? (
            <ol className="msg-history__list">
              {list.map((v, i) => (
                <li key={v.at}>
                  <p className="msg-history__at">
                    <time dateTime={v.at}>{dayAndTime(t, i18n.language, v.at)}</time>
                    {i === list.length - 1 && <span>{t("channel.original")}</span>}
                  </p>
                  <Version id={`${message.id}:${v.at}`} text={v.body} before={list[i + 1]?.body ?? null} />
                </li>
              ))}
            </ol>
          ) : versions.isError ? (
            <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
          ) : (
            <LoadingList count={2} avatar={false} />
          )}
        </div>
      </DialogBody>
    </Dialog>
  );
}
