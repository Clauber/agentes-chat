import { type Agent, type Routine, routinesQuery, useApi } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { relativeTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { plainInline } from "@agenteschat/client/lib/markdown";
import {
  routineStateTime,
  routineStateWords,
  runPixelStatus,
  usagePauseRefetchMs,
} from "@agenteschat/client/lib/routine-view";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  CHROME_MAX_SCALE,
  EmptyState,
  Filters,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SearchField,
  SkeletonList,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { CollapsibleSection } from "../../chats/HomeSection";
import { routineHref, widgetHref } from "../../links/logic";
import { useNextText, useRoutineControls, useSay, useWhenText, useWorkingPoll } from "../../routines/hooks";
import { hasFired, isAtWork, isDoneOnce, isRunning, routineTitle, whenIcon } from "../../routines/logic";
import { LoadFailed, NoResults } from "../../shared/FirstUse";
import { useNamesComputers, useNow, useOrgId } from "../../shared/hooks";
import { AgentIdentityBar } from "../AgentIdentityBar";
import {
  AGENT_ROUTINE_STATUS_FILTERS,
  type AgentRoutineStatusFilter,
  agentRoutinesSplit,
  filterAgentRoutines,
  isRefused,
} from "../sections";

const SEARCH_FROM = 8;

const openRoutine = (r: Routine) =>
  router.push(r.target.type === "widget" ? widgetHref(r.target.widgetId, r.target.dashboardId) : routineHref(r.id));

export const openNewAgentRoutine = (agentId: string) =>
  router.push({ pathname: "/routines/new", params: { agent: agentId } });

export function AgentRoutinesView({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const routines = useQuery({
    ...routinesQuery(api, orgId),
    enabled: Boolean(orgId),
    refetchInterval: (q) => (q.state.error && isRefused(q.state.error) ? false : usagePauseRefetchMs(q.state.data)),
  });
  const { refetch } = routines;
  const now = useNow(60_000);
  const at = useMemo(() => new Date(now), [now]);
  const whenText = useWhenText();
  const nextText = useNextText();
  const say = useSay();
  const [q, setQ] = useState("");
  const query = useDeferredValue(q);
  const [status, setStatus] = useState<AgentRoutineStatusFilter>("all");
  const [showDone, setShowDone] = useState(false);

  const split = useMemo(() => agentRoutinesSplit(routines.data, agent.id), [routines.data, agent.id]);
  const mine = useMemo(() => (routines.data ?? []).filter((r) => r.agentId === agent.id), [routines.data, agent.id]);
  const sections = useMemo(() => filterAgentRoutines(split, status, query, whenText), [split, status, query, whenText]);

  const refused = routines.isError && isRefused(routines.error);
  useWorkingPoll(!refused && mine.some(isAtWork), refetch);

  const mayCreate = createsRoutinesFor(agent);
  const canManageAny = mine.some((r) => r.canManage);
  const openNew = () => openNewAgentRoutine(agent.id);
  const showSearch = mine.length >= SEARCH_FROM;
  const showFilters = (split.active.length > 0 && split.paused.length > 0) || mine.length >= 2;

  return (
    <View>
      <AgentIdentityBar agent={agent} />
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : routines.isLoading ? (
        <SkeletonList rows={4} />
      ) : routines.isError && !routines.data ? (
        <LoadFailed error={routines.error} onRetry={() => void refetch()} size="page" />
      ) : mine.length === 0 ? (
        <>
          <EmptyState
            size="panel"
            icon="clock"
            title={t("routines.emptyTitle")}
            subtitle={t("routines.empty")}
            {...(mayCreate ? { action: <Button variant="primary" label={t("routines.new")} onPress={openNew} /> } : {})}
          />
          {!mayCreate ? <GroupedFooter>{t("settings.readOnly")}</GroupedFooter> : null}
        </>
      ) : (
        <>
          {showSearch ? (
            <View style={styles.search}>
              <SearchField
                value={q}
                onChangeText={setQ}
                placeholder={t("routines.search")}
                accessibilityLabel={t("routines.search")}
                returnKeyType="search"
              />
            </View>
          ) : null}
          {showFilters ? (
            <View style={styles.filters}>
              <Filters
                items={AGENT_ROUTINE_STATUS_FILTERS.map((s) => ({ key: s, label: t(`routines.status.${s}`) }))}
                value={status}
                onChange={(k) => setStatus(k as AgentRoutineStatusFilter)}
              />
            </View>
          ) : null}
          {sections.live.length > 0 ? (
            <>
              <GroupedHeader>{t("routines.active")}</GroupedHeader>
              <GroupedList>
                {sections.live.map((r) => (
                  <AgentRoutineRow key={r.id} routine={r} at={at} whenText={whenText} nextText={nextText} say={say} />
                ))}
              </GroupedList>
            </>
          ) : null}
          {sections.paused.length > 0 ? (
            <>
              <GroupedHeader>{t("routines.paused")}</GroupedHeader>
              <GroupedList>
                {sections.paused.map((r) => (
                  <AgentRoutineRow key={r.id} routine={r} at={at} whenText={whenText} nextText={nextText} say={say} />
                ))}
              </GroupedList>
            </>
          ) : null}
          {sections.live.length === 0 &&
          sections.paused.length === 0 &&
          (status !== "all" || sections.done.length === 0) &&
          sections.filtered ? (
            <NoResults
              icon="filter"
              title={t("routines.noResults")}
              label={t("filters.clearAll")}
              onPress={() => {
                setQ("");
                setStatus("all");
              }}
            />
          ) : null}
          {sections.done.length > 0 && status === "all" ? (
            <CollapsibleSection
              title={t("routines.done")}
              collapsed={!showDone}
              onToggle={() => setShowDone((v) => !v)}
            >
              <GroupedList>
                {sections.done.map((r) => (
                  <AgentRoutineRow key={r.id} routine={r} at={at} whenText={whenText} nextText={nextText} say={say} />
                ))}
              </GroupedList>
            </CollapsibleSection>
          ) : null}
          {!canManageAny && !mayCreate ? <GroupedFooter>{t("settings.readOnly")}</GroupedFooter> : null}
        </>
      )}
    </View>
  );
}

function AgentRoutineRow({
  routine: r,
  at,
  whenText,
  nextText,
  say,
}: {
  routine: Routine;
  at: Date;
  whenText: ReturnType<typeof useWhenText>;
  nextText: ReturnType<typeof useNextText>;
  say: ReturnType<typeof useSay>;
}) {
  const { t, i18n } = useTranslation();
  const namesComputers = useNamesComputers();
  const controls = useRoutineControls(r);
  const largeText = useFontScale() > CHROME_MAX_SCALE;
  const done = isDoneOnce(r);
  const fired = hasFired(r);
  const running = isRunning(r);
  const state = routineStateWords(r, routineStateTime(t, i18n.language, r), namesComputers);
  const needsLook = !done && state.tone === "waiting";
  const scheduleLine = needsLook ? say(state) : plainInline(whenText(r));
  const next = done ? "" : nextText(r, at);
  const sub = [scheduleLine, next].filter(Boolean).join(" · ");
  const canToggle = r.canManage && !fired;

  const latest = r.recentRuns.reduce<(typeof r.recentRuns)[number] | undefined>(
    (best, run) => (!best || Date.parse(run.at) > Date.parse(best.at) ? run : best),
    undefined,
  );
  const lastCaption = running
    ? t("routines.runningNow")
    : latest
      ? t(`routines.lastRun.${runPixelStatus(latest.status)}`, {
          when: relativeTime(t, i18n.language, latest.at),
        })
      : t("routines.neverRan");

  return (
    <GroupedRow
      icon={whenIcon(r)}
      label={routineTitle(r)}
      labelLines={largeText ? 0 : 2}
      sub={sub}
      subLines={0}
      {...(needsLook ? { subTone: "amber" as const } : {})}
      below={
        <Text variant="caption" tone="faint" numberOfLines={0} style={styles.caption}>
          {lastCaption}
        </Text>
      }
      {...(canToggle
        ? {
            buttons: [
              {
                icon: r.active ? "pause" : "play",
                label: t(r.active ? "routines.pause" : "routines.resume"),
                disabled: controls.action.isPending,
                onPress: () => controls.setActive(!r.active),
              },
            ],
          }
        : {})}
      chevron
      onPress={() => openRoutine(r)}
    />
  );
}

const styles = StyleSheet.create({
  search: {
    paddingBottom: SPACE[2],
  },
  filters: {
    paddingBottom: SPACE[2],
  },
  caption: {
    marginTop: SPACE[1],
  },
});
