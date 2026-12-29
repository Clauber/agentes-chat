import { type ArchivedChannel, useArchivedChannels, useUnarchiveChannel } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatShortDate } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { EmptyState, GroupedList, GroupedRow, SCREEN_X, SkeletonList, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { chatHref } from "../links/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { successHaptic } from "../shared/parts";

/**
 * "Canais arquivados", as the web's: the archived channels this person may bring back (their creator or who manages
 * channels), each with Restaurar, which brings it back as it was and opens it; who manages channels also deletes one
 * for good, on a screen that asks for its name.
 */
export function ArchivedChannelsScreen() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const list = useArchivedChannels(orgId);
  const pull = usePullRefresh(list.refetch);
  const restore = useUnarchiveChannel(orgId);
  const channels = list.data ?? [];
  const mayDelete = can(useOrg().org, "manage_channels");
  const back = (ch: ArchivedChannel) =>
    restore.mutate(ch.id, {
      onSuccess: () => {
        successHaptic();
        toast({ title: t("channel.restored", { channel: ch.name }), icon: "check" });
        router.replace(chatHref(ch.id));
      },
      onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
    });
  return (
    <PaperScreen title={t("channel.archivedTitle")} pull={pull}>
      {/* Loading: the rows' own shape; failed: what happened and the way to ask again; empty: says so. */}
      {list.isLoading ? <SkeletonList rows={3} /> : null}
      {list.isError && !list.data ? (
        <LoadFailed error={list.error} onRetry={() => void list.refetch()} size="page" />
      ) : null}
      {list.isSuccess && channels.length === 0 ? (
        <EmptyState size="panel" icon="archive" title={t("channel.archivedNone")} />
      ) : null}
      {channels.length > 0 ? (
        <View style={styles.in}>
          <GroupedList>
            {channels.map((ch) => (
              <GroupedRow
                key={ch.id}
                icon={ch.visibility === "private" ? "lock" : "hash"}
                label={ch.name}
                labelLines={3}
                sub={t("channel.archivedOn", { date: formatShortDate(i18n.language, ch.archivedAt) })}
                media
                // In sight, as the web's: it comes back as it was and opens.
                action={{
                  label: t("channel.restore"),
                  said: t("channel.restoreName", { channel: ch.name }),
                  onPress: () => back(ch),
                }}
                {...(mayDelete
                  ? {
                      buttons: [
                        {
                          icon: "trash",
                          label: t("channel.deleteName", { channel: ch.name }),
                          onPress: () => router.push({ pathname: "/channel-delete", params: { id: ch.id } }),
                        },
                      ],
                    }
                  : {})}
                disabled={restore.isPending}
              />
            ))}
          </GroupedList>
        </View>
      ) : null}
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  // The grouped card on the screen's 16 margin, as every grouped page's.
  in: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
});
