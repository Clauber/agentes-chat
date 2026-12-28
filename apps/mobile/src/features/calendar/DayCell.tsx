import type { CalKind } from "@agenteschat/client/lib/calendar-kind";
import { dateFormat } from "@agenteschat/client/lib/format";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { CHROME_MAX_SCALE, corners, PressScale, Text, useTheme, weights } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { DAY, MARK, MARK_GAP, WEEK_ROW } from "./head-shape";
import { KIND_HUES } from "./kinds";
import { whereText } from "./logic";

/** The weekday letters, Sunday first (the shared `recurrence.wd.*.short`: "D S T Q Q S S"). */
const LETTERS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
/** From the screen's side to the first day, which stands in the middle of its own seventh. */
export const WEEK_X = SPACE[3];

const NONE: readonly CalKind[] = [];

/** The line of letters over the days: a day's cell says its whole name. */
export function WeekLetters() {
  const { t } = useTranslation();
  return (
    <View style={styles.letters} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {LETTERS.map((l) => (
        <Text key={l} variant="caption" tone="muted" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.letter}>
          {t(`recurrence.wd.${l}.short`)}
        </Text>
      ))}
    </View>
  );
}

/**
 * A day of the week or of the month: its number and, under it, a mark in the color of each kind of thing it holds. The
 * chosen one stands on ink, in the corners of everything one speaks to here; today, while another is chosen, on the
 * soft plate.
 */
export const DayCell = memo(function DayCell({
  day,
  isToday,
  isPast,
  off = false,
  chosen,
  kinds = NONE,
  onDay,
}: {
  day: Date;
  isToday: boolean;
  isPast: boolean;
  /** Out of what may be picked. */
  off?: boolean;
  chosen: boolean;
  kinds?: readonly CalKind[] | undefined;
  onDay: (day: Date) => void;
}) {
  const { t, i18n } = useTranslation();
  const { colors: c, scheme } = useTheme();
  const date = dateFormat(i18n.language, { weekday: "long", day: "numeric", month: "long" }).format(day);
  const said = [isToday && t("calendar.today"), date, ...new Set(kinds.map((kind) => whereText(t, kind)))];
  const fill = chosen ? c.ink : isToday ? c.tonal : null;
  return (
    <PressScale
      haptic={false}
      fill={false}
      onPress={() => onDay(day)}
      accessibilityRole="button"
      accessibilityLabel={said.filter(Boolean).join(", ")}
      accessibilityState={{ selected: chosen, disabled: off }}
      disabled={off}
      style={styles.cell}
      contentStyle={styles.cellIn}
    >
      {/* Android can flatten a view with nothing painted: its corners go with the fill. */}
      <View style={[styles.num, fill ? [CORNERS, { backgroundColor: fill }] : null]}>
        <Text
          variant="title"
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={[styles.digits, { color: chosen ? c.bg : off ? c.faint : isPast && !isToday ? c.muted : c.ink }]}
        >
          {day.getDate()}
        </Text>
      </View>
      <View style={styles.marks}>
        {kinds.map((kind) => (
          <View key={kind} style={[styles.mark, { backgroundColor: HUE(scheme, kind) }]} />
        ))}
      </View>
    </PressScale>
  );
});

const HUE = (scheme: "light" | "dark", kind: CalKind) => KIND_HUES[scheme][kind].tone;
const CORNERS = corners(13, 13, 13, 4);

const styles = StyleSheet.create({
  letters: { flexDirection: "row", paddingHorizontal: WEEK_X },
  letter: { flex: 1, textAlign: "center", fontWeight: weights.medium },
  cell: { flex: 1 },
  cellIn: { alignItems: "center", gap: SPACE[1], height: WEEK_ROW },
  num: { width: DAY, height: DAY, alignItems: "center", justifyContent: "center" },
  // In the middle of its plate on Android too: no font padding under the digits.
  digits: { fontVariant: ["tabular-nums"], includeFontPadding: false, textAlignVertical: "center" },
  marks: { flexDirection: "row", gap: MARK_GAP, height: MARK },
  mark: { width: MARK, height: MARK, borderRadius: 1.5 },
});
