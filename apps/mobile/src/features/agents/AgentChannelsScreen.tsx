import { type Agent, useAgentDetail } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { EmptyState, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { chatHref } from "../links/logic";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useVisibleTeamChannels } from "./AgentAccessExtras";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { isRefused } from "./sections";

export function AgentChannelsScreen({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const detail = useAgentDetail(orgId, agent.id);
  const visible = useVisibleTeamChannels();

  const channelById = useMemo(() => new Map(visible.list.map((ch) => [ch.id, ch])), [visible.list]);
  const currentAll = useMemo(
    () => (detail.data?.channels ?? []).filter((ch) => visible.visibleIds.has(ch.id)),
    [detail.data?.channels, visible.visibleIds],
  );

  const refused = (detail.isError && isRefused(detail.error)) || (visible.isError && isRefused(visible.error));
  const loadError = !refused && (detail.isError || visible.isError);
  const loading = !refused && !loadError && (detail.isLoading || !visible.ready);

  return (
    <SettingsPage title={t("newAgent.channels")} readOnly>
      <AgentIdentityBar agent={agent} />
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : loadError ? (
        <LoadFailed onRetry={() => void Promise.all([detail.refetch(), visible.refetch()])} size="page" />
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
    </SettingsPage>
  );
}
