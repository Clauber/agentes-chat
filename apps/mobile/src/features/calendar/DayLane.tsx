import type { CalendarProposal } from "@agenteschat/client";
import { type CalItem, clockText } from "@agenteschat/client/lib/calendar";
import { itemKind } from "@agenteschat/client/lib/calendar-kind";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { corners, PressScale, Text, TOUCH, useTheme } from "@/ui";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { weights } from "@/ui/type-scale";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import type { BlockContext } from "./EventBlock";
import { LANE_GAP, LANE_ROWS } from "./head-shape";
import { KIND_HUES } from "./kinds";
import { RECONNECT, shortDate } from "./logic";

const FACE = 24;
const RING = 20;

/** How many rows what a day has with no hour takes: the most of them, or the words for a day with nothing. */
export const laneRowsOf = (lane: readonly CalItem[], empty: boolean, next: CalItem | null) =>
  empty ? (next ? 2 : 1) : Math.min(LANE_ROWS, lane.length);

/**
 * What the day has with no hour of its own, under the week and over the hours, where it stays: what takes all of it, in
 * its color, and the tasks due, each with the box it has everywhere. More than fit are one touch away. A day with
 * nothing at all says so, with what comes next and leads there.
 */
export const DayLane = memo(function DayLane({
  lane,
  empty,
  next,
  row,
  ctx,
  onDay,
}: {
  lane: readonly CalItem[];
  /** The day holds nothing at all, hours or not. */
  empty: boolean;
  next: { item: CalItem; proposal: CalendarProposal | null } | null;
  /** How tall a row is. */
  row: number;
  ctx: BlockContext;
  onDay: (day: Date) => void;
}) {
  const side = { paddingStart: ctx.lines, paddingEnd: SCREEN_X };
  if (empty) return <Free next={next?.item ?? null} row={row} ctx={ctx} side={side} onDay={onDay} />;
  const shown = lane.slice(0, LANE_ROWS);
  const more = lane.slice(LANE_ROWS);
  return (
    <View pointerEvents="box-none" style={[styles.lane, side]}>
      {shown.map((item, i) => (
        <View key={item.key} style={[styles.row, { height: row }]} pointerEvents="box-none">
          {item.kind === "deadline" ? <Due item={item} ctx={ctx} /> : <AllDay item={item} ctx={ctx} />}
          {i === LANE_ROWS - 1 && more.length > 0 ? <Rest items={more} ctx={ctx} /> : null}
        </View>
      ))}
    </View>
  );
});

/** A task due this day: the box it has in every list, its title and who has it. */
function Due({ item, ctx }: { item: CalItem; ctx: BlockContext }) {
  const { colors } = useTheme();
  const who = item.owner;
  return (
    <PressScale
      haptic={false}
      fill={false}
      onPress={() => ctx.onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={[ctx.t("mobile.calendar.taskDue"), item.title, who ? ctx.nameOf(who) : null]
        .filter(Boolean)
        .join(", ")}
      hitSlop={SLOP}
      style={styles.gives}
      contentStyle={styles.due}
    >
      <View style={[styles.ring, { borderColor: colors.muted }]} />
      <Text variant="cardTitle" numberOfLines={1} style={styles.title}>
        {item.title}
      </Text>
      {who ? <Face who={who} size={FACE} live={false} /> : null}
    </PressScale>
  );
}

/** What takes the whole day, or runs over midnight. */
function AllDay({ item, ctx }: { item: CalItem; ctx: BlockContext }) {
  const { colors, scheme } = useTheme();
  const hue = KIND_HUES[scheme][itemKind(item)];
  const google = item.source === "google";
  return (
    <PressScale
      haptic={false}
      to={0.985}
      onPress={() => ctx.onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.key === RECONNECT ? item.title : `${item.title}, ${ctx.t("calendar.allDay")}`}
      hitSlop={SLOP}
      ripple={{ color: hue.word }}
      style={[styles.all, { backgroundColor: google ? colors.tonal : hue.tint }]}
      contentStyle={styles.allIn}
    >
      <Text variant="cardTitle" numberOfLines={1} style={[styles.title, { color: google ? colors.ink : hue.word }]}>
        {item.title}
      </Text>
    </PressScale>
  );
}

/** The ones that don't fit, in a menu. */
function Rest({ items, ctx }: { items: readonly CalItem[]; ctx: BlockContext }) {
  const { colors } = useTheme();
  const label = ctx.t("calendar.more", { count: items.length });
  return (
    <PressScale
      haptic={false}
      fill={false}
      onPress={() =>
        chooseAction(
          label,
          items.map((item) => ({ label: item.title, onPress: () => ctx.onOpen(item) })),
          ctx.t("common.cancel"),
        )
      }
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={SLOP}
      style={[styles.more, { backgroundColor: colors.tonal }]}
      contentStyle={styles.moreIn}
    >
      <Text variant="footnote" numberOfLines={1} style={styles.strong}>
        {label}
      </Text>
    </PressScale>
  );
}

/** A day with nothing: what comes after it, when anything does, and the way there. */
function Free({
  next,
  row,
  ctx,
  side,
  onDay,
}: {
  next: CalItem | null;
  row: number;
  ctx: BlockContext;
  side: { paddingStart: number; paddingEnd: number };
  onDay: (day: Date) => void;
}) {
  const { t, locale } = ctx;
  if (!next)
    return (
      <View style={[styles.free, side, { height: row }]}>
        <Text variant="cardTitle" tone="muted" numberOfLines={1} style={styles.regular}>
          {t("mobile.calendar.nothingThatDay")}
        </Text>
      </View>
    );
  const date = shortDate(locale, next.start);
  const when = next.allDay ? date : t("mobile.calendar.line", { what: date, more: clockText(locale, next.start) });
  return (
    <PressScale
      haptic={false}
      fill={false}
      onPress={() => onDay(next.start)}
      accessibilityRole="button"
      style={side}
      contentStyle={[styles.free, { height: 2 * row + LANE_GAP }]}
    >
      <Text variant="cardTitle" numberOfLines={1} style={styles.title}>
        {t("mobile.calendar.nothingThatDay")}
      </Text>
      <Text variant="footnote" tone="muted" numberOfLines={1}>
        {t("mobile.calendar.nextUp", { what: next.title, when })}
      </Text>
    </PressScale>
  );
}

const SLOP = { top: (TOUCH - 30) / 2 - LANE_GAP, bottom: (TOUCH - 30) / 2 - LANE_GAP };

const styles = StyleSheet.create({
  lane: { gap: LANE_GAP },
  row: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  gives: { flexShrink: 1 },
  due: { flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  ring: { width: RING, height: RING, borderWidth: 1.6, ...corners(7, 7, 7, 2.5) },
  title: { flexShrink: 1, fontWeight: weights.semibold, letterSpacing: -0.23 },
  regular: { fontWeight: weights.regular },
  strong: { fontWeight: weights.semibold },
  all: { flex: 1, height: "100%", ...corners(12, 12, 12, 4), borderCurve: "continuous" },
  allIn: { flex: 1, justifyContent: "center", paddingHorizontal: SPACE[3] },
  more: { borderRadius: 14, height: 28 },
  moreIn: { flex: 1, justifyContent: "center", paddingHorizontal: SPACE[3] },
  free: { justifyContent: "center", alignItems: "flex-start" },
});
