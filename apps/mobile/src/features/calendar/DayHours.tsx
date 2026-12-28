import { hourLabel, minutesOfDay, sameDay } from "@agenteschat/client/lib/calendar";
import { LinearGradient } from "expo-linear-gradient";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PixelRatio,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { SkyLightPicture } from "@/sky/PixelSky";
import {
  CHROME_MAX_SCALE,
  haptics,
  motion,
  Pressable,
  Text,
  usePulse,
  useReducedMotion,
  useTheme,
  weights,
} from "@/ui";
import { withAlpha } from "@/ui/palette";
import { corners } from "@/ui/radius";
import { SCREEN_X } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { Pager } from "../shared/Pager";
import { useLatest } from "../shared/parts";
import { type BlockContext, EventBlock } from "./EventBlock";
import { CLOSE, type HoursShape, SUN_CELL, SUN_UP } from "./hours-shape";
import { type DayBlock, dayAt, dayIndex, inSight, nowText, opensAt, type Span } from "./logic";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
/** The number's line, whose middle stands on the hour's. */
const NUMBER = 18;
/** A day chosen from afar comes from this far at its side. */
const COMES_FROM = 44;
/** Where a hold on an empty hour starts the event it makes: on the half hour under the finger. */
const HALF_HOUR = 30;
/** What is shown while a day's things aren't known: when each starts, in hours from the first, and how long it takes. */
const BONES = [
  { at: 0, long: 1 },
  { at: 1.5, long: 0.6 },
  { at: 3, long: 1.4 },
] as const;

export interface DayHoursProps {
  /** Across it, and how tall an hour is. */
  shape: HoursShape;
  hour: number;
  /** Where midnight stands in what scrolls, and the room the glass takes at its foot. */
  midnight: number;
  foot: number;
  width: number;
  span: Span;
  day: Date;
  today: Date;
  now: Date;
  /** What a day holds on its hours; null while that isn't known. */
  blocksOf: (index: number) => DayBlock[] | null;
  ctx: BlockContext;
  /** Counts up each time today is asked for: the hours go back to now. */
  asked: number;
  onDay: (day: Date) => void;
  /** An event made where a finger stayed on an empty hour; null for who makes none. */
  onNew: ((day: Date, minutes: number) => void) | null;
}

/**
 * The chosen day on its hours, under the calendar's head: every hour of it, what it holds on them, and the line of now
 * across today's. A swipe goes to the next day, the hours staying where they are unless nothing of that day shows there.
 */
