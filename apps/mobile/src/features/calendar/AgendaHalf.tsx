import { type CalendarProposal, useCalendar, useCalendarAction, useExternalCalendar } from "@agenteschat/client";
import {
  type CalItem,
  isOnNow,
  proposalConfirmedText,
  sameDay,
  startOfDay,
  toItems,
} from "@agenteschat/client/lib/calendar";
import { errorText } from "@agenteschat/client/lib/errors";
import { toYmd } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrg } from "@/providers/org";
import { CHROME_MAX_SCALE, haptics, Pressable, useToast } from "@/ui";
import { DOCK, dockRoom } from "@/ui/dock-shape";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { os } from "@/ui/Text";
import { useFontScale } from "@/ui/text-scale";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { chatHref } from "../links/logic";
import { openLink } from "../links/open-link";
import { BackClears } from "../shared/BackClears";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useNow, useOrgId } from "../shared/hooks";
import { pageWidth } from "../shared/Pager";
import { successHaptic, useLatest } from "../shared/parts";
import { usePageBar } from "../shared/usePageBar";
import { CalendarHead } from "./CalendarHead";
import { DayHours } from "./DayHours";
import { DayLane, laneRowsOf } from "./DayLane";
import { askProposal, type BlockContext } from "./EventBlock";
import { Comes, Half } from "./Halves";
import { headShape } from "./head-shape";
import { listedParams, useCallPlaces, useJoin, useWhoIsIn } from "./hooks";
import { hoursShape } from "./hours-shape";
import {
  calendarSpan,
  clockOf,
  comesNext,
  type DayBlock,
  dayAt,
  dayBlocks,
  dayIndex,
  dayKinds,
  dayLane,
  HOUR,
  monthStartOf,
  pagerMonths,
  readRange,
} from "./logic";

/**
 * The calendar itself, one of the two halves of its place: a day on its hours under a head that stays, whose week is a
 * swipe and whose month a touch. What a day has is where it is held in color, an agent's proposed time is answered where
 * it stands, and what is on now has its way in.
 */
