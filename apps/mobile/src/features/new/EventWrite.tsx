import { type Actor, type CalendarEvent, useCalendarAction } from "@agenteschat/client";
import {
  type EventPreset,
  eventPreset,
  eventPresets,
  eventRule,
  repeatEvent,
  saveEvent,
} from "@agenteschat/client/lib/calendar-form";
import { dueLabel, formatWallTime, toYmd, upperFirst } from "@agenteschat/client/lib/format";
import { assigneeNames } from "@agenteschat/client/lib/issues";
import { browserTimezone } from "@agenteschat/client/lib/routines";
import { useTranslation } from "react-i18next";
import { router } from "@/ui/navigation";
import { pickDay } from "../calendar/DayPick";
import { listedParams } from "../calendar/hooks";
import { dayOfYmd, madeKey, monthStartOf, readRange, repeatWord } from "../calendar/logic";
import { useGuestsPick } from "../calendar/useGuestsPick";
import { HALF_HOURS } from "../routines/rule";
import { Face } from "../shared/Face";
import { useDirectory, useMeId, useNow, useOrgId } from "../shared/hooks";
import { CHIP_FACE, type Made, type WriteChip, WriteFoot, type WriteParts } from "./WriteFoot";
import { eventOf } from "./write";
import { handWhole } from "./written";

/** An event, under its words: its day, its hour, who comes and how it repeats. */
export function EventWrite({ words, reading, picks, base, pick, ask, holds, onWhole, makes, onMake }: WriteParts) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orgId = useOrgId();
  const dir = useDirectory();
  const meId = useMeId();
  const action = useCalendarAction(orgId);
  const pickGuests = useGuestsPick();
  const now = new Date(useNow(60_000));
  const zone = browserTimezone() || (meId && dir.memberById.get(meId)?.timezone) || "UTC";
  const fields = eventOf(words, reading, picks, base, { zone, now });
  const { title, startDay, startTime, endTime, people } = fields;
  const rule = eventRule(fields);

  const day = dueLabel(t, locale, startDay);
  const hour = formatWallTime(locale, startTime);
  const nameOf = (one: Actor) => dir.nameOf(one);
  const names = people.length > 0 ? assigneeNames(t, people.map(nameOf)) : null;
  const [first] = people;
  const saysDay = reading.day ?? (reading.every ? JSON.stringify(reading.every) : null);
  const pickHour = async () => {
    const at = await ask({
      title: t("calendar.form.startTime"),
      value: startTime,
      options: [...new Set([...HALF_HOURS, startTime])]
        .sort()
        .map((hhmm) => ({ key: hhmm, label: formatWallTime(locale, hhmm) })),
    });
    if (at) pick({ at });
  };
  const pickRepeats = async () => {
    const repeats = await ask({
      title: t("mobile.calendar.repeats"),
      value: eventPreset(rule),
      options: eventPresets.map((key) => ({ key, label: repeatWord(t, locale, repeatEvent(rule, key)) })),
    });
    if (repeats) pick({ repeats: repeats as EventPreset });
  };
  const chips: WriteChip[] = [
    {
      key: "day",
      label: upperFirst(day, locale),
      name: t("calendar.form.startDate"),
      // Today is what one expects of it. Another day is said, wherever it came from.
      quiet: !saysDay && !picks.day && startDay === toYmd(now),
      leading: "calendar",
      told: picks.day ? null : saysDay,
      onPress: () =>
        void pickDay({ title: t("calendar.form.startDate"), value: dayOfYmd(startDay) ?? now }, ask).then((day) => {
          if (day) pick({ day });
        }),
    },
    {
      key: "at",
      label:
        reading.until && !picks.at
          ? t("mobile.calendar.timeRange", { from: hour, to: formatWallTime(locale, endTime) })
          : hour,
      name: t("calendar.form.startTime"),
      quiet: !reading.at && !picks.at && !base.at,
      leading: "clock",
      told: picks.at || !reading.at ? null : `${reading.at} ${reading.until}`,
      onPress: () => void pickHour(),
    },
    {
      key: "who",
      label: names ?? t("calendar.form.participants"),
      name: t("calendar.form.participants"),
      quiet: !names,
      leading: first ? <Face who={first} size={CHIP_FACE} live={false} /> : "members",
      told: reading.who.length > 0 ? names : null,
      onPress: () => void holds(() => pickGuests(people, (who) => pick({ who }))),
    },
    {
      key: "repeats",
      label: repeatWord(t, locale, rule),
      name: t("mobile.calendar.repeats"),
      quiet: rule.freq === "once",
      leading: "repeat",
      told: picks.repeats || !reading.every ? null : JSON.stringify(reading.every),
      onPress: () => void pickRepeats(),
    },
    {
      key: "more",
      label: t("common.more"),
      name: t("calendar.new"),
      quiet: true,
      leading: "more",
      onPress: () => onWhole(() => `/calendar/new?written=${handWhole("event", fields)}`),
    },
  ];

  const make = (): Made => {
    const { input } = saveEvent(fields, null, meId);
    const when = `${upperFirst(day, locale)}, ${hour}`;
    return {
      words: t("mobile.new.made.event"),
      sub: names ? `${when} · ${names}` : when,
      went: action.mutateAsync({ type: "create", input: { ...input, recurrence: "none" } }).then((made) => {
        const event = made as CalendarEvent;
        const { from, to } = readRange(monthStartOf(new Date(event.start)));
        return () => router.push(`/calendar/event?${listedParams(madeKey(event), from, to)}` as never);
      }),
    };
  };
  return <WriteFoot chips={chips} make={title ? make : null} makes={makes} onMake={onMake} />;
}