export const DayHours = memo(function DayHours({
  shape,
  hour,
  midnight,
  foot,
  width,
  span,
  day,
  today,
  now,
  blocksOf,
  ctx,
  asked,
  onDay,
  onNew,
}: DayHoursProps) {
  const reduced = useReducedMotion();
  const at = dayIndex(span, day);
  const isToday = sameDay(day, today);
  const blocks = blocksOf(at);
  const scroll = useRef<ScrollViewInstance>(null);
  const yOf = (minutes: number) => (minutes / 60) * hour;
  const [first] = useState(() => ({ x: 0, y: yOf(opensAt(blocks ?? [], hour, isToday ? now : null)) }));
  const stands = useRef(first.y);
  const screen = useRef(0);
  const rests = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    stands.current = nativeEvent.contentOffset.y;
  };
  const to = useLatest((minutes: number) => {
    const y = Math.min(yOf(minutes), Math.max(0, midnight + yOf(24 * 60) + foot - screen.current));
    stands.current = y;
    scroll.current?.scrollTo({ y, animated: !reduced });
  });

  // Another day: the hours stay where they are, unless what it holds is all somewhere else.
  const known = blocks !== null;
  const seen = useRef<number | null>(isToday ? at : null);
  useEffect(() => {
    if (!known || seen.current === at) return;
    seen.current = at;
    const here = blocksOf(at) ?? [];
    const from = stands.current;
    if (here.length > 0 && !inSight(here, from, from + screen.current - midnight - foot)) to(opensAt(here, hour, null));
  }, [at, known, blocksOf, hour, midnight, foot, to]);
  const calls = useRef(asked);
  useEffect(() => {
    if (calls.current === asked) return;
    calls.current = asked;
    seen.current = dayIndex(span, now);
    to(opensAt([], hour, now));
  }, [asked, span, now, hour, to]);

  // A day chosen from afar isn't beside this one: it comes in from its side.
  const was = useRef(at);
  const come = useSharedValue(0);
  useEffect(() => {
    const way = at - was.current;
    was.current = at;
    if (Math.abs(way) < 2 || reduced) return;
    come.set(Math.sign(way));
    come.set(withTiming(0, { duration: motion.unfold, easing: motion.easeOut }));
  }, [at, reduced, come]);
  const comes = useAnimatedStyle(() => ({
    opacity: 1 - Math.abs(come.get()),
    transform: [{ translateX: COMES_FROM * come.get() }],
  }));

  const nowAt = minutesOfDay(now);
  const page = useCallback(
    (index: number) => (
      <DayPage
        index={index}
        span={span}
        width={width}
        shape={shape}
        hour={hour}
        blocks={blocksOf(index)}
        now={sameDay(dayAt(span, index), today) ? nowAt : null}
        ctx={ctx}
        onNew={onNew}
      />
    ),
    [span, width, shape, hour, blocksOf, today, nowAt, ctx, onNew],
  );
  return (
    <ScrollView
      ref={scroll}
      contentOffset={first}
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={SCROLL_BARS}
      onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        screen.current = layout.height;
      }}
      onScrollEndDrag={rests}
      onMomentumScrollEnd={rests}
      style={styles.fill}
      contentContainerStyle={{ height: midnight + yOf(24 * 60) + foot }}
    >
      <Lines shape={shape} hour={hour} top={midnight} />
      <Animated.View collapsable={false} style={[styles.days, { top: midnight, height: yOf(24 * 60) }, comes]}>
        <Pager
          count={span.days}
          at={at}
          width={width}
          page={page}
          onPage={(index) => {
            haptics.selection();
            onDay(dayAt(span, index));
          }}
        />
      </Animated.View>
      <Numbers shape={shape} hour={hour} top={midnight} now={isToday ? now : null} />
    </ScrollView>
  );
});

/** The hours' lines, still while the days go by over them. */
const Lines = memo(function Lines({ shape, hour, top }: { shape: HoursShape; hour: number; top: number }) {
  const { colors } = useTheme();
  return HOURS.map((h) => (
    <View
      key={h}
      pointerEvents="none"
      style={[styles.line, { top: top + h * hour, left: shape.lines, backgroundColor: colors.line }]}
    />
  ));
});

/**
 * The hours' numbers, in a column of the page's own color which the days go under, and now's among them with its sun
 * while today is the day shown.
 */
const Numbers = memo(function Numbers({
  shape,
  hour,
  top,
  now,
}: {
  shape: HoursShape;
  hour: number;
  top: number;
  now: Date | null;
}) {
  const { i18n } = useTranslation();
  const { colors, reducedMotion } = useTheme();
  const shown = useSharedValue(now ? 1 : 0);
  // Where now was last: its mark stays there while it goes.
  const last = useRef(now);
  if (now) last.current = now;
  useEffect(() => {
    const to = now ? 1 : 0;
    shown.set(reducedMotion ? to : withTiming(to, { duration: motion.fast, easing: motion.easeOut }));
  }, [now, reducedMotion, shown]);
  const look = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const y = last.current ? (minutesOfDay(last.current) / 60) * hour : 0;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.numbers, { top: top - NUMBER, width: shape.lines, height: 24 * hour + NUMBER }]}
    >
      <View style={[styles.column, { width: shape.hours, backgroundColor: colors.bg }]} />
      <LinearGradient
        colors={[colors.bg, withAlpha(colors.bg, 0)]}
        start={LEFT}
        end={RIGHT}
        style={[styles.column, { left: shape.hours, width: shape.lines - shape.hours }]}
      />
      {HOURS.map((h) =>
        now && Math.abs(h * hour - y) < CLOSE ? null : (
          <Text
            key={h}
            variant="caption"
            tone="muted"
            numberOfLines={1}
            maxFontSizeMultiplier={CHROME_MAX_SCALE}
            style={[styles.number, { top: NUMBER / 2 + h * hour, width: shape.hours }]}
          >
            {hourLabel(i18n.language, h)}
          </Text>
        ),
      )}
      {last.current ? (
        <Animated.View style={[styles.now, { top: NUMBER + y }, look]}>
          <Text
            variant="caption"
            numberOfLines={1}
            maxFontSizeMultiplier={CHROME_MAX_SCALE}
            style={[styles.number, styles.nowNumber, { width: shape.hours }]}
          >
            {nowText(i18n.language, last.current)}
          </Text>
          <View style={[styles.sun, { left: shape.sun }]}>
            <SkyLightPicture name="sun" cell={CELL} />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
});

