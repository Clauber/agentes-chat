import type { Agent } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { EmptyState, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { chatHref } from "../../links/logic";
import { LoadFailed } from "../../shared/FirstUse";
import { useAgentChannelsQuery, useVisibleTeamChannels } from "../AgentAccessExtras";
import { AgentIdentityBar } from "../AgentIdentityBar";
import { isRefused } from "../sections";

export function AgentChannelsView({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const memberships = useAgentChannelsQuery(agent.id);
  const visible = useVisibleTeamChannels();

  const channelById = useMemo(() => new Map(visible.list.map((ch) => [ch.id, ch])), [visible.list]);
  const currentAll = useMemo(
    () => (memberships.data ?? []).filter((ch) => visible.visibleIds.has(ch.id)),
    [memberships.data, visible.visibleIds],
  );

  const refused =
    (memberships.isError && isRefused(memberships.error)) || (visible.isError && isRefused(visible.error));
  const loadError = !refused && (memberships.isError || visible.isError);
  const loading = !refused && !loadError && (memberships.isLoading || !visible.ready);

  return (
    <View>
      <AgentIdentityBar agent={agent} />
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : loadError ? (
        <LoadFailed
          error={memberships.error ?? visible.error}
          onRetry={() => void Promise.all([memberships.refetch(), visible.refetch()])}
          size="page"
        />
      ) : loading ? (
        <SkeletonList rows={4} />
      ) : currentAll.length > 0 ? (
        <GroupedList>
          {currentAll.map((ch) => {
            const full = channelById.get(ch.id);
            return (
              <GroupedRow
                key={ch.id}
                icon={full?.visibility === "private" ? "lock" : "hash"}
                label={ch.name}
                labelLines={0}
                {...(full?.topic ? { sub: full.topic } : {})}
                chevron
                onPress={() => router.push(chatHref(ch.id))}
              />
            );
          })}
        </GroupedList>
      ) : (
        <EmptyState size="panel" icon="hash" title={t("agentPage.overview.noChannels", { handle: agent.handle })} />
      )}
    </View>
  );
}
