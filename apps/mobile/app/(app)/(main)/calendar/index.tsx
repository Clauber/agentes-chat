import { CalendarPlace } from "@/features/calendar/CalendarPlace";

/** Calendário, pushed from the menu (`?day=`: a day to open on). */
export default function CalendarRoute() {
  return <CalendarPlace first="agenda" />;
}
