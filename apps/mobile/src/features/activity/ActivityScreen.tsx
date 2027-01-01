import {
  type AppNotification,
  type Approval,
  keys,
  useAiStatus,
  useApprovals,
  useNotificationAction,
  useNotificationBulkPending,
  useNotifications,
  useProposals,
} from "@agenteschat/client";
import { briefCounts, inboxBrief } from "@agenteschat/client/lib/inbox-brief";
import { inboxListFilter, isHistoryFilter, matchesFilter } from "@agenteschat/client/lib/notifications";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { isSavedOnly } from "@/lib/snapshot";
import {
  Button,
  PAGE_X,
  Refreshing,
  SectionHeader,
  SkeletonList,
  SkeletonOver,
  TakesOver,
  useFirstLoad,
  useReducedMotion,
} from "@/ui";
import { AMONG_OTHERS, FADE_IN_LATE, LIFT_OUT } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { LIST_FIRST } from "../chats/logic";
import { notificationHref } from "../links/logic";
import { useWarm } from "../links/warm";
import { BackClears } from "../shared/BackClears";
import { LoadFailed, NoneHere } from "../shared/FirstUse";
import { useGrowingList, useNextPage, useNow, useOrgId, usePullRefresh, useSavedTab } from "../shared/hooks";
import { PlaceScreen } from "../shared/PlaceScreen";
import { PlaceTop } from "../shared/PlaceTop";
import { useWaitingApprovals } from "../shared/queries";
import { RetryLine } from "../shared/TeamSkyEmpty";
import { useInFront } from "../tabs/use-bar";
import { ActivityRow, type NotificationAct } from "./ActivityRow";
import { ActivitySummary } from "./ActivitySummary";
import { DecidedRequests } from "./DecidedRequests";
import { InboxFilters } from "./InboxFilters";
import { InboxImprovements } from "./InboxImprovements";
import { type ActivityFilter, activityFilter, activitySections, type DayGroup, firstOf } from "./logic";
import { NextRoutine } from "./NextRoutine";
import { NothingWaits } from "./NothingWaits";
import { useNoticeDoors } from "./useNoticeDoors";
import { useWaitingCards } from "./useWaitingCards";
import { StripBones, WaitingColumn, WaitingStrip } from "./WaitingStrip";
import { waitingOnes } from "./waiting-cards";

/** Whole cards the column of what waits opens with: more than a screen of them. */
const CARDS_FIRST = 8;

/**
 * The inbox (ADR 0218, ADR 0339). What waits on you is at its top, as cards decided right there (`WaitingStrip`); the
 * last one gone, the sun comes up over "Nothing waiting for you". The words under them choose what the list shows
 * (`InboxFilters`), by day, in Conversas' own rows: a swipe to the right reads one, to the left it is done, a tap opens
 * where it happened. "Waiting for you" reads the cards down the page, each whole. The list opens with a screen of rows
 * and grows as its end comes near.
 */
