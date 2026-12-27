import {
  type Agent,
  type AgentSkill,
  useAgentLearnsSkills,
  useAgentSkills,
  useSetAgentLearnsSkills,
  useSkillAction,
} from "@agenteschat/client";
import { editsAgent } from "@agenteschat/client/lib/audience";
import { relativeTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RefreshControl,
  SCREEN_X,
  SearchField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { searchSkills } from "../settings/logic";
import { Gap } from "../settings/parts";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useErrorToast, useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { successHaptic } from "../shared/parts";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { agentSkillsSplit, isRefused } from "./sections";

const SEARCH_FROM = 8;
const openSkill = (id: string) => router.push(`/settings/skills/${id}`);

export function AgentSkillsView({ agent }: { agent: Agent }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const largeText = useFontScale() > CHROME_MAX_SCALE;
  const skills = useAgentSkills(orgId, agent.id, true);
  const learns = useAgentLearnsSkills(orgId, agent.id);
  const setLearns = useSetAgentLearnsSkills(orgId, agent.id);
  const action = useSkillAction(orgId);
  const pull = usePullRefresh(() => Promise.allSettled([skills.refetch(), learns.refetch()]));
  const [q, setQ] = useState("");

  const g = agentGrammar(agent.name);
  const editable = editsAgent(agent);
  const split = useMemo(() => agentSkillsSplit(skills.data), [skills.data]);
  const enabledShown = useMemo(() => searchSkills(split.enabled, q), [split.enabled, q]);
  const availableShown = useMemo(() => searchSkills(split.available, q), [split.available, q]);
  const searchable = split.totalCount > SEARCH_FROM;
  const refused = (skills.isError && isRefused(skills.error)) || (learns.isError && isRefused(learns.error));
  const empty = split.enabled.length === 0 && (!editable || split.available.length === 0);
  const noMatch = q.trim().length > 0 && enabledShown.length === 0 && (!editable || availableShown.length === 0);

  const pendingAssign =
    action.isPending && action.variables?.type === "assign" && action.variables.agentId === agent.id
      ? action.variables.skills
      : undefined;
  const checkedOf = (s: AgentSkill) => pendingAssign?.find((x) => x.skillId === s.id)?.enabled ?? s.enabled;

  const setSkill = (s: AgentSkill, on: boolean, undoable = true) =>
    action.mutate(
      { type: "assign", agentId: agent.id, skills: [{ skillId: s.id, enabled: on }] },
      {
        onSuccess: () => {
          successHaptic();
          if (!undoable) return;
          toast({
            title: t(on ? "skills.page.taught" : "skills.agentTab.removed", { skill: s.name, ...g }),
            agentId: agent.id,
            action: { label: t("skills.undo"), onPress: () => setSkill(s, !on, false) },
          });
        },
        onError: failed,
      },
    );

  const usageText = (s: AgentSkill) => {
    const count = s.agentWeekUses ?? 0;
    if (count > 0) return t("skills.agentTab.week", { count });
    if (s.agentLastUsedAt)
      return t("skills.agentTab.lastUsed", { when: relativeTime(t, i18n.language, s.agentLastUsedAt) });
    return t("skills.agentTab.notYet");
  };

  const renderSkillRow = (s: AgentSkill, showUsage: boolean) => {
    const checked = checkedOf(s);
    const base = {
      label: s.name,
      labelLines: 0,
      ...(s.description ? { sub: s.description, subLines: largeText ? 0 : 2 } : {}),
      ...(showUsage ? { belowText: usageText(s) } : {}),
    };
    if (editable) {
      return (
        <GroupedRow
          key={s.id}
          {...base}
          toggle={checked}
          disabled={action.isPending}
          onPress={() => setSkill(s, !checked)}
          buttons={[{ icon: "book", label: t("skills.agentTab.open"), onPress: () => openSkill(s.id) }]}
        />
      );
    }
    return <GroupedRow key={s.id} {...base} chevron onPress={() => openSkill(s.id)} />;
  };

  const learnsOn = learns.data ?? true;

  return (
    <PushedLargeTitle
      title={t("agentPage.tabs.skills")}
      grouped
      keyboard={searchable && !refused}
      {...(!refused
        ? { refreshControl: <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} /> }
        : {})}
    >
      <View style={styles.page}>
        <AgentIdentityBar agent={agent} />
        {refused ? (
          <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", g)} />
        ) : skills.isLoading ? (
          <SkeletonList rows={4} />
        ) : skills.isError && !skills.data ? (
          <LoadFailed onRetry={() => void skills.refetch()} size="page" />
        ) : (
          <>
            {searchable ? (
              <View style={styles.search}>
                <SearchField
                  value={q}
                  onChangeText={setQ}
                  placeholder={t("skills.search")}
                  accessibilityLabel={t("skills.search")}
                  returnKeyType="search"
                />
              </View>
            ) : null}
            {empty ? (
              <EmptyState
                size="panel"
                icon="book"
                title={t("skills.agentTab.emptyTitle", g)}
                subtitle={t("skills.agentTab.empty", g)}
              />
            ) : noMatch ? (
              <NoResults
                title={t("common.noMatch", { q: q.trim() })}
                label={t("filters.clearSearch")}
                onPress={() => setQ("")}
              />
            ) : (
              <>
                {enabledShown.length > 0 ? (
                  <>
                    <GroupedHeader>{t("skills.agentTab.title", g)}</GroupedHeader>
                    <GroupedList>{enabledShown.map((s) => renderSkillRow(s, true))}</GroupedList>
                  </>
                ) : null}
                {editable && availableShown.length > 0 ? (
                  <>
                    <GroupedHeader>{t("skills.agentTab.couldLearn")}</GroupedHeader>
                    <GroupedList>{availableShown.map((s) => renderSkillRow(s, false))}</GroupedList>
                  </>
                ) : null}
              </>
            )}
            <Gap />
            <GroupedList>
              <GroupedRow
                label={t("skills.agentTab.learns", g)}
                labelLines={0}
                hint={{
                  name: t("common.about", { label: t("skills.agentTab.learns", g) }),
                  text: t("skills.agentTab.learnsHelp", g),
                }}
                toggle={learnsOn}
                disabled={!editable || setLearns.isPending}
                onPress={() => setLearns.mutate(!learnsOn, { onError: failed })}
              />
            </GroupedList>
            {!editable ? <GroupedFooter>{t("mobile.agentEdit.adminsOnly")}</GroupedFooter> : null}
          </>
        )}
      </View>
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: SCREEN_X,
    paddingTop: SPACE[2],
  },
  search: {
    paddingBottom: SPACE[2],
  },
});
