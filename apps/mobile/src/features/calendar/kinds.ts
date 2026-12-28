import type { CalKind } from "@agenteschat/client/lib/calendar-kind";
import { HUES, type Hue, type HueTones, type Scheme } from "@/ui/palette";

/** The color each kind of thing has on the calendar, in its marks and on its blocks. */
const HUE: Record<CalKind, Hue> = {
  call: "sky",
  meet: "green",
  teams: "indigo",
  event: "violet",
  reminder: "amber",
  task: "rose",
};

const tonesIn = (scheme: Scheme) =>
  Object.fromEntries(Object.entries(HUE).map(([kind, hue]) => [kind, HUES[scheme][hue]])) as Record<CalKind, HueTones>;

export const KIND_HUES: Record<Scheme, Record<CalKind, HueTones>> = { light: tonesIn("light"), dark: tonesIn("dark") };