export function ActivityScreen() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const now = useNow(60_000);
  // Links and the words over the list choose the same filter, also when this place is already open.
  const filter = activityFilter(useLocalSearchParams<{ filter?: string }>().filter);
  const choose = useCallback((next: ActivityFilter) => router.setParams({ filter: next }), []);
  const whole = useCallback(() => choose("all"), [choose]);
  useSavedTab(orgId, "inbox");
  // All of it, for what waits at the top whatever the list under it shows, and that list.
  const all = useNotifications(orgId, "all");
  const list = useNotifications(orgId, filter === "waiting" ? "all" : inboxListFilter(filter));
  const approvals = useApprovals(orgId);
  const proposals = useProposals(orgId, filter === "proposals");
  // What stands in for a list not read yet is the last one's, which is nothing of another workspace's.
  const inbox = all.isPlaceholderData ? undefined : all.data;
  const listed = inbox || !list.isPlaceholderData ? list.data : undefined;
  // Whose rows are on screen: the last filter's until this one's come.
  const [drawn, setDrawn] = useState(filter);
  if (drawn !== filter && !list.isPlaceholderData) setDrawn(filter);

  const items = useMemo(() => inbox?.pages.flatMap((p) => p.items) ?? [], [inbox]);
  const { waiting, days: allDays } = useMemo(() => activitySections(items, "all", new Date(now)), [items, now]);
  const rows = useMemo(() => listed?.pages.flatMap((p) => p.items) ?? [], [listed]);
  const days = useMemo(() => activitySections(rows, drawn, new Date(now)).days, [rows, drawn, now]);
  // The requests by id: a card and a row say what the agent wants to do once its request is known.
  const known = useMemo(() => new Map((approvals.data ?? []).map((a) => [a.id, a])), [approvals.data]);

  const pull = usePullRefresh(() =>
    Promise.all([
      all.refetch(),
      filter === "proposals" ? proposals.refetch() : list.refetch({ cancelRefetch: false }),
      approvals.refetch(),
    ]),
  );
  const inFront = useInFront("activity");
  const afresh = !inFront || pull.refreshing;
  const mine = useWaitingApprovals();
  const ones = useMemo(() => waitingOnes(waiting, known, mine, now), [waiting, known, mine, now]);
  const cards = useWaitingCards(ones, known, afresh);
  // What waits in pages not read yet, which only the server's count knows of.
  const elsewhere = Math.max(
    0,
    (inbox?.pages[0]?.counts.waiting ?? 0) - items.filter((n) => matchesFilter(n, "waiting", now)).length,
  );
  const mentions = items.filter((n) => !n.waiting && n.readAt === null && matchesFilter(n, "mentions", now)).length;

  const { mutateAsync: act } = useNotificationAction(orgId);
  const busy = useNotificationBulkPending(orgId);
  // What the "computer ready" rows open by.
  const ready = (n: AppNotification) => n.kind === "computer_ready";
  const ai = useAiStatus(orgId, rows.some(ready)).data;
  // What a row opens is asked for as the finger lands on it (one function for every row).
  const warm = useWarm();
  const doors = useNoticeDoors(
    useCallback(() => choose("waiting"), [choose]),
    ai,
  );

  const total = drawn === "waiting" ? cards.length : days.reduce((sum, [, group]) => sum + group.length, 0);
  const growing = useGrowingList(`${orgId} ${drawn}`, drawn === "waiting" ? CARDS_FIRST : LIST_FIRST);
  const next = useNextPage(list);
  const lists = !isHistoryFilter(drawn);
  const goesOn = lists && (growing.rows < total || list.hasNextPage);
  const more = () => {
    growing.more();
    if (lists && growing.rows >= total && list.hasNextPage && !next.asking) next.ask();
  };

  const clear = Boolean(inbox) && cards.length === 0;
  const cheer = useCheer(orgId, clear, cards.length > 0 && inFront);
  const top = useFirstLoad(!inbox && !all.isError);
  const under = useFirstLoad(lists && !listed && !list.isError);
  const reduced = useReducedMotion();
  const leaves = reduced ? undefined : LIFT_OUT;
  // What makes the list under it go down is seen once the list is out of its way.
  const comes = reduced ? undefined : FADE_IN_LATE;
  const [summing, setSumming] = useState(false);
  const brief =
    waiting.length > 0 || allDays.length > 0
      ? inboxBrief(waiting, allDays, waiting.length + elsewhere, all.hasNextPage)
      : null;
  return (
    <PlaceScreen
      title={t("mobile.activity.title")}
      pull={pull}
      shows={filter}
      grows={{ of: `${orgId} ${drawn}`, more }}
    >
      <BackClears filtered={filter !== "all"} onWhole={whole} />
      <PlaceTop
        cards={
          <View>
            {top.skeleton ? (
              <SkeletonOver leaving={top.landing}>
                <StripBones />
              </SkeletonOver>
            ) : null}
            {cards.length > 0 && drawn !== "waiting" ? (
              <Animated.View key="strip" entering={comes} exiting={leaves}>
                <WaitingStrip
                  key={orgId}
                  cards={cards}
                  count={cards.length + elsewhere}
                  doors={doors}
                  afresh={afresh}
                />
              </Animated.View>
            ) : clear ? (
              <NothingWaits key={orgId} cheer={cheer} />
            ) : null}
          </View>
        }
        words={
          <InboxFilters
            value={filter}
            onChange={choose}
            mentions={mentions}
            counts={listed?.pages[0]?.counts}
            loaded={rows}
            busy={busy}
            summary={brief ? { line: briefCounts(t, brief), onPress: () => setSumming(true) } : null}
          />
        }
      >
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {under.skeleton ? (
            <SkeletonOver leaving={under.landing}>
              <SectionHeader title={t("mobile.activity.day.today")} />
              <SkeletonList rows={4} />
            </SkeletonOver>
          ) : null}
          {/* Another filter is another list: it comes whole, with nothing of the last one leaving through it. */}
          <LayoutAnimationConfig key={drawn} skipEntering skipExiting>
            <TakesOver>
              {drawn === "requests" ? (
                <DecidedRequests approvals={approvals} most={growing.rows} />
              ) : drawn === "proposals" ? (
                <InboxImprovements proposals={proposals} />
              ) : !listed ? (
                list.isError ? (
                  <LoadFailed
                    error={list.error}
                    busy={list.isFetching}
                    onRetry={() => void list.refetch()}
                    size="page"
                  />
                ) : null
              ) : (
                <>
                  {/* Kept rows under a load that failed: the line says so, what loaded stays readable. */}
                  {list.isError ? <RetryLine onRetry={() => void list.refetch()} /> : null}
                  {drawn === "waiting" && cards.length > 0 ? (
                    <Animated.View key="cards" exiting={leaves} style={styles.cards}>
                      <WaitingColumn cards={cards.slice(0, growing.rows)} doors={doors} />
                    </Animated.View>
                  ) : null}
                  {/* With nothing waiting, what is coming. */}
                  {clear && (drawn === "all" || drawn === "waiting") ? (
                    <Animated.View key="next" entering={comes}>
                      <NextRoutine />
                    </Animated.View>
                  ) : null}
                  {drawn === "waiting" ? null : days.length > 0 ? (
                    <Days days={firstOf(days, growing.rows)} known={known} ai={ai} busy={busy} act={act} warm={warm} />
                  ) : drawn === "all" ? null : (
                    <NoneHere title={t(drawn === "done" ? "mobile.activity.noneDone" : "notifications.noneHere")} />
                  )}
                </>
              )}
            </TakesOver>
          </LayoutAnimationConfig>
        </Refreshing>
        {/* The rest comes by itself as the end does; the button holds its place, and asks again when it didn't. */}
        {goesOn ? (
          <View style={styles.more}>
            <Button
              variant="secondary"
              size="sm"
              centered
              label={t("mobile.activity.more")}
              loading={next.asking}
              onPress={more}
            />
          </View>
        ) : null}
      </PlaceTop>
      {brief ? (
        <ActivitySummary
          open={summing}
          onClose={() => setSumming(false)}
          brief={brief}
          approvals={known}
          onWaiting={doors.whole}
          onSelect={(n) => (n.waiting && !doors.leads(n) ? doors.whole() : doors.open(n))}
        />
      ) : null}
    </PlaceScreen>
  );
}

