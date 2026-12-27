import { type Agent, type Routine, useRoutines } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { plainInline } from "@agenteschat/client/lib/markdown";
import { routineStateTime, routineStateWords } from "@agenteschat/client/lib/routine-view";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useRealtime } from "@/providers/realtime";
import {
  Button,
  EmptyState,
  Filters,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RefreshControl,
  SCREEN_X,
  SearchField,
  SkeletonList,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { CollapsibleSection } from "../chats/HomeSection";
import { routineHref, widgetHref } from "../links/logic";
import { useNextText, useRoutineControls, useRunWords, useSay, useWhenText } from "../routines/hooks";
import {
  hasFired,
  isAtWork,
  isDoneOnce,
  isRunning,
  routineSections,
  routineTitle,
  STATUS_FILTERS,
  type StatusFilter,
  whenIcon,
} from "../routines/logic";
import { RoutineRunBars } from "../routines/parts";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useNamesComputers, useNow, useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { AgentIdentityBar } from "./AgentIdentityBar";
import { agentRoutinesSplit, isRefused } from "./sections";

const WORKING_POLL_MS = 15_000;
const WORKING_POLL_LIVE_MS = 60_000;
const SEARCH_FROM = 8;

const openRoutine = (r: Routine) =>
  router.push(r.target.type === "widget" ? widgetHref(r.target.widgetId, r.target.dashboardId) : routineHref(r.id));

export function AgentRoutinesView({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const routines = useRoutines(orgId);
  const { refetch } = routines;
  const pull = usePullRefresh(refetch);
  const now = useNow(60_000);
  const at = useMemo(() => new Date(now), [now]);
  const whenText = useWhenText();
  const nextText = useNextText();
  const runWords = useRunWords();
  const say = useSay();
  const [q, setQ] = useState("");
  const query = useDeferredValue(q);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [showDone, setShowDone] = useState(false);

  const split = useMemo(() => agentRoutinesSplit(routines.data, agent.id), [routines.data, agent.id]);
  const mine = useMemo(() => (routines.data ?? []).filter((r) => r.agentId === agent.id), [routines.data, agent.id]);
  const sections = useMemo(() => routineSections(mine, { status, query }, whenText), [mine, status, query, whenText]);

  const working = mine.some(isAtWork);
  const socketOpen = useRealtime().status === "open";
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void refetch(), socketOpen ? WORKING_POLL_LIVE_MS : WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [working, socketOpen, refetch]);

  const mayCreate = createsRoutinesFor(agent);
  const canManageAny = mine.some((r) => r.canManage);
  const openNew = () => router.push({ pathname: "/routines/new", params: { agentId: agent.id } });
  const showSearch = mine.length >= SEARCH_FROM;
  const showFilters = (split.active.length > 0 && split.paused.length > 0) || mine.length >= 2;
  const refused = routines.isError && isRefused(routines.error);

  return (
    <PushedLargeTitle
      title={t("routines.title")}
      grouped
      keyboard={showSearch && !refused}
      {...(mayCreate && !refused
        ? { actions: [{ icon: "plus", sf: "plus", label: t("routines.new"), onPress: openNew }] }
        : {})}
      {...(!refused
        ? { refreshControl: <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} /> }
        : {})}
    >
      <AgentIdentityBar agent={agent} inset />
      {refused ? (
        <EmptyState size="page" icon="lock" title={t("profile.detailsHidden", agentGrammar(agent.name))} />
      ) : routines.isLoading ? (
        <View style={styles.page}>
          <SkeletonList rows={4} />
        </View>
      ) : routines.isError && !routines.data ? (
        <LoadFailed onRetry={() => void refetch()} size="page" />
      ) : mine.length === 0 ? (
        <View style={styles.page}>
          <EmptyState
            size="panel"
            icon="clock"
            title={t("routines.emptyTitle")}
            subtitle={t("routines.empty")}
            {...(mayCreate ? { action: <Button variant="primary" label={t("routines.new")} onPress={openNew} /> } : {})}
          />
          {!mayCreate ? <GroupedFooter>{t("settings.readOnly")}</GroupedFooter> : null}
        </View>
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
            <Filters
              items={STATUS_FILTERS.map((s) => ({ key: s, label: t(`routines.status.${s}`) }))}
              value={status}
              onChange={(k) => setStatus(k as StatusFilter)}
            />
          ) : null}
          <View style={styles.page}>
            {sections.live.length > 0 ? (
              <>
                <GroupedHeader>{t("routines.active")}</GroupedHeader>
                <GroupedList>
                  {sections.live.map((r) => (
                    <AgentRoutineRow
                      key={r.id}
                      routine={r}
                      at={at}
                      whenText={whenText}
                      nextText={nextText}
                      runWords={runWords}
                      say={say}
                    />
                  ))}
                </GroupedList>
              </>
            ) : null}
            {sections.paused.length > 0 ? (
              <>
                <GroupedHeader>{t("routines.paused")}</GroupedHeader>
                <GroupedList>
                  {sections.paused.map((r) => (
                    <AgentRoutineRow
                      key={r.id}
                      routine={r}
                      at={at}
                      whenText={whenText}
                      nextText={nextText}
                      runWords={runWords}
                      say={say}
                    />
                  ))}
                </GroupedList>
              </>
            ) : null}
            {sections.live.length === 0 && sections.paused.length === 0 && sections.filtered ? (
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
                    <AgentRoutineRow
                      key={r.id}
                      routine={r}
                      at={at}
                      whenText={whenText}
                      nextText={nextText}
                      runWords={runWords}
                      say={say}
                    />
                  ))}
                </GroupedList>
              </CollapsibleSection>
            ) : null}
            {!canManageAny && !mayCreate ? <GroupedFooter>{t("settings.readOnly")}</GroupedFooter> : null}
          </View>
        </>
      )}
    </PushedLargeTitle>
  );
}

function AgentRoutineRow({
  routine: r,
  at,
  whenText,
  nextText,
  runWords,
  say,
}: {
  routine: Routine;
  at: Date;
  whenText: ReturnType<typeof useWhenText>;
  nextText: ReturnType<typeof useNextText>;
  runWords: ReturnType<typeof useRunWords>;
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

  return (
    <GroupedRow
      icon={whenIcon(r)}
      label={routineTitle(r)}
      labelLines={largeText ? 0 : 2}
      sub={sub}
      subLines={0}
      {...(needsLook ? { subTone: "amber" as const } : {})}
      below={
        <View style={styles.runs}>
          {r.recentRuns.length > 0 || running ? <RoutineRunBars routine={r} running={running} /> : null}
          <Text variant="caption" tone="faint" numberOfLines={0} style={styles.shrink}>
            {runWords.caption(r, at)}
          </Text>
        </View>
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
  page: {
    paddingHorizontal: SCREEN_X,
  },
  search: {
    paddingHorizontal: SCREEN_X,
    paddingVertical: SPACE[2],
  },
  runs: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: SPACE[2],
    marginTop: SPACE[1],
  },
  shrink: {
    flexShrink: 1,
  },
});
