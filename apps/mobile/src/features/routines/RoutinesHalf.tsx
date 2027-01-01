import { type Routine, useRoutines } from "@agenteschat/client";
import { formatTokensShort } from "@agenteschat/client/lib/format";
import { plainInline } from "@agenteschat/client/lib/markdown";
import {
  isInLine,
  ROUTINE_ORDERS,
  type RoutineOrder,
  routineStateTime,
  routineStateWords,
} from "@agenteschat/client/lib/routine-view";
import { Fragment, memo, type Ref, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CHROME_MAX_SCALE,
  CodeWords,
  type IconName,
  LIST_PREVIEW,
  ListRow,
  RefreshControl,
  RowMenu,
  type RowMenuItem,
  SectionHeader,
  SkeletonList,
  Text,
} from "@/ui";
import { useReadableSide } from "@/ui/area";
import { DRAG_DISMISS } from "@/ui/auth/AuthScaffold";
import { DOCK, dockRoom } from "@/ui/dock-shape";
import { router } from "@/ui/navigation";
import { ReadableColumn } from "@/ui/ReadableColumn";
import { useRowSize } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { closeWaitingRows } from "@/ui/swipe-open";
import { os } from "@/ui/Text";
import { useFontScale } from "@/ui/text-scale";
import { Comes, Half } from "../calendar/Halves";
import { HeadGround, HeadLine, HeadTitle } from "../calendar/HeadGround";
import { headShape } from "../calendar/head-shape";
import { useRowDirectory, useRowNamesComputers } from "../chat/row-data";
import { CollapsibleSection } from "../chats/HomeSection";
import { routineHref, widgetHref } from "../links/logic";
import { Face } from "../shared/Face";
import { FirstUse, LoadFailed, NoMatch } from "../shared/FirstUse";
import { useNow, useOrgId, usePullRefresh } from "../shared/hooks";
import { PickMark } from "../shared/parts";
import { usePageBar } from "../shared/usePageBar";
import { useNextShort, useSay, useTrouble, useWhenText, useWorkingPoll } from "./hooks";
import { isAtWork, isDoneOnce, isPaused, isRunning, type RoutinePart, routineList, routineTitle } from "./logic";

/** From this many routines on, the list has its search. */
const SEARCH_FROM = 8;
/** Rows whose agent's face moves (a long list stays light). */
const LIVE_ROWS = 6;

const PARTS: Record<RoutinePart | "used", string> = {
  today: "common.today",
  tomorrow: "mobile.calendar.tomorrow",
  later: "mobile.routines.later",
  event: "routines.status.event",
  paused: "routines.status.paused",
  used: "routines.order.used",
};
const ORDER_ICON = { next: "clock", used: "chart" } as const satisfies Record<RoutineOrder, IconName>;

/** Where a routine opens: its screen, or a widget's routine its widget (ADR 0135: it is changed there). */
const openRoutine = (r: Routine) =>
  router.push(r.target.type === "widget" ? widgetHref(r.target.widgetId, r.target.dashboardId) : routineHref(r.id));

/**
 * Rotinas, the calendar's other half: what the agents do by themselves, by when each one runs next, under a head that
 * stays where the other half's does and says how many are on. A row is a conversation's: its agent's face, its name, when
 * it repeats under it and its next run at the end; one that needs a look says what it needs in place of when it repeats.
 * What is off comes last, and the one-offs that already ran are folded after it. The menu at its head's end puts the
 * most used this week first, each with its tokens in its next run's place. Its "Select" turns the rows this person may
 * change into choices, and the page's glass holds what is picked (`useRoutinePicks`).
 */