/**
 * Whether the sun comes up for what the person just did: something waited here before their eyes (`waits`), and nothing
 * does now (`clear`). Not as the place opens with nothing waiting, nor for what the phone kept and was settled elsewhere
 * since.
 */
function useCheer(orgId: string, clear: boolean, waits: boolean): boolean {
  const saw = useRef<string | null>(null);
  if (waits && !isSavedOnly(keys.notificationList(orgId, "all"))) saw.current = orgId;
  const cheer = clear && saw.current === orgId;
  useEffect(() => {
    if (clear) saw.current = null;
  }, [clear]);
  return cheer;
}

/** The list by day, each a heading over Conversas' rows. One done leaves, and what is under it closes up. */
function Days({
  days,
  known,
  ai,
  busy,
  act,
  warm,
}: {
  days: readonly (readonly [DayGroup, readonly AppNotification[]])[];
  known: ReadonlyMap<string, Approval>;
  ai: ReturnType<typeof useAiStatus>["data"];
  busy: boolean;
  act: NotificationAct;
  warm: (href: string | null) => void;
}) {
  const { t } = useTranslation();
  // What comes in among them shows once they made room for it.
  const motion = useReducedMotion() ? null : AMONG_OTHERS;
  const [picked, onPick] = useState<string | null>(null);
  return days.map(([day, group]) => (
    <Animated.View key={day} {...motion}>
      <SectionHeader title={t(`mobile.activity.day.${day}`)} />
      {group.map((n, i) => (
        <Animated.View key={n.id} {...motion}>
          <ActivityRow
            item={n}
            approval={n.kind === "approval" && n.source.approvalId ? known.get(n.source.approvalId) : undefined}
            divider={i > 0}
            href={notificationHref(n, ai)}
            busy={busy}
            act={act}
            warm={warm}
            clock={day === "yesterday"}
            picked={picked === n.id}
            onPick={onPick}
          />
        </Animated.View>
      ))}
    </Animated.View>
  ));
}

const styles = StyleSheet.create({
  cards: { paddingTop: SPACE[2], paddingBottom: SPACE[3], paddingHorizontal: PAGE_X },
  more: { alignItems: "center", paddingTop: SPACE[4], paddingBottom: SPACE[2] },
});
