import { deletedAs, type Message, useDeleteMessage, useEditMessage, useRestoreMessage } from "@agenteschat/client";
import { type FoundKey, looksLikeApiKey } from "@agenteschat/client/lib/api-key-text";
import { artifactRefs } from "@agenteschat/client/lib/artifacts";
import { forwardedOf } from "@agenteschat/client/lib/forward";
import { forgetQuotes, recallQuotes } from "@agenteschat/client/lib/quotes";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { drafts } from "@/lib/drafts";
import { type ComposerProps, useToast } from "@/ui";
import { useConnection, useErrorToast } from "../../shared/hooks";
import { useLatest } from "./hooks";
import type { ChatData } from "./useChatData";

/** The draft of a message being edited, apart from the conversation's own. */
const editKeyOf = (id: string) => `edit:${id}`;

/** What the dock's second field shows while a message of mine is edited in it. */
export interface MessageEdit {
  message: Message;
  draftKey: string;
  /** The files or the message passed on beside its words go on without them. */
  sendEmpty: boolean;
  saving: boolean;
  /** Words put back in place of the field's: a key taken out of them. */
  insert: ComposerProps["insert"];
}

/**
 * Editing and deleting a message (ADR 0336). The words are edited in a field of their own, which stands where the
 * conversation's does: that one stays mounted under it, with what was being written and its files. Something else
 * asked of the conversation's field (`asked` changes) ends the edit in the same frame, what was typed over the message
 * kept for the next time it is edited. Cancel throws that away.
 */
export function useMessageChanges({
  orgId,
  channelId,
  asked,
  answering,
  askAboutKey,
  onGone,
  data: { changeOlder, leaveOlder },
}: {
  orgId: string;
  channelId: string;
  asked: string;
  /** The next message answers one: heard when that one is deleted (`onGone`). */
  answering: boolean;
  askAboutKey: (text: string, found: FoundKey, then: { back: (words: string) => void; send: () => void }) => void;
  /** A message was deleted, here or by its `message.deleted`. */
  onGone: (id: string) => void;
  data: Pick<ChatData, "changeOlder" | "leaveOlder">;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useErrorToast();
  const edit = useEditMessage(orgId);
  const remove = useDeleteMessage(orgId).mutateAsync;
  const restore = useRestoreMessage(orgId).mutateAsync;
  const [message, setMessage] = useState<Message | null>(null);
  const [insert, setInsert] = useState<ComposerProps["insert"]>(null);
  /** The words each draft here started from: a message changed since starts over. */
  const started = useRef(new Map<string, string>());
  const [askedWas, setAskedWas] = useState(asked);
  if (askedWas !== asked) {
    setAskedWas(asked);
    setMessage(null);
  }

  const forget = useCallback((id: string) => {
    started.current.delete(id);
    drafts.set(editKeyOf(id), "");
    forgetQuotes(editKeyOf(id));
  }, []);
  // Left with an edit open: nothing says later that it was never saved, so it isn't kept.
  useEffect(() => {
    const open = started.current;
    return () => {
      for (const id of [...open.keys()]) forget(id);
    };
  }, [forget]);

  const onEdit = useCallback((m: Message) => {
    const key = editKeyOf(m.id);
    if (started.current.get(m.id) !== m.body || !drafts.get(key)) {
      started.current.set(m.id, m.body);
      drafts.set(key, m.body);
      forgetQuotes(key);
      recallQuotes(key, m);
    }
    setInsert(null);
    setMessage(m);
  }, []);
  const endEdit = useCallback(() => setMessage(null), []);
  const cancel = useLatest(() => {
    if (message) forget(message.id);
    setMessage(null);
  });
  const save = useLatest((raw: string, keyChecked = false) => {
    if (!message || edit.isPending) return;
    const { id } = message;
    const text = raw.trim();
    if (text === message.body.trim()) return cancel();
    const found = keyChecked ? null : looksLikeApiKey(text);
    if (found) {
      askAboutKey(text, found, {
        back: (words) => setInsert({ at: Date.now(), apply: () => ({ text: words, caret: words.length }) }),
        send: () => save(text, true),
      });
      return;
    }
    // A promise, not the mutation's callbacks: those are never called once the conversation is left.
    edit.mutateAsync({ messageId: id, body: text }).then((now) => {
      changeOlder(now, false);
      forget(id);
      setMessage((m) => (m?.id === id ? null : m));
    }, failed);
  });

  const gone = useLatest((id: string) => {
    if (message?.id === id) cancel();
    onGone(id);
  });
  const connection = useConnection();
  const waits = answering || message !== null;
  useEffect(() => {
    if (!connection || !waits) return;
    return connection.subscribe(channelId, (event) => {
      if (event.type === "message.deleted") gone(event.messageId);
    });
  }, [connection, waits, channelId, gone]);
  const onDelete = useLatest((m: Message) => {
    gone(m.id);
    const back = leaveOlder(deletedAs(qc, orgId, m));
    // Undo only once it is deleted: asked before, the delete would land after it.
    remove(m).then(
      () =>
        toast({
          title: t("channel.deleted"),
          icon: "trash",
          action: {
            label: t("channelCategories.undo"),
            onPress: () => void restore(m.id).then((now) => changeOlder(now), failed),
          },
        }),
      (error: unknown) => {
        back();
        failed(error);
      },
    );
  });

  const editing = useMemo<MessageEdit | null>(
    () =>
      message && {
        message,
        draftKey: editKeyOf(message.id),
        sendEmpty: artifactRefs(message.meta).length > 0 || forwardedOf(message.meta) !== null,
        saving: edit.isPending,
        insert,
      },
    [message, edit.isPending, insert],
  );
  return { editing, onEdit, onDelete, endEdit, cancelEdit: cancel, saveEdit: save };
}