export const AgendaHalf = memo(function AgendaHalf({
  aside,
  day,
  onDay: setDay,
}: {
  aside: boolean;
  day: Date;
  onDay: (day: Date) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const toast = useToast();
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  // What is on now and what is over follow this clock, a tick a minute; the day changes with it at midnight.
  const nowMs = useNow(60_000);
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const todayYmd = toYmd(now);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new day only when the date changes
  const today = useMemo(() => startOfDay(new Date(nowMs)), [todayYmd]);
  const span = useMemo(() => calendarSpan(today), [today]);
  const months = useMemo(() => pagerMonths(today), [today]);

  // The month unfolded, and which one it shows; null with the week alone.
  const [unfolded, setUnfolded] = useState<Date | null>(null);
  const dayMonth = useMemo(() => monthStartOf(day), [day]);
  const month = unfolded ?? dayMonth;

  const { from, to } = useMemo(() => readRange(month), [month]);
  const range = useCalendar(orgId, from, to);
  const external = useExternalCalendar(orgId, from, to);
  // What the last answer covers: what is asked for now may still be on its way, with that one in its place.
  const covered = useRef({ from, to });
  if (range.data && !range.isPlaceholderData) covered.current = { from, to };
  const known = range.data ? covered.current : null;
  const own = external.isPlaceholderData ? undefined : external.data;
  const items = useMemo(() => toItems(range.data, own), [range.data, own]);
  const proposals = useMemo(() => range.data?.proposals ?? [], [range.data?.proposals]);
  const kinds = useMemo(() => dayKinds(items, proposals, span.first, dayAt(span, span.days)), [items, proposals, span]);

  const big = Math.min(CONTENT_MAX_SCALE, Math.max(1, useFontScale()));
  const small = Math.min(CHROME_MAX_SCALE, useFontScale());
  const hour = HOUR * big;
  const { bar } = usePageBar();
  const shape = useMemo(() => headShape(bar, small), [bar, small]);
  const across = useMemo(() => hoursShape(small), [small]);
  const side = useReadableSide();
  const width = pageWidth(useContentWidth() - 2 * side);
  const { bottom } = useSafeAreaInsets();

  const knownFrom = known?.from;
  const knownTo = known?.to;
  const isKnown = useCallback(
    (d: Date) => knownFrom !== undefined && knownTo !== undefined && d >= new Date(knownFrom) && d < new Date(knownTo),
    [knownFrom, knownTo],
  );
  const blocksOf = useMemo(() => {
    const kept = new Map<number, DayBlock[]>();
    return (index: number): DayBlock[] | null => {
      const d = dayAt(span, index);
      if (!isKnown(d)) return null;
      const there = kept.get(index) ?? dayBlocks(items, proposals, d, hour);
      kept.set(index, there);
      return there;
    };
  }, [span, isKnown, items, proposals, hour]);
  const lane = useMemo(() => dayLane(items, day), [items, day]);

  const placeOf = useCallPlaces();
  const { joinFor, pending: joining } = useJoin();
  const whoIsIn = useWhoIsIn(items.some((it) => it.call && isOnNow(it, now)));
  const action = useCalendarAction(orgId);
  const onAnswer = useLatest((proposal: CalendarProposal, decision: "confirm" | "dismiss") =>
    action.mutate(
      { type: decision, id: proposal.id },
      {
        onSuccess: () => {
          if (decision !== "confirm") return;
          successHaptic();
          toast({ title: proposalConfirmedText(t, proposal, meId), agentId: proposal.agentId });
        },
        onError: (error) => toast({ title: errorText(t, error, locale), icon: "x" }),
      },
    ),
  );
  const joins = useLatest(joinFor);
  const { nameOf } = dir;
  const { isPending: busy } = action;
  const ctx = useMemo<BlockContext>(() => {
    const made: BlockContext = {
      locale,
      now,
      meId,
      t,
      scale: big,
      lines: across.lines,
      nameOf,
      placeOf,
      whoIsIn,
      joinFor: joins,
      joining,
      onOpen: (it) => {
        const asked = proposals.find((p) => it.key === `p-${p.id}`);
        if (asked) askProposal(asked, made);
        else openItem(it, from, to);
      },
      busy,
      onAnswer,
    };
    return made;
  }, [
    locale,
    now,
    meId,
    t,
    big,
    across,
    nameOf,
    placeOf,
    whoIsIn,
    joins,
    joining,
    proposals,
    from,
    to,
    busy,
    onAnswer,
  ]);

  const close = useCallback(() => setUnfolded(null), []);
  const onDay = useCallback(
    (next: Date) => {
      setDay(startOfDay(next));
      setUnfolded(null);
    },
    [setDay],
  );
  const picked = useCallback(
    (next: Date) => {
      haptics.selection();
      onDay(next);
    },
    [onDay],
  );
  const [asked, setAsked] = useState(0);
  const onToday = useCallback(() => {
    haptics.selection();
    onDay(today);
    setAsked((n) => n + 1);
  }, [onDay, today]);
  const onOpen = useCallback((open: boolean) => setUnfolded(open ? dayMonth : null), [dayMonth]);
  const onNew = useMemo(
    () =>
      can(org, "post")
        ? (d: Date, minutes: number) => router.push(`/calendar/new?day=${toYmd(d)}&at=${clockOf(minutes)}` as never)
        : null,
    [org],
  );
  // At midnight today's own page goes on to the new day, when it is the one in sight.
  const last = useRef(today);
  useEffect(() => {
    if (last.current === today) return;
    if (sameDay(day, last.current)) setDay(today);
    last.current = today;
  }, [today, day, setDay]);

  const here = blocksOf(dayIndex(span, day));
  const free = here !== null && here.length === 0 && lane.length === 0;
  const next = useMemo(() => {
    const item = free ? comesNext(items, proposals, day) : null;
    return item && { item, proposal: proposals.find((p) => item.key === `p-${p.id}`) ?? null };
  }, [free, items, proposals, day]);
  const laneRows = here === null ? lane.length && Math.min(2, lane.length) : laneRowsOf(lane, free, next?.item ?? null);
  const failed = range.isError && !range.data;
  return (
    <Half aside={aside}>
      <Comes fills>
        <View style={[styles.page, { left: side, width }]}>
          {failed ? (
            <View style={{ paddingTop: shape.midnight }}>
              <LoadFailed error={range.error} onRetry={() => void range.refetch()} size="page" />
            </View>
          ) : (
            <DayHours
              shape={across}
              hour={hour}
              midnight={shape.midnight}
              foot={dockRoom(os, bottom, DOCK.height)}
              width={width}
              span={span}
              day={day}
              today={today}
              now={now}
              blocksOf={blocksOf}
              ctx={ctx}
              asked={asked}
              onDay={onDay}
              onNew={onNew}
            />
          )}
          {unfolded ? (
            // Anywhere on the hours: the month goes back into its week.
            <Pressable
              onPress={close}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </View>
      </Comes>
      <CalendarHead
        shape={shape}
        width={width}
        side={side}
        span={span}
        months={months}
        today={today}
        now={now}
        day={day}
        month={month}
        open={unfolded !== null}
        kinds={kinds}
        lane={
          failed ? null : <DayLane lane={lane} empty={free} next={next} row={shape.laneRow} ctx={ctx} onDay={picked} />
        }
        laneRows={failed ? 0 : laneRows}
        onDay={onDay}
        onMonth={setUnfolded}
        onOpen={onOpen}
        onToday={onToday}
      />
      <BackClears filtered={unfolded !== null && !aside} onWhole={close} />
    </Half>
  );
});

/** Opens what a thing of the calendar is: an event's own page over this one, a task, a conversation, Google's page. */
function openItem(it: CalItem, from: string, to: string) {
  if (it.source === "google") {
    if (it.url) openLink(it.url);
  } else if (it.kind === "event") router.push(`/calendar/event?${listedParams(it.key, from, to)}` as never);
  else if (it.kind === "reminder" && it.target && "channelId" in it.target)
    router.push(chatHref(it.target.channelId, "threadId" in it.target ? it.target.threadId : null) as never);
  else if (it.kind === "deadline" && it.issueNumber) router.push(`/issues/${it.issueNumber}` as never);
}

const styles = StyleSheet.create({ page: { position: "absolute", top: 0, bottom: 0 } });
