import {
  type Actor,
  ApiError,
  type CalendarEvent,
  type Issue,
  type SeriesScope,
  useCalendarAction,
  useChannels,
  useIssues,
} from "@agenteschat/client";
import { type CalItem, canEditEvent, eventZoneNote, myRsvp, toItems } from "@agenteschat/client/lib/calendar";
import { itemKind } from "@agenteschat/client/lib/calendar-kind";
import { errorText } from "@agenteschat/client/lib/errors";
import { joinNames, toYmd } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { browserTimezone } from "@agenteschat/client/lib/routines";
import { eventMeeting } from "@agenteschat/ui/meeting-link";
import { useLocalSearchParams } from "expo-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  confirmAction,
  EmptyState,
  FacePile,
  GROUPED_ROW,
  GroupedList,
  GroupedRow,
  IconButton,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  SkeletonList,
  Text,
  useSheetWay,
  useTheme,
  useToast,
} from "@/ui";
import { ROW_ICON } from "@/ui/Grouped";
import { router } from "@/ui/navigation";
import { SHEET_X } from "@/ui/rhythm";
import { useMeetingWays } from "../calls/queries";
import { MessageText } from "../chat/MessageText";
import { chatHref } from "../links/logic";
import { fromApiRule } from "../routines/rule";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useMeId, useNow, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { sameActor } from "../shared/pick-options";
import { isOwnKey, listedParams, useCallPlaces, useJoin, useListedEvent, useOwnEvent, useWhoIsIn } from "./hooks";
import { OwnEvent, placeRow, ReminderWords } from "./ItemTrays";
import { eventTimes, isSeries, joinsNow, offersLodi, repeatWord, seriesOf, whereText } from "./logic";

/** Who goes, at the row's end: this many faces, this tall. */
const FACES = 4;
const FACE = 26;

/**
 * What a touch on the calendar opens in a tray over its day: one of the workspace's events, one of the person's own
 * Google Calendar, or a reminder.
 */
export function EventTray() {
  const { key } = useLocalSearchParams<{ key?: string }>();
  return isOwnKey(key) ? <OwnTray /> : <ListedTray />;
}

type Asked = { key?: string; from?: string; to?: string };

function OwnTray() {
  const { key, from, to } = useLocalSearchParams<Asked>();
  const { own, event } = useOwnEvent(key, from, to);
  return <Tray query={own}>{event ? <OwnEvent event={event} /> : null}</Tray>;
}

function ListedTray() {
  const { key, from, to } = useLocalSearchParams<Asked>();
  const { range, event, bounds } = useListedEvent(key, from, to);
  // Deleted from here, it is off the calendar at once: the tray goes with what it had.
  const [leaves, setLeaves] = useState<CalendarEvent | null>(null);
  const [cancelled, setCancelled] = useState<CalItem | null>(null);
  const shown = leaves ?? event;
  const Shown = shown?.issueId ? EventOfTask : Event;
  const reminder = shown
    ? undefined
    : (cancelled ?? toItems(range.data).find((it) => it.kind === "reminder" && it.key === key));
  return (
    <Tray query={range}>
      {shown ? (
        <Shown event={shown} edit={listedParams(key ?? "", bounds.from, bounds.to)} onLeave={setLeaves} />
      ) : reminder ? (
        <ReminderWords item={reminder} onLeave={setCancelled} />
      ) : null}
    </Tray>
  );
}

/** The tray with what it holds, or why it holds nothing. */
function Tray({
  query,
  children,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <SheetScreen fit>
      {children ??
        (query.isLoading ? (
          <View style={styles.bleed}>
            <SkeletonList rows={3} />
          </View>
        ) : query.isError ? (
          <LoadFailed error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <EmptyState size="inline" title={t("common.gone")} />
        ))}
    </SheetScreen>
  );
}

interface EventProps {
  event: CalendarEvent;
  /** The route's words for the same event, for its form. */
  edit: string;
  /** Before it is taken off the calendar, or answered: the tray leaves with it as it is. */
  onLeave: (event: CalendarEvent) => void;
}

/** One that belongs to a task: named by the tasks' list, read only here. */
function EventOfTask(props: EventProps) {
  const issues = useIssues(useOrgId(), "", "", { poll: false });
  return <Event {...props} task={issues.data?.find((i) => i.id === props.event.issueId) ?? null} />;
}

/**
 * An event of the workspace: when and where it is, who goes with their faces, the switch that sends the coordinator to
 * an outside meeting, what it is about and what it belongs to, and at the foot the one thing left to do: say whether one
 * goes, or go in. Its ⋯ has Edit (the form of a new event, filled in) and Delete, asked first; a change of a recurring
 * event asks which occurrences it reaches.
 */
