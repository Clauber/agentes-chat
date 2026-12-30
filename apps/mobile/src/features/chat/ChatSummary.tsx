import { type ApiError, useApi } from "@agenteschat/client";
import { writesDm } from "@agenteschat/client/lib/audience";
import { errorCode, errorText, isGone } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { messagePath } from "@agenteschat/client/lib/message-links";
import { serverHost } from "@agenteschat/client/lib/server";
import { useMutation } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, GROUPED_ROW, SheetTitle, textLineOf, useFontScale } from "@/ui";
import { useOpenDm } from "../new/useOpenDm";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { TextBones } from "../shared/TextBones";
import { requestComposerText } from "./composer-request";
import { MessageText } from "./MessageText";

/**
 * "Sum up the chat": the conversation (or this thread of it) summed up for whoever asked, in a sheet only they see.
 * Nothing is posted. Where the workspace has no key a summary can use, or the server is from before summaries like this
 * one, it offers the same question in the agent's own chat, written and not sent.
 */
export function ChatSummary({
  channelId,
  threadId,
  channelName,
  dmAgentId,
  agentHere,
}: {
  channelId: string;
  threadId: string | null;
  /** The channel's name; none in a DM. */
  channelName: string | undefined;
  /** The agent whose chat this is. */
  dmAgentId: string | null;
  /** An agent here that answers me, for a server that doesn't name one. */
  agentHere: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const openDm = useOpenDm();
  const { height } = textLineOf("body", useFontScale());
  // Asked once as it opens and again only by hand: each one is a model's work, and nothing here goes stale by itself.
  const { mutate, data, error, isError } = useMutation({
    mutationFn: () => api.chat.summary(orgId, channelId, threadId ?? undefined),
  });
  useEffect(() => mutate(), [mutate]);
  if (data) {
    const agent = data.agentId ? dir.agentById.get(data.agentId) : undefined;
    return (
      <>
        <SheetTitle
          title={agent ? t("mobile.chat.summedUp", agentGrammar(agent.name)) : t("mobile.plus.summary")}
          subtitle={t("missions.ephemeral.onlyYou")}
          {...(agent ? { leading: <AgentFace agentId={agent.id} size={GROUPED_ROW.lead} live={false} /> } : {})}
        />
        <MessageText body={data.text} />
      </>
    );
  }
  const noModel = errorCode(error) === "summary.no_model";
  const named = noModel ? (error as ApiError).params?.agentId : agentHere;
  const agent = noModel || isGone(error) ? dir.agentById.get(String(named)) : undefined;
  const asks = agent && writesDm(org, agent) ? agent : undefined;
  // Once the sheet is gone: it is this screen's, and the other conversation opens over it or in its place.
  const ask = (agentId: string) =>
    sheet.close(() => {
      const question = t("mobile.chat.summaryMessage");
      if (agentId === dmAgentId) {
        requestComposerText(channelId, question, true);
        return;
      }
      // Which conversation, for an agent asked somewhere else.
      const where = threadId
        ? `${serverUrl()}${messagePath(orgId, { id: threadId, channelId, threadId: null })}`
        : `#${channelName}`;
      void openDm({ agentId }, { compose: true, text: `${question} ${where}`, join: true, push: true });
    });
  return (
    <>
      <SheetTitle title={t("mobile.plus.summary")} />
      {!isError ? (
        <TextBones line={height} />
      ) : noModel || isGone(error) || errorCode(error) === "summary.nothing" ? (
        <EmptyState
          size="inline"
          title={
            !isGone(error)
              ? errorText(t, error, i18n.language)
              : asks
                ? t("mobile.chat.summaryMessage")
                : t("mobile.auth.server.serverTooOld", { host: serverHost(serverUrl()) })
          }
          {...(asks
            ? {
                action: (
                  <Button
                    variant="primary"
                    size="sm"
                    wrap
                    label={t("common.askAgent", agentGrammar(asks.name))}
                    onPress={() => ask(asks.id)}
                  />
                ),
              }
            : {})}
        />
      ) : (
        <LoadFailed error={error} onRetry={() => mutate()} />
      )}
    </>
  );
}
