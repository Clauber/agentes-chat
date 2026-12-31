import { EventTray } from "@/features/calendar/EventTray";

/** One event over its calendar (`?key=` its item, `?from=` and `?to=` the range the calendar read). */
export default function CalendarEventRoute() {
  return <EventTray />;
}
