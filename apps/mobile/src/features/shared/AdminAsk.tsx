import { type AdminAsk, ApiError, type AppNotification, useAddChannelMember, useAskAdmins } from "@agenteschat/client";
import { serverHost } from "@agenteschat/client/lib/server";
import { useTranslation } from "react-i18next";
import { serverUrl } from "@/lib/server";
import { Button, GroupedList, GroupedRow, useToast } from "@/ui";
import { useErrorToast, useOrgId } from "./hooks";

/** "Pedir a um admin" (the web's button), for a row or a line's action: sent to whoever may do it, once, and said so. */
export function useAskAdmin(ask: AdminAsk): { label: string; disabled: boolean; onPress: () => void } {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useErrorToast();
  const send = useAskAdmins(useOrgId());
  return {
    label: t("adminAsk.ask"),
    disabled: send.isPending || send.isSuccess,
    onPress: () =>
      // Said also once the row or the line is gone, where `mutate`'s own callbacks aren't called.
      void send.mutateAsync(ask).then(
        () => toast({ title: t("adminAsk.sent"), icon: "check" }),
        (error) =>
          // A server from before a service could be asked for by itself wants the message of an agent's card.
          error instanceof ApiError && error.params?.field === "messageId"
            ? toast({ title: t("mobile.auth.server.serverTooOld", { host: serverHost(serverUrl()) }), icon: "x" })
            : failed(error),
      ),
  };
}

export function AskAdminRow({ ask }: { ask: AdminAsk }) {
  return (
    <GroupedList>
      <GroupedRow icon="send" {...useAskAdmin(ask)} />
    </GroupedList>
  );
}

/** Under an inbox row asking to add an agent to a channel: Adicionar ao canal, right here (the row then resolves). */
export function AdminAskAdd({ n }: { n: AppNotification }) {
  const { t } = useTranslation();
  const failed = useErrorToast();
  const add = useAddChannelMember(useOrgId());
  const { channelId, agentId } = n.source;
  if (n.latest.reason !== "channel_agent" || !channelId || !agentId || n.doneAt) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      label={t("mentions.add")}
      disabled={add.isPending}
      onPress={() => void add.mutateAsync({ channelId, member: { agentId } }).catch(failed)}
    />
  );
}
