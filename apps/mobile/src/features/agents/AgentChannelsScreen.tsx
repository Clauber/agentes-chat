import { type Agent, keys, useAgentDetail, useApi } from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { addsAgentsTo } from "@agenteschat/client/lib/permissions";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { EmptyState, GroupedFooter, GroupedList, GroupedRow, SkeletonList, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useMeId, useOwnsAgent } from "../shared/hooks";
import { goBack, successHaptic, tapHaptic } from "../shared/parts";
import { useVisibleTeamChannels } from "./AgentAccessExtras";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { isRefused } from "./sections";

export function AgentChannelsScreen({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const meId = useMeId();
  const owns = useOwnsAgent();
  const toast = useToast();
  const failed = useFailed();
  const rightHand = isRightHand(agent);
  const detail = useAgentDetail(orgId, agent.id);
  const visible = useVisibleTeamChannels();
  const [changes, setChanges] = useState<Map<string, boolean>>(() => new Map());
  const [saving, setSaving] = useState(false);

  const placeable = useMemo(() => visible.list.filter((ch) => addsAgentsTo(ch, meId, org)), [visible.list, meId, org]);
  const placeableIds = useMemo(() => new Set(placeable.map((ch) => ch.id)), [placeable]);
  const currentAll = useMemo(
    () => (detail.data?.channels ?? []).filter((ch) => visible.visibleIds.has(ch.id)),
    [detail.data?.channels, visible.visibleIds],
  );
  const currentPlaceableSet = useMemo(
    () => new Set(currentAll.filter((ch) => placeableIds.has(ch.id)).map((ch) => ch.id)),
    [currentAll, placeableIds],
  );
  const fixed = useMemo(() => currentAll.filter((ch) => !placeableIds.has(ch.id)), [currentAll, placeableIds]);

  const editable = !rightHand && (managesAgent(agent) || owns(agent)) && placeable.length > 0;
  const isChecked = (channelId: string) => changes.get(channelId) ?? currentPlaceableSet.has(channelId);
  const dirty = changes.size > 0;
  const leave = useUnsavedGuard(dirty);
  const refused = (detail.isError && isRefused(detail.error)) || (visible.isError && isRefused(visible.error));
  const loadError = !refused && ((detail.isError && !detail.data) || (visible.isError && !visible.ready));
  const loading = !refused && !loadError && (detail.isLoading || !visible.ready);

  const toggle = (channelId: string) => {
    tapHaptic();
    const savedOn = currentPlaceableSet.has(channelId);
    const nextOn = !isChecked(channelId);
    setChanges((prev) => {
      const next = new Map(prev);
      if (nextOn === savedOn) next.delete(channelId);
      else next.set(channelId, nextOn);
      return next;
    });
  };

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const applied: string[] = [];
    try {
      for (const [channelId, on] of changes) {
        if (on) await api.chat.addMember(orgId, channelId, { agentId: agent.id });
        else await api.chat.removeMember(orgId, channelId, { agentId: agent.id });
        applied.push(channelId);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.agentDetail(orgId, agent.id) }),
        qc.invalidateQueries({ queryKey: keys.channels(orgId) }),
        ...applied.map((channelId) => qc.invalidateQueries({ queryKey: keys.channelMembers(orgId, channelId) })),
      ]);
      successHaptic();
      leave();
      setChanges(new Map());
      toast({ title: t("mobile.agentEdit.saved"), agentId: agent.id });
      goBack();
    } catch (e) {
      if (applied.length > 0) {
        setChanges((prev) => {
          const next = new Map(prev);
          for (const channelId of applied) next.delete(channelId);
          return next;
        });
        void Promise.all([
          qc.invalidateQueries({ queryKey: keys.agentDetail(orgId, agent.id) }),
          qc.invalidateQueries({ queryKey: keys.channels(orgId) }),
          ...applied.map((channelId) => qc.invalidateQueries({ queryKey: keys.channelMembers(orgId, channelId) })),
        ]);
      }
      failed(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsPage
      title={t("newAgent.channels")}
      busy={saving}
      readOnly={refused || (!loading && !loadError && !editable)}
      {...(editable && !refused && !loading && !loadError
        ? { action: { label: t("common.save"), disabled: !dirty, onPress: () => void save() } }
        : {})}
    >
      <AgentIdentityBar agent={agent} />
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : loadError ? (
        <LoadFailed onRetry={() => void Promise.all([detail.refetch(), visible.refetch()])} size="page" />
      ) : loading ? (
        <SkeletonList rows={4} />
      ) : editable ? (
        <>
          <GroupedList>
            {placeable.map((ch) => (
              <GroupedRow
                key={ch.id}
                icon={ch.visibility === "private" ? "lock" : "hash"}
                label={ch.name}
                labelLines={0}
                {...(ch.topic ? { sub: ch.topic } : {})}
                checked={isChecked(ch.id)}
                many
                onPress={() => toggle(ch.id)}
              />
            ))}
          </GroupedList>
          {fixed.length > 0 ? (
            <>
              <Gap />
              <GroupedList>
                {fixed.map((ch) => (
                  <GroupedRow key={ch.id} icon="hash" label={ch.name} labelLines={0} />
                ))}
              </GroupedList>
            </>
          ) : null}
        </>
      ) : (
        <>
          {currentAll.length > 0 ? (
            <GroupedList>
              {currentAll.map((ch) => (
                <GroupedRow key={ch.id} icon="hash" label={ch.name} labelLines={0} />
              ))}
            </GroupedList>
          ) : (
            <EmptyState size="panel" icon="hash" title={t("agentPage.overview.noChannels", { handle: agent.handle })} />
          )}
          <GroupedFooter>{t("agentPage.lock.admins")}</GroupedFooter>
        </>
      )}
    </SettingsPage>
  );
}
