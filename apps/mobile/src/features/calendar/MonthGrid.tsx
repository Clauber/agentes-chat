import { sameDay } from "@agenteschat/client/lib/calendar";
import type { CalKind } from "@agenteschat/client/lib/calendar-kind";
import { toYmd } from "@agenteschat/client/lib/format";
import { memo, useCallback } from "react";
import { StyleSheet, View } from "react-native";
import { Pager } from "../shared/Pager";
import { DayCell, WEEK_X } from "./DayCell";
import { WEEK_ROW } from "./head-shape";
import { monthWeeks } from "./logic";

/** What each day holds, by `YYYY-MM-DD` (`dayKinds`). */
export type DayKinds = ReadonlyMap<string, readonly CalKind[]>;

interface DayBounds {
  min?: Date | undefined;
  max?: Date | undefined;
}

/** How tall a month stands, by the weeks it takes. */
export const monthHeight = (month: Date) => monthWeeks(month).length * WEEK_ROW;

/**
 * The months, one page each, in the week's own cells: only the month's days, the rest blank, the ones behind today
 * faded. A swipe pages to the next or the last month. As tall as what it stands in: `monthHeight` says how much the
 * shown one takes.
 */
export function MonthGrid({
  months,
  month,
  width,
  today,
  selected,
  kinds,
  bounds,
  onMonth,
  onDay,
}: {
  /** Every month the grid pages through, oldest first (`pagerMonths`). */
  months: readonly Date[];
  /** The month shown: a change from outside (an arrow) pages the grid to it. */
  month: Date;
  /** From `pageWidth`. */
  width: number;
  today: Date;
  selected: Date;
  kinds: DayKinds;
  /** The first and the last day that can be picked (stable); the others are faint. */
  bounds?: DayBounds | undefined;
  onMonth: (month: Date) => void;
  /** A day picked (stable). */
  onDay: (day: Date) => void;
}) {
  const at = Math.max(
    0,
    months.findIndex((m) => m.getTime() === month.getTime()),
  );
  const page = useCallback(
    (index: number) => {
      const shown = months[index];
      return shown ? (
        <MonthPage month={shown} today={today} selected={selected} kinds={kinds} bounds={bounds} onDay={onDay} />
      ) : null;
    },
    [months, today, selected, kinds, bounds, onDay],
  );
  return (
    <Pager
      count={months.length}
      at={at}
      width={width}
      page={page}
      onPage={(index) => {
        const next = months[index];
        if (next) onMonth(next);
      }}
    />
  );
}

const MonthPage = memo(function MonthPage({
  month,
  today,
  selected,
  kinds,
  bounds,
  onDay,
}: {
  month: Date;
  today: Date;
  selected: Date;
  kinds: DayKinds;
  bounds?: DayBounds | undefined;
  onDay: (day: Date) => void;
}) {
  return (
    <View style={styles.page}>
      {monthWeeks(month).map((week) => (
        <View key={toYmd(week.find(Boolean) ?? month)} style={styles.week}>
          {week.map((d, i) =>
            d ? (
              <DayCell
                key={toYmd(d)}
                day={d}
                isToday={sameDay(d, today)}
                chosen={sameDay(d, selected)}
                isPast={d < today}
                off={Boolean(
                  (bounds?.min && toYmd(d) < toYmd(bounds.min)) || (bounds?.max && toYmd(d) > toYmd(bounds.max)),
                )}
                kinds={kinds.get(toYmd(d))}
                onDay={onDay}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: a blank cell's place in its week
              <View key={`blank-${i}`} style={styles.blank} />
            ),
          )}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  page: { paddingHorizontal: WEEK_X },
  week: { flexDirection: "row", height: WEEK_ROW },
  blank: { flex: 1 },
});