function Event({ event, edit, onLeave, task = null }: EventProps & { task?: Issue | null }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const toast = useToast();
  const onError = useErrorToast();
  const { colors } = useTheme();
  const { close, push } = useSheetWay();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const action = useCalendarAction(orgId);
  const now = new Date(useNow(60_000));
  const placeOf = useCallPlaces();
  const over = new Date(event.end) <= now;
  const joinable = joinsNow(event, now);
  const whoIsIn = useWhoIsIn(joinable);
  const { joinFor, pending: joining } = useJoin();
  const ways = useMeetingWays(Boolean(eventMeeting(event.location)));
  const lodi = rightHandOf(dir.agents);

  /** A recurring event asks which of its occurrences a change reaches. */
  const askScope = (title: string, run: (scope?: SeriesScope) => void, destructive = false) => {
    if (!isSeries(event)) return run();
    chooseAction(
      title,
      (["this", "following", "all"] as const).map((scope) => ({
        label: t(`calendar.series.${scope}`),
        destructive,
        onPress: () => run(scope),
      })),
      t("common.cancel"),
      { question: true },
    );
  };
  const remove = () => {
    const run = (scope?: SeriesScope) => {
      onLeave(event);
      // The promise's own answer: a mutation's callbacks go with the tray, which leaves before the server answers.
      action
        .mutateAsync({ type: "remove", id: event.id, ...(scope ? { series: seriesOf(event, scope) } : {}) })
        .catch(onError);
      close?.();
    };
    if (isSeries(event)) askScope(t("calendar.series.deleteTitle"), run, true);
    else confirmAction({ title: t("mobile.calendar.deleteAsk"), action: t("calendar.delete"), onConfirm: () => run() });
  };

  const mine = meId ? myRsvp(event, meId) : null;
  const waits = mine === "needs_action" && !over;
  const answer = (status: "accepted" | "declined") => {
    if (status === mine) return;
    action.mutateAsync({ type: "respond", id: event.id, status }).catch(onError);
    successHaptic();
    // The one thing it asked: said, the tray goes.
    if (!waits) return;
    onLeave(event);
    close?.();
    toast({ title: t(status === "accepted" ? "mobile.calendar.youGo" : "mobile.calendar.youDont"), icon: "check" });
  };

  const guests = event.participants;
  const lodiIn = guests.some((p) => p.type === "agent" && p.id === lodi?.id);
  const lodiSwitch =
    lodi &&
    canEditEvent(org, event.createdBy, meId) &&
    !over &&
    offersLodi({
      location: event.location,
      allDay: event.allDay,
      ways,
      on: lodiIn,
      maySend: can(org, "bring_agents_out"),
    })
      ? lodi
      : null;
  const setLodi = () => {
    if (!lodiSwitch) return;
    const rest = guests.filter((p) => p.type !== "agent" || p.id !== lodiSwitch.id);
    const participants = lodiIn ? rest : [...rest, { type: "agent" as const, id: lodiSwitch.id }];
    askScope(t("calendar.series.editTitle"), (scope) =>
      action.mutate(
        { type: "update", id: event.id, patch: { participants }, ...(scope ? { series: seriesOf(event, scope) } : {}) },
        { onError },
      ),
    );
  };

  const { time, day } = eventTimes(t, locale, event, now);
  const repeats =
    isSeries(event) && event.rule ? repeatWord(t, locale, fromApiRule(event.rule, toYmd(new Date(event.start)))) : null;
  const kind = itemKind({ ...event, kind: "event" });
  const place = placeOf(event.call ? event.channelId : null);
  const isMe = (p: Actor) => p.type === "person" && p.id === meId;
  // Oneself first, then who called it, then the rest in the order they were asked.
  const going = [...guests.filter(isMe), event.createdBy, ...guests].filter(
    (p, i, all) => all.findIndex((q) => sameActor(p, q)) === i,
  );
  const nameOf = (p: Actor) => (isMe(p) ? t("mobile.issues.you") : dir.nameOf(p));
  const inCall = joinable ? whoIsIn(event) : [];
  const run = joinable ? joinFor(event) : null;
  // The channel of a call is its place, above; any other is the conversation the event was made in.
  const linked = event.call ? null : event.channelId;
  const room = useChannels(orgId).data?.find((c) => c.id === linked)?.name;
  return (
    <>
      <SheetTitle
        title={event.title}
        trailing={
          canEditEvent(org, event.createdBy, meId) ? (
            <IconButton
              soft
              icon="more"
              label={t("common.more")}
              onPress={() =>
                chooseAction(
                  event.title,
                  [
                    {
                      label: t("calendar.edit"),
                      icon: "pen",
                      onPress: () => router.push(`/calendar/edit?${edit}` as never),
                    },
                    { label: t("calendar.delete"), icon: "trash", destructive: true, onPress: remove },
                  ],
                  t("common.cancel"),
                )
              }
            />
          ) : undefined
        }
      />
      <GroupedList>
        <GroupedRow
          key="when"
          icon="clock"
          label={time + (event.allDay ? "" : eventZoneNote(event, browserTimezone() || "UTC", locale))}
          labelLines={0}
          {...(day ? { sub: day, subLines: 0 } : {})}
          {...(repeats ? { belowText: repeats } : {})}
        />
        {event.call ? (
          <GroupedRow
            key="call"
            icon={place?.voice ? "sound" : "call"}
            label={whereText(t, "call", null, place)}
            labelLines={0}
            {...(inCall.length > 0
              ? {
                  sub: t("mobile.calendar.areIn", { count: inCall.length, names: joinNames(inCall.map(nameOf), t) }),
                  subLines: 0,
                }
              : {})}
            {...(event.channelId && place
              ? { chevron: true, onPress: () => router.push(chatHref(event.channelId ?? "") as never) }
              : {})}
          />
        ) : null}
        {event.location ? placeRow(t, "location", event.location, event.call ? "event" : kind) : null}
        {going.length > 1 ? (
          <GroupedRow
            key="who"
            icon="members"
            label={joinNames(going.map(nameOf), t)}
            labelLines={0}
            {...(isMe(event.createdBy)
              ? {}
              : { sub: t("calendar.organizer", { name: dir.nameOf(event.createdBy) }), subLines: 0 })}
            valueLeading={
              <FacePile size={FACE} ground={colors.grouped}>
                {going.slice(0, FACES).map((p) => (
                  <Face key={`${p.type}:${p.id}`} who={p} size={FACE} live={false} />
                ))}
              </FacePile>
            }
            onPress={() => push?.(<WhoGoes event={event} going={going} nameOf={nameOf} />)}
          />
        ) : null}
        {mine && !waits ? (
          <GroupedRow
            key="mine"
            icon={mine === "accepted" ? "check" : mine === "declined" ? "x" : "help"}
            label={t("mobile.calendar.going")}
            value={mine === "needs_action" ? t("mobile.calendar.noAnswer") : t(ANSWERS[mine])}
            {...(over
              ? {}
              : {
                  menu: true,
                  disabled: action.isPending,
                  onPress: () =>
                    chooseAction(
                      t("mobile.calendar.going"),
                      (["accepted", "declined"] as const).map((status) => ({
                        label: t(ANSWERS[status]),
                        checked: status === mine,
                        onPress: () => answer(status),
                      })),
                      t("common.cancel"),
                    ),
                })}
          />
        ) : null}
        {lodiSwitch ? (
          <GroupedRow
            key="lodi"
            logo={<Face who={{ type: "agent", id: lodiSwitch.id }} size={ROW_ICON} live={false} />}
            label={t("mobile.calendar.lodiJoins", { name: lodiSwitch.name })}
            toggle={lodiIn}
            disabled={action.isPending}
            onPress={setLodi}
          />
        ) : null}
        {task ? (
          <GroupedRow
            key="task"
            icon="checkc"
            label={`#${task.number} ${task.title}`}
            chevron
            onPress={() => router.push(`/issues/${task.number}` as never)}
          />
        ) : null}
        {linked ? (
          <GroupedRow
            key="channel"
            icon="chat"
            label={room ? `#${room}` : t("mobile.calendar.conversation")}
            chevron
            onPress={() => router.push(chatHref(linked) as never)}
          />
        ) : null}
      </GroupedList>
      {event.description ? <MessageText body={event.description} /> : null}
      {event.joinError && !over ? (
        <Text variant="footnote" tone="danger">
          {errorText(t, new ApiError(409, event.joinError, ""), locale)}
        </Text>
      ) : null}
      {waits || run ? (
        <SheetFoot>
          {run ? (
            <Button variant="primary" wide label={t("call.join")} loading={joining} onPress={run} />
          ) : (
            <Button variant="primary" wide label={t("calendar.rsvp.accept")} onPress={() => answer("accepted")} />
          )}
          {waits ? (
            <Button variant="secondary" wide label={t("calendar.rsvp.decline")} onPress={() => answer("declined")} />
          ) : null}
        </SheetFoot>
      ) : null}
    </>
  );
}

