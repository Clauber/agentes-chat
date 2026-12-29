import { type ExternalEvent, useReminderAction } from "@agenteschat/client";
import { type CalItem, eventLink, GOOGLE_CALENDAR, itemWhen } from "@agenteschat/client/lib/calendar";
import { type CalKind, itemKind } from "@agenteschat/client/lib/calendar-kind";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  Button,
  confirmAction,
  GROUPED_ROW,
  GroupedList,
  GroupedRow,
  IconButton,
  SheetFoot,
  SheetTitle,
  useSheetWay,
  useToast,
} from "@/ui";
import { ROW_ICON } from "@/ui/Grouped";
import { router } from "@/ui/navigation";
import { MessageText } from "../chat/MessageText";
import { chatHref } from "../links/logic";
import { openLink } from "../links/open-link";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { useDirectory, useErrorToast, useNow, useOrgId } from "../shared/hooks";
import { useCallPlaces, useJoin } from "./hooks";
import { KindIcon } from "./KindIcon";
import { eventTimes, joinsNow, whereText } from "./logic";

/** Where something is held, as a tray's row: a meeting by its service's mark, a link or a place as typed. */
export function placeRow(t: TFunction, key: string, location: string, kind: CalKind) {
  const link = eventLink(location);
  return (
    <GroupedRow
      key={key}
      {...(kind === "meet" || kind === "teams"
        ? { logo: <KindIcon kind={kind} size={ROW_ICON} /> }
        : { icon: link ? ("link" as const) : ("pin" as const) })}
      label={whereText(t, kind, location)}
      labelLines={0}
      {...(link ? { onPress: () => openLink(link.href), chevron: true } : {})}
    />
  );
}

/**
 * An event of the person's own Google Calendar, only read here: when, where with the way in, and its page at Google,
 * where it is changed.
 */
export function OwnEvent({ event }: { event: ExternalEvent }) {
  const { t, i18n } = useTranslation();
  const now = new Date(useNow(60_000));
  const { joinFor, pending } = useJoin();
  const { time, day } = eventTimes(t, i18n.language, event, now);
  const { url } = event;
  const place = event.meetUrl ?? event.location;
  const kindOf = (location: string) => itemKind({ kind: "event", location });
  const run = place && !event.allDay && joinsNow(event, now) ? joinFor({ location: place }) : null;
  return (
    <>
      <SheetTitle title={event.title || GOOGLE_CALENDAR.name} />
      <GroupedList>
        <GroupedRow key="when" icon="clock" label={time} labelLines={0} {...(day ? { sub: day, subLines: 0 } : {})} />
        {place ? placeRow(t, "place", place, kindOf(place)) : null}
        {event.meetUrl && event.location ? placeRow(t, "room", event.location, kindOf(event.location)) : null}
        <GroupedRow
          key="google"
          logo={<KindIcon kind="google" size={ROW_ICON} />}
          label={url ? t("calendar.external.open") : GOOGLE_CALENDAR.name}
          labelLines={0}
          {...(url ? { onPress: () => openLink(url), chevron: true } : {})}
        />
      </GroupedList>
      {run ? (
        <SheetFoot>
          <Button variant="primary" wide label={t("call.join")} loading={pending} onPress={run} />
        </SheetFoot>
      ) : null}
    </>
  );
}

/**
 * A reminder that hasn't come yet: all its words, when, whose it is, and the conversation it is posted in. Who may
 * cancel it has that behind its ⋯, asked first. `onLeave`: before it is taken off the calendar, the tray leaves with
 * it as it is.
 */
export function ReminderWords({ item, onLeave }: { item: CalItem; onLeave: (item: CalItem) => void }) {
  const { t, i18n } = useTranslation();
  const now = new Date(useNow(60_000));
  const dir = useDirectory();
  const placeOf = useCallPlaces();
  const toast = useToast();
  const onError = useErrorToast();
  const action = useReminderAction(useOrgId());
  const { close } = useSheetWay();
  const { owner, setBy, target, reminderId } = item;
  const at = target?.type === "conversation" ? target : null;
  const place = placeOf(at?.channelId);
  const cancelIt = (id: string) =>
    confirmAction({
      title: t("mobile.calendar.cancelReminderAsk"),
      action: t("calendar.cancelReminder"),
      cancels: true,
      onConfirm: () => {
        onLeave(item);
        // The promise's own answer: a mutation's callbacks go with the tray, which leaves before the server answers.
        action
          .mutateAsync({ type: "cancel", id })
          .then(() => toast({ title: t("calendar.reminderCancelled"), icon: "check" }))
          .catch(onError);
        close?.();
      },
    });
  return (
    <>
      <SheetTitle
        title={t("channel.reminder")}
        trailing={
          reminderId && item.canCancel ? (
            <IconButton
              soft
              icon="more"
              label={t("common.more")}
              onPress={() =>
                chooseAction(
                  t("channel.reminder"),
                  [
                    {
                      label: t("calendar.cancelReminder"),
                      icon: "trash",
                      destructive: true,
                      onPress: () => cancelIt(reminderId),
                    },
                  ],
                  t("common.cancel"),
                )
              }
            />
          ) : undefined
        }
      />
      <MessageText body={item.title} />
      <GroupedList>
        <GroupedRow key="when" icon="clock" label={itemWhen(t, i18n.language, item, now)} labelLines={0} />
        {owner ? (
          <GroupedRow
            key="who"
            leading={<Face who={owner} size={GROUPED_ROW.lead} live={false} />}
            label={dir.nameOf(owner)}
            {...(setBy
              ? { sub: t("calendar.reminderBy", { name: dir.nameOf({ type: "person", id: setBy }) }), subLines: 0 }
              : {})}
          />
        ) : null}
        {at ? (
          <GroupedRow
            key="channel"
            icon="chat"
            label={
              place
                ? t("calendar.reminderPosted", { target: place.dm ? place.name : `#${place.name}` })
                : t("mobile.calendar.conversation")
            }
            labelLines={0}
            chevron
            onPress={() => router.push(chatHref(at.channelId, at.threadId) as never)}
          />
        ) : null}
      </GroupedList>
    </>
  );
}