export const RoutinesHalf = memo(function RoutinesHalf({
  aside,
  q,
  scroll,
  mayNew,
  onNew,
  onMany,
  onClear,
  showDone,
  onDone,
  picked,
  picking,
  onPick,
  onSelect,
}: {
  aside: boolean;
  /** What is looked for, in the place's own glass. */
  q: string;
  scroll: Ref<KeyboardAwareScrollViewRef>;
  mayNew: boolean;
  onNew: () => void;
  /** There are enough of them to look for one. */
  onMany: (many: boolean) => void;
  onClear: () => void;
  /** The one-offs that already ran are unfolded. */
  showDone: boolean;
  onDone: (shown: boolean) => void;
  /** The ones picked, while several are being picked: the rows are then those this person may change. */
  picked: ReadonlySet<string> | null;
  /** A change to the picked ones is on its way. */
  picking: boolean;
  onPick: (id: string) => void;
  /** Starts the picking; null where there is nothing to pick. */
  onSelect: (() => void) | null;
}) {
  const { t } = useTranslation();
  const routines = useRoutines(useOrgId());
  const now = useNow(60_000);
  const { refetch } = routines;
  const pull = usePullRefresh(refetch);
  const whenText = useWhenText();
  const troubleOf = useTrouble();
  // The list follows the field a beat behind: a letter typed draws the field first.
  const query = useDeferredValue(q);
  const all = useMemo(() => routines.data ?? [], [routines.data]);
  const [order, setOrder] = useState<RoutineOrder>("next");
  const choosing = picked !== null;
  const list = useMemo(
    () => routineList(all, query, whenText, new Date(now), order, choosing),
    [all, choosing, query, whenText, now, order],
  );
  useWorkingPoll(!aside && all.some(isAtWork), refetch);
  const many = all.length >= SEARCH_FROM;
  useEffect(() => onMany(many), [many, onMany]);

  const menu: RowMenuItem[] = [
    // Nothing to order in a list of one: what already ran stays apart.
    ...(all.filter((r) => !isDoneOnce(r)).length > 1
      ? ROUTINE_ORDERS.map((o) => ({
          icon: ORDER_ICON[o],
          label: t(`routines.order.${o}`),
          checked: o === order,
          section: "order",
          onPress: () => setOrder(o),
        }))
      : []),
    ...(onSelect
      ? [{ icon: "checkc" as const, label: t("threads.pickShort"), section: "pick", onPress: onSelect }]
      : []),
  ];

  const { bar } = usePageBar(true);
  const scale = Math.min(CHROME_MAX_SCALE, useFontScale());
  const shape = useMemo(() => headShape(bar, scale), [bar, scale]);
  const side = useReadableSide();
  const { bottom } = useSafeAreaInsets();
  // A search opens what is folded: what it finds there is what one looks for.
  const doneShown = showDone || query.trim() !== "";
  let row = 0;
  const rowOf = (r: Routine, live: boolean) => (
    <RoutineRow
      key={r.id}
      routine={r}
      now={now}
      live={live}
      whenText={whenText}
      troubleOf={troubleOf}
      showUse={order === "used"}
      {...(picked ? { onPick, picked: picked.has(r.id), picking } : {})}
    />
  );
  return (
    <Half aside={aside}>
      <Comes fills>
        <KeyboardAwareScrollView
          ref={scroll}
          style={styles.page}
          onScrollBeginDrag={() => void closeWaitingRows()}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={DRAG_DISMISS}
          showsVerticalScrollIndicator={SCROLL_BARS}
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              progressViewOffset={shape.letters}
            />
          }
          contentContainerStyle={{ paddingTop: shape.letters, paddingBottom: dockRoom(os, bottom, DOCK.height) }}
        >
          <LayoutAnimationConfig skipEntering>
            <ReadableColumn>
              {routines.isLoading ? (
                // Loading: the rows' own shape, never a spinner.
                <SkeletonList rows={6} />
              ) : routines.isError && !routines.data ? (
                <LoadFailed error={routines.error} onRetry={() => void refetch()} size="page" />
              ) : all.length === 0 ? (
                <FirstUse place="routines" acts={mayNew} label={t("routines.new")} onPress={onNew} />
              ) : list.parts.length === 0 && list.done.length === 0 ? (
                <NoMatch q={q} onClear={onClear} />
              ) : (
                <>
                  {list.parts.map((part) => (
                    <Fragment key={part.key}>
                      <SectionHeader title={t(PARTS[part.key] as "common.today")} count={part.items.length} />
                      {part.items.map((r) => {
                        row += 1;
                        return rowOf(r, row <= LIVE_ROWS);
                      })}
                    </Fragment>
                  ))}
                  {list.done.length > 0 ? (
                    <CollapsibleSection
                      title={t("routines.done")}
                      collapsed={!doneShown}
                      onToggle={() => onDone(!showDone)}
                    >
                      {list.done.map((r) => rowOf(r, false))}
                    </CollapsibleSection>
                  ) : null}
                </>
              )}
            </ReadableColumn>
          </LayoutAnimationConfig>
        </KeyboardAwareScrollView>
      </Comes>
      <HeadGround bar={bar} foot={shape.letters} />
      <Comes fills>
        <HeadLine shape={shape} side={side}>
          <HeadTitle>
            {list.active > 0 ? t("mobile.routines.active", { count: list.active }) : t("routines.title")}
          </HeadTitle>
          <View style={styles.rest} pointerEvents="none" />
          {picked ? null : <RowMenu look="float" label={t("common.more")} items={menu} />}
        </HeadLine>
      </Comes>
    </Half>
  );
});

