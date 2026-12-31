import { type Routine, useRoutines } from "@agenteschat/client";
import { dateFormat, formatTime } from "@agenteschat/client/lib/format";
import { zoneOf } from "@agenteschat/client/lib/routines";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { ListRow, SectionHeader } from "@/ui";
import { router } from "@/ui/navigation";
import { useRowSize } from "@/ui/RoomyPage";
import { routineHref } from "../links/logic";
import { AgentFace } from "../shared/Face";
import { useDirectory, useOrgId, useWhen } from "../shared/hooks";
import { Tile } from "../shared/parts";
import { nextRoutine, upcomingDay } from "./logic";

/** With nothing waiting on you, the next thing that is coming: a routine's next run, as a row that opens the routine. */
export function NextRoutine() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const deleting = Boolean(useOrg().org?.deletion);
  const dir = useDirectory();
  const when = useWhen();
  const { avatar } = useRowSize();
  const routines = useRoutines(orgId);
  // Being deleted, its routines' slots pass: none is next (the server says so too, once the list is read again).
  const next = useMemo(() => (deleting ? null : nextRoutine<Routine>(routines.data ?? [])), [deleting, routines.data]);
  if (!next) return null;
  const agent = dir.agentById.get(next.agentId);
  const date = next.nextRunAt ? nextRunWords(t, when.locale, next.nextRunAt, zoneOf(next)) : null;
  return (
    <>
      <SectionHeader title={t("routines.panel.nexts")} />
      <ListRow
        onPress={() => router.push(routineHref(next.id))}
        accessibilityRole="button"
        leading={
          agent ? <AgentFace agentId={agent.id} size={avatar} live={false} /> : <Tile icon="clock" size={avatar} />
        }
        title={next.name}
        sub={
          date &&
          (agent
            ? t("mobile.activityNow.next.routineOf", { agent: agent.name, when: date })
            : t("mobile.activityNow.next.routine", { when: date }))
        }
        subLines={1}
      />
    </>
  );
}

/** When the next run is: "hoje às 18:00", "amanhã às 9:00", "qua, 12 nov às 9:00". */
function nextRunWords(t: TFunction, locale: string, iso: string, timeZone: string): string {
  const day = upcomingDay(iso, new Date(), timeZone);
  const time = formatTime(locale, iso, timeZone);
  if (day !== "later") return t(`mobile.activityNow.next.${day}`, { time });
  const date = dateFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(iso));
  return t("mobile.activityNow.next.later", { day: date.replace(/\./g, ""), time });
}