const ANSWERS = { accepted: "calendar.rsvp.accept", declined: "calendar.rsvp.decline" } as const;

/** Who takes part and what each person answered, the tray's next page. */
function WhoGoes({
  event,
  going,
  nameOf,
}: {
  event: CalendarEvent;
  going: readonly Actor[];
  nameOf: (who: Actor) => string;
}) {
  const { t } = useTranslation();
  const answers = new Map(event.rsvp.filter((r) => r.type === "person").map((r) => [r.id, r.status]));
  const said = (p: Actor) => {
    if (p.type !== "person" || sameActor(p, event.createdBy)) return {};
    const status = answers.get(p.id);
    if (status === "accepted") return { value: t("calendar.rsvp.accepted"), valueTone: "ok" as const };
    if (status === "declined") return { value: t("calendar.rsvp.declined"), valueTone: "danger" as const };
    return { value: t("mobile.calendar.noAnswer") };
  };
  return (
    <>
      <SheetTitle title={t("calendar.form.participants")} />
      <GroupedList>
        {going.map((p) => (
          <GroupedRow
            key={`${p.type}:${p.id}`}
            leading={<Face who={p} size={GROUPED_ROW.lead} live={false} />}
            label={nameOf(p)}
            {...said(p)}
          />
        ))}
      </GroupedList>
    </>
  );
}

const styles = StyleSheet.create({
  // The rows that stand in for it reach the tray's edges, as its own rows do.
  bleed: { marginHorizontal: -SHEET_X },
});
