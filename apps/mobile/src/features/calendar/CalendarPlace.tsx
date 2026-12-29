import { type Routine, useRoutines } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { sameDay, startOfDay } from "@agenteschat/client/lib/calendar";
import { dateFormat, toYmd, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import { Dock, type HeaderAction, IconButton, useTheme } from "@/ui";
import { NavBarScrim } from "@/ui/navigation";
import { RoomyPage } from "@/ui/RoomyPage";
import { useTransitionDone } from "@/ui/transition";
import { mayCreate } from "../new/logic";
import { useWriting } from "../new/useWriting";
import { RoutinesHalf } from "../routines/RoutinesHalf";
import { useRoutinePicks } from "../routines/useRoutinePicks";
import { useAskGlass } from "../shared/AskGlass";
import { BarTabs } from "../shared/BarTabs";
import { useDirectory, useOrgId } from "../shared/hooks";
import { FocusLive, PushedHeader, useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider } from "../shared/SheetHost";
import { useSayToAgent } from "../shared/useSayToAgent";
import { AgendaHalf } from "./AgendaHalf";
import { clockOf, dayOfYmd } from "./logic";

type CalendarHalf = "agenda" | "routines";
const NONE: Routine[] = [];

/** How long after the page is in its place the half that isn't shown is made, so the first touch on it finds it. */
const OTHER_HALF_MS = 1000;

/**
 * The calendar's place, from the menu (ADR 0339): what people have at its hour and what the agents do by themselves, two
 * halves of one page chosen in its bar (ADR 0053: a routine doesn't stand among a day's hours). Both keep all they show
 * while the other is up. One glass at their foot asks the right hand: for a time on the day in sight, or for a routine,
 * holds the routines' search once there are enough of them, and is where an event or a routine is written.
 */
export function CalendarPlace({ first }: { first: CalendarHalf }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Place first={first} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Place({ first }: { first: CalendarHalf }) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const { org, orgId } = useOrg();
  const dir = useDirectory();
  const { day: linked } = useLocalSearchParams<{ day?: string }>();
  const [half, setHalf] = useState(first);
  const [day, setDay] = useState(() => dayOfYmd(linked) ?? startOfDay(new Date()));
  // A link to a day, with the calendar open already.
  const [followed, setFollowed] = useState(linked);
  if (followed !== linked) {
    setFollowed(linked);
    const to = dayOfYmd(linked);
    if (to) {
      setDay(to);
      setHalf("agenda");
    }
  }

  const [showDone, setShowDone] = useState(false);
  const picks = useRoutinePicks(useRoutines(useOrgId()).data ?? NONE, showDone);

  const slid = useTransitionDone();
  const [both, setBoth] = useState(false);
  useEffect(() => {
    if (!slid || both) return;
    const timer = setTimeout(() => setBoth(true), OTHER_HALF_MS);
    return () => clearTimeout(timer);
  }, [slid, both]);
  const see = (next: CalendarHalf) => {
    Keyboard.dismiss();
    setBoth(true);
    picks.stop();
    setHalf(next);
  };

  const list = useRef<KeyboardAwareScrollViewRef>(null);
  const [many, setMany] = useState(false);
  const search = useSearchDock(t("routines.search"), () => list.current?.scrollTo({ y: 0 }));

  const hand = rightHandOf(dir.agents);
  const named = agentGrammar(hand?.name ?? "");
  const say = useSayToAgent();
  const askTime = useAskGlass({
    agent: hand,
    hint: t("mobile.calendar.ask", named),
    // Another day than today is said with the words, and may be taken off them.
    about: sameDay(day, new Date())
      ? null
      : upperFirst(
          dateFormat(i18n.language, { weekday: "long", day: "numeric", month: "long" }).format(day),
          i18n.language,
        ),
    keep: `ask:calendar:${orgId}`,
    send: (words, about) => say(hand?.id ?? "", about ? `${about}: ${words}` : words),
  });
  const askRoutine = useAskGlass({
    agent: hand,
    hint: t("mobile.routines.ask", named),
    keep: `ask:routines:${orgId}`,
    send: (words) => say(hand?.id ?? "", words),
  });
  const writing = useWriting({
    onWrite: () => {
      search.close();
      askTime?.close();
      askRoutine?.close();
    },
  });
  const finds = many || search.on ? search.shape : null;
  const glass =
    writing.shape ??
    (half === "agenda"
      ? askTime && (askTime.shape ?? askTime.rest())
      : (picks.shape ??
        (search.on || !askRoutine
          ? finds
          : (askRoutine.shape ??
            askRoutine.rest(
              finds ? <IconButton soft icon="search" label={t("routines.search")} onPress={search.open} /> : null,
            )))));

  const mayEvent = can(org, "post");
  const mayRoutine = mayCreate(org, "routine", { createsRoutines: dir.agents.some((a) => createsRoutinesFor(a)) });
  // On the day in sight; today's goes unsaid, and an hour gone by is tomorrow's.
  const newEvent = useLatest((on: Date, minutes?: number) =>
    writing.write("event", {
      ...(sameDay(on, new Date()) ? {} : { day: toYmd(on) }),
      ...(minutes === undefined ? {} : { at: clockOf(minutes) }),
    }),
  );
  const { write, quit } = writing;
  const newRoutine = useCallback(() => write("routine"), [write]);
  // What is being written keeps its words for later: the glass is for what is picked.
  const { start } = picks;
  const pickSome = useCallback(() => {
    quit();
    start();
  }, [quit, start]);
  const add: HeaderAction | null =
    half === "agenda"
      ? mayEvent
        ? { icon: "plus", sf: "plus", label: t("calendar.new"), onPress: () => newEvent(day) }
        : null
      : picks.picked
        ? picks.all && {
            icon: "checks",
            sf: "checkmark.circle",
            label: t("mobile.picks.all"),
            disabled: picks.busy,
            onPress: picks.all,
          }
        : mayRoutine
          ? { icon: "plus", sf: "plus", label: t("routines.new"), onPress: newRoutine }
          : null;
  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PushedHeader
        plate
        title={
          <BarTabs<CalendarHalf>
            label={t("calendar.half")}
            items={[
              { key: "agenda", label: t("calendar.views.agenda") },
              { key: "routines", label: t("routines.title") },
            ]}
            value={half}
            onChange={see}
          />
        }
        {...(add ? { actions: [add] } : {})}
      />
      <FocusLive>
        {half === "agenda" || both ? (
          <AgendaHalf aside={half !== "agenda"} day={day} onDay={setDay} onNew={mayEvent ? newEvent : null} />
        ) : null}
        {half === "routines" || both ? (
          <RoutinesHalf
            aside={half !== "routines"}
            q={search.q}
            scroll={list}
            mayNew={mayRoutine}
            onNew={newRoutine}
            onMany={setMany}
            onClear={search.clear}
            showDone={showDone}
            onDone={setShowDone}
            picked={picks.picked}
            picking={picks.busy}
            onPick={picks.toggle}
            // What is looked for is in the glass, which picking takes.
            onSelect={picks.may && !search.on ? pickSome : null}
          />
        ) : null}
      </FocusLive>
      {glass ? null : <NavBarScrim color={colors.bg} />}
      <Dock shape={glass} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
