import { toYmd } from "@agenteschat/client/lib/format";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { IconButton, SHEET_X, SheetTitle, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { pageWidth } from "../shared/Pager";
import { pickOne } from "../shared/PickerSheet";
import { WeekLetters } from "./DayCell";
import { MONTH_ROWS, WEEK_ROW } from "./head-shape";
import { addMonths, monthStartOf, monthTitle, pagerMonths } from "./logic";
import { MonthGrid } from "./MonthGrid";

const NONE: ReadonlyMap<string, never[]> = new Map();

/**
 * Any day, picked on a month's grid, inside a sheet: an event's dates, a reminder's day. The arrows page the months a
 * swipe does. `min` and `max`: the first and last day that may be picked. The grid keeps the room of the longest month,
 * so nothing moves as they go by.
 */
export function DayPick({
  title,
  value,
  min,
  max,
  onPick,
}: {
  title: string;
  value: Date;
  min?: Date | undefined;
  max?: Date | undefined;
  onPick: (day: Date) => void;
}) {
  const { t, i18n } = useTranslation();
  const [today] = useState(() => new Date());
  const [month, setMonth] = useState(() => monthStartOf(value));
  // Centred on the day it opens on, so a day years away pages like one of this month.
  const [months] = useState(() =>
    pagerMonths(value).filter((m) => (!min || m >= monthStartOf(min)) && (!max || m <= monthStartOf(max))),
  );
  const bounds = useMemo(() => ({ min, max }), [min, max]);
  const at = months.findIndex((m) => m.getTime() === month.getTime());
  const page = useCallback((by: number) => setMonth((m) => addMonths(m, by)), []);
  const [width, setWidth] = useState(0);
  return (
    <>
      <SheetTitle title={title} />
      <View>
        <View style={styles.head}>
          <Text variant="title3" accessibilityLiveRegion="polite" style={styles.month}>
            {monthTitle(i18n.language, month, today)}
          </Text>
          <IconButton icon="back" label={t("common.previousMonth")} disabled={at <= 0} onPress={() => page(-1)} />
          <IconButton
            icon="right"
            label={t("common.nextMonth")}
            disabled={at >= months.length - 1}
            onPress={() => page(1)}
          />
        </View>
        <View style={styles.grid} onLayout={({ nativeEvent: { layout } }) => setWidth(pageWidth(layout.width))}>
          <WeekLetters />
          <View style={styles.months}>
            {width > 0 ? (
              <MonthGrid
                months={months}
                month={month}
                width={width}
                today={today}
                selected={value}
                kinds={NONE}
                bounds={bounds}
                onMonth={setMonth}
                onDay={onPick}
              />
            ) : null}
          </View>
        </View>
      </View>
    </>
  );
}

/** Any day, asked as the app's other choices are (`pickOne`): `YYYY-MM-DD`, or null when it is closed. */
export const pickDay = (
  { title, value, min, max }: { title: string; value: Date; min?: Date | undefined; max?: Date | undefined },
  ask = pickOne,
): Promise<string | null> =>
  ask({
    title,
    options: [],
    draw: (pick) => <DayPick title={title} value={value} min={min} max={max} onPick={(day) => pick(toYmd(day))} />,
  });

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", marginBottom: SPACE[1] },
  month: { flex: 1 },
  // From edge to edge of the sheet, so the first day's number stands under its title.
  grid: { marginHorizontal: -SHEET_X },
  months: { height: MONTH_ROWS * WEEK_ROW, marginTop: SPACE[1] },
});