/** One day: what it holds, each thing on its hours, and now's line across it when it is today. */
const DayPage = memo(function DayPage({
  index,
  span,
  width,
  shape,
  hour,
  blocks,
  now,
  ctx,
  onNew,
}: {
  index: number;
  span: Span;
  width: number;
  shape: HoursShape;
  hour: number;
  blocks: DayBlock[] | null;
  /** In minutes from midnight; null on any day but today. */
  now: number | null;
  ctx: BlockContext;
  onNew: DayHoursProps["onNew"];
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const y = now === null ? 0 : (now / 60) * hour;
  return (
    <View style={styles.fill}>
      {onNew ? (
        // A finger that stays on an empty hour. The bar's button makes one for who can't.
        <Pressable
          onLongPress={({ nativeEvent }) => {
            const minutes = Math.floor(((nativeEvent.locationY / hour) * 60) / HALF_HOUR) * HALF_HOUR;
            haptics.medium();
            onNew(dayAt(span, index), Math.min(24 * 60 - HALF_HOUR, Math.max(0, minutes)));
          }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {blocks === null ? (
        <Bones
          hour={hour}
          from={now === null ? 9 : Math.floor(now / 60)}
          left={shape.lines}
          label={t("common.loading")}
        />
      ) : (
        blocks.map((block) => <EventBlock key={block.item.key} block={block} width={width} ctx={ctx} />)
      )}
      {now === null ? null : (
        <View
          pointerEvents="none"
          style={[styles.nowLine, { top: y - NOW_TALL / 2, left: shape.now, backgroundColor: colors.ink }]}
        />
      )}
    </View>
  );
});

/** What stands for a day's things until they are known: their own shape, breathing. */
function Bones({ hour, from, left, label }: { hour: number; from: number; left: number; label: string }) {
  const { colors } = useTheme();
  const pulse = usePulse();
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={[StyleSheet.absoluteFill, { left, right: SCREEN_X }, pulse]}
      pointerEvents="none"
    >
      {BONES.map((bone) => (
        <View
          key={bone.at}
          style={[
            styles.bone,
            { top: (from + bone.at) * hour + 1, height: bone.long * hour - 3, backgroundColor: colors.tonal },
          ]}
        />
      ))}
    </Animated.View>
  );
}

const NOW_TALL = 1.5;
/** Whole pixels, so each of its cells is as large as the next. */
const CELL = PixelRatio.roundToNearestPixel(SUN_CELL);
const LEFT = { x: 0, y: 0 };
const RIGHT = { x: 1, y: 0 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  days: { position: "absolute", left: 0, right: 0 },
  line: { position: "absolute", right: 0, height: StyleSheet.hairlineWidth },
  numbers: { position: "absolute", left: 0 },
  column: { position: "absolute", left: 0, top: 0, bottom: 0 },
  number: {
    position: "absolute",
    left: 0,
    lineHeight: NUMBER,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
  },
  now: { position: "absolute", left: 0, right: 0 },
  nowNumber: { top: -NUMBER / 2, fontWeight: weights.bold },
  sun: { position: "absolute", top: -SUN_UP },
  nowLine: { position: "absolute", right: 0, height: NOW_TALL },
  bone: { position: "absolute", left: 0, right: 0, ...corners(16, 16, 16, 5) },
});
