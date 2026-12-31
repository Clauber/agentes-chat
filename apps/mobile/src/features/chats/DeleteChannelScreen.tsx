import { useArchivedChannels, useDeleteChannel } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { EmptyState, SkeletonList, useToast } from "@/ui";
import { SettingsPage } from "../settings/parts";
import { DeleteByName } from "../shared/DeleteByName";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { goBack, successHaptic } from "../shared/parts";

/** Deleting an archived channel for good, from Canais arquivados, for who manages channels. */
export function DeleteChannelScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const list = useArchivedChannels(orgId);
  const channel = list.data?.find((ch) => ch.id === id);
  const remove = useDeleteChannel(orgId);
  if (!channel)
    return (
      <SettingsPage title={t("channel.delete")}>
        {list.isPending ? (
          <SkeletonList rows={2} />
        ) : list.isError && !list.data ? (
          <LoadFailed error={list.error} onRetry={() => void list.refetch()} size="page" />
        ) : (
          // Restored or deleted meanwhile, here or on the web.
          <EmptyState size="page" icon="hash" title={t("common.gone")} />
        )}
      </SettingsPage>
    );
  return (
    <DeleteByName
      title={t("channel.deleteTitle", { channel: channel.name })}
      help={[t("channel.deleteGoes"), channel.visibility === "private" ? t("channel.deleteIssues") : ""]
        .filter(Boolean)
        .join(" ")}
      typeName={t("channel.deleteTypeName", { channel: channel.name })}
      name={channel.name}
      action={t("channel.delete")}
      remove={remove}
      onConfirm={(name) =>
        remove.mutate(
          { channelId: id, name },
          {
            onSuccess: () => {
              successHaptic();
              toast({ title: t("channel.deleteDone", { channel: channel.name }), icon: "check" });
              goBack("/archived-channels");
            },
          },
        )
      }
    />
  );
}