/**
 * A routine's row: its words (when it runs, its state, what's next) worked out again only when the routine or the
 * minute changes, not at each letter typed in the search.
 */
const RoutineRow = memo(function RoutineRow({
  routine: r,
  now,
  live,
  whenText,
  troubleOf,
  showUse,
  onPick,
  picked = false,
  picking = false,
}: {
  routine: Routine;
  now: number;
  live: boolean;
  whenText: ReturnType<typeof useWhenText>;
  troubleOf: ReturnType<typeof useTrouble>;
  /** The week's tokens in the next run's place, the list being in that order: a paused one then says so in its words. */
  showUse: boolean;
  /** A press picks it instead of opening it, and its end says whether it is picked. */
  onPick?: (id: string) => void;
  picked?: boolean;
  picking?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const dir = useRowDirectory();
  const say = useSay();
  const nextShort = useNextShort();
  const { avatar } = useRowSize();
  const state = routineStateWords(r, routineStateTime(t, i18n.language, r), useRowNamesComputers());
  // Something needs a look (a reason it paused, failures, waiting for a computer or a person): it says so in place of
  // when it runs, in the ink.
  const needsLook = !isDoneOnce(r) && state.tone === "waiting";
  const trouble = troubleOf(r);
  const looks = needsLook || trouble !== null;
  const sub = needsLook
    ? say(state)
    : (trouble ?? [showUse && isPaused(r) ? t("routines.paused") : "", whenText(r)].filter(Boolean).join(" · "));
  const time = !showUse
    ? nextShort(r, new Date(now))
    : r.usage.tokens > 0
      ? t("chat.tokens", { value: formatTokensShort(t, i18n.language, r.usage.tokens) })
      : "";
  const title = routineTitle(r);
  return (
    <ListRow
      leading={
        <Face
          who={{ type: "agent", id: r.agentId }}
          size={avatar}
          live={live}
          mode={isRunning(r) && !isInLine(r) ? "run" : looks ? "rest" : "idle"}
        />
      }
      title={title}
      // Whole at the large text sizes, where two lines hold a word or two.
      titleLines={useFontScale() > CHROME_MAX_SCALE ? 0 : 2}
      time={time}
      sub={(lines) => (
        <Text variant="small" tone={looks ? "ink" : "muted"} numberOfLines={lines} style={LIST_PREVIEW}>
          <CodeWords text={sub} />
        </Text>
      )}
      {...(onPick
        ? {
            onPress: () => onPick(r.id),
            opens: false,
            disabled: picking,
            trailing: <PickMark on={picked} />,
            accessibilityRole: "checkbox" as const,
            accessibilityState: { checked: picked, disabled: picking },
          }
        : { onPress: () => openRoutine(r), accessibilityRole: "button" as const })}
      accessibilityLabel={[title, dir.nameOf({ type: "agent", id: r.agentId }), plainInline(sub), time]
        .filter(Boolean)
        .join(", ")}
    />
  );
});

const styles = StyleSheet.create({ page: { flex: 1 }, rest: { flex: 1, minWidth: SPACE[2] } });
