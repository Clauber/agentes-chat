import { sameDay } from "@agenteschat/client/lib/calendar";
import { toYmd } from "@agenteschat/client/lib/format";
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { smooth } from "@/sky/pixel-sky";
import { CHROME_MAX_SCALE, haptics, Icon, motion, PageChip, PressScale, useReducedMotion, useTheme } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { useTransitionDone } from "@/ui/transition";
import { Pager } from "../shared/Pager";
import { DayCell, WEEK_X, WeekLetters } from "./DayCell";
import { HeadGround, HeadLine, HeadTitle } from "./HeadGround";
import { HeadLight } from "./HeadLight";
import { type HeadShape, LIGHT_AIR, laneTall, MONTH_ROWS, WEEK_ROW } from "./head-shape";
import {
  dayIndex,
  dayInWeek,
  monthStartOf,
  monthTitle,
  monthWeeks,
  type Span,
  weekDays,
  weekInMonth,
  weekOf,
} from "./logic";
import { type DayKinds, MonthGrid } from "./MonthGrid";

const CHEVRON = 20;
/** How far a finger goes up or down before it is taken for the month's, and sideways before it is the week's. */
const PULLS = 12;
/** Let go past this much of the way, or this fast (points a second), it goes on by itself. */
const HALF = 0.5;
const FLICK = 500;
/** Over how much of the way the week gives its place to the month it is in. */
const GIVES = 0.25;

/** How the head stands: the week alone, the whole month, and what is between them under a finger. */
export interface HeadProps {
  shape: HeadShape;
  /** The page's width, in whole pixels, and what is at each side of it on a large screen. */
  width: number;
  side: number;
  span: Span;
  months: readonly Date[];
  today: Date;
  now: Date;
  /** The day chosen, and the month shown while the whole of it is. */
  day: Date;
  month: Date;
  open: boolean;
  kinds: DayKinds;
  /** What the day has with no hour of its own, and how many rows it takes. */
  lane: ReactNode;
  laneRows: number;
  onDay: (day: Date) => void;
  onMonth: (month: Date) => void;
  onOpen: (open: boolean) => void;
  onToday: () => void;
}

/**
 * The calendar's head (ADR 0339), which stays while the hours go under it: the month's name with the sun or the moon
 * where the hour puts it, and the week, whose days are a touch away and whose neighbours a swipe. A touch on the name, or
 * a pull on the week, unfolds the month it is in: the week's own row stays where it is and the others come out of it, so
 * the eye never loses the day. Under the week, what the day has with no hour of its own.
 */
export const CalendarHead = memo(function CalendarHead({
  shape,
  width,
  side,
  span,
  months,
  today,
  now,
  day,
  month,
  open,
  kinds,
  lane,
  laneRows,
  onDay,
  onMonth,
  onOpen,
  onToday,
}: HeadProps) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const rowsOf = monthWeeks(month).length;
  // 0 with the week alone, 1 with the whole month.
  const k = useSharedValue(0);
  const goes = useSharedValue(0);
  const rows = useSharedValue(rowsOf);
  const week = useSharedValue(weekInMonth(day));
  const under = useSharedValue(laneTall(shape, laneRows));
  // The month is drawn: until then the week stays as it is under the finger.
  const drawn = useSharedValue(0);
  const near = useTransitionDone();
  const [asked, setAsked] = useState(false);
  const holdsMonth = near || asked || open;
  const ask = useCallback(() => setAsked(true), []);

  useEffect(() => {
    const to = open ? 1 : 0;
    if (goes.get() === to) return;
    goes.set(to);
    k.set(reduced ? to : withSpring(to, motion.settle));
  }, [open, reduced, k, goes]);
  useEffect(() => {
    rows.set(open && !reduced ? withTiming(rowsOf, { duration: motion.unfold, easing: motion.easeOut }) : rowsOf);
  }, [rowsOf, open, reduced, rows]);
  useLayoutEffect(() => week.set(weekInMonth(day)), [day, week]);
  const tall = laneTall(shape, laneRows);
  useEffect(() => {
    under.set(reduced ? tall : withTiming(tall, { duration: motion.base, easing: motion.easeOut }));
  }, [tall, reduced, under]);

  const from = useSharedValue(0);
  const pull = usePanGesture({
    activeOffsetY: [-PULLS, PULLS],
    failOffsetX: [-PULLS, PULLS],
    maxPointers: 1,
    onBegin: () => {
      "worklet";
      if (drawn.get() === 0) scheduleOnRN(ask);
    },
    onActivate: () => {
      "worklet";
      from.set(k.get());
    },
    onUpdate: (e) => {
      "worklet";
      if (drawn.get() === 0) return;
      const way = (rows.get() - 1) * WEEK_ROW;
      k.set(Math.min(1, Math.max(0, from.get() + e.translationY / way)));
    },
    onDeactivate: (e) => {
      "worklet";
      if (e.canceled && drawn.get() === 0) return;
      const way = (rows.get() - 1) * WEEK_ROW;
      const flicked = Math.abs(e.velocityY) > FLICK;
      const to = (flicked ? e.velocityY > 0 : k.get() > HALF) ? 1 : 0;
      goes.set(to);
      k.set(reduced ? to : withSpring(to, { ...motion.settle, velocity: e.velocityY / way }));
      scheduleOnRN(onOpen, to === 1);
    },
  });

  const ground = useAnimatedStyle(() => {
    const down = (rows.get() - 1) * WEEK_ROW * k.get();
    return { transform: [{ translateY: down + under.get() * (1 - k.get()) }] };
  });
  // Cut at the head's foot by two that go opposite ways, so nothing is laid out again as it moves.
  const cut = useAnimatedStyle(() => ({
    transform: [{ translateY: WEEK_ROW * (1 + (rows.get() - 1) * k.get()) - TALLEST }],
  }));
  const back = useAnimatedStyle(() => ({
    transform: [{ translateY: TALLEST - WEEK_ROW * (1 + (rows.get() - 1) * k.get()) }],
  }));
  const strip = useAnimatedStyle(() => ({ opacity: 1 - drawn.get() * smooth(0, GIVES, k.get()) }));
  const whole = useAnimatedStyle(() => ({
    opacity: smooth(0, GIVES, k.get()),
    transform: [{ translateY: -week.get() * WEEK_ROW * (1 - k.get()) }],
  }));
  const falls = useAnimatedStyle(() => ({
    opacity: 1 - smooth(0, HALF, k.get()),
    transform: [{ translateY: (rows.get() - 1) * WEEK_ROW * k.get() }],
  }));
  const turns = useAnimatedStyle(() => ({ transform: [{ rotate: `${180 * k.get()}deg` }] }));

  const at = dayIndex(span, day);
  const picked = useCallback(
    (next: Date) => {
      haptics.selection();
      onDay(next);
    },
    [onDay],
  );
  const page = useCallback(
    (index: number) => <Week span={span} week={index} today={today} day={day} kinds={kinds} onDay={picked} />,
    [span, today, day, kinds, picked],
  );
  const title = monthTitle(i18n.language, month, today);
  const away = !sameDay(day, today) || (open && month.getTime() !== monthStartOf(today).getTime());

  // Where the sun may be: from the title's end to what stands at the line's other one.
  const scale = Math.min(useFontScale(), CHROME_MAX_SCALE);
  const start = useSharedValue(0);
  const end = useSharedValue(0);
  const [chip, setChip] = useState(0);
  const right = side + width - PAGE_X - (away && chip ? chip + LIGHT_AIR : 0);
  useEffect(() => {
    end.set(end.get() === 0 || reduced ? right : withTiming(right, { duration: motion.base, easing: motion.easeOut }));
  }, [right, reduced, end]);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <HeadGround bar={shape.bar} foot={shape.foot} moves={ground} />
      <HeadLight bar={shape.bar} hour={now.getHours() + now.getMinutes() / 60} day={at} from={start} to={end} />
      <GestureDetector gesture={pull}>
        <View
          collapsable={false}
          pointerEvents="box-none"
          style={[styles.box, { height: shape.week + TALLEST, left: side, width }]}
        >
          <HeadLine shape={shape} side={0}>
            <View
              style={styles.name}
              onLayout={({ nativeEvent: { layout } }) => start.set(side + layout.x + layout.width + LIGHT_AIR)}
            >
              <PressScale
                haptic={false}
                fill={false}
                onPress={() => {
                  haptics.selection();
                  onOpen(!open);
                }}
                accessibilityRole="button"
                accessibilityLabel={title}
                accessibilityHint={t("calendar.miniMonth")}
                accessibilityState={{ expanded: open }}
                hitSlop={NAME_SLOP}
                contentStyle={styles.nameIn}
              >
                <HeadTitle>{title}</HeadTitle>
                <Animated.View style={turns}>
                  <Icon name="chev" size={CHEVRON} weight="semibold" color={colors.ink} />
                </Animated.View>
              </PressScale>
            </View>
            <View style={styles.rest} pointerEvents="none" />
            {away ? (
              <View onLayout={({ nativeEvent: { layout } }) => setChip(layout.width)}>
                <PageChip label={t("calendar.today")} onPress={onToday} />
              </View>
            ) : null}
          </HeadLine>
          <View pointerEvents="none" style={[styles.box, { top: shape.letters, height: Math.ceil(16 * scale) }]}>
            <WeekLetters />
          </View>
          <View pointerEvents="box-none" style={[styles.clip, { top: shape.week }]}>
            <Animated.View collapsable={false} pointerEvents="box-none" style={[styles.clip, cut]}>
              <Animated.View collapsable={false} pointerEvents="box-none" style={[styles.box, styles.tallest, back]}>
                <Animated.View
                  collapsable={false}
                  pointerEvents={open ? "none" : "auto"}
                  accessibilityElementsHidden={open}
                  importantForAccessibility={open ? "no-hide-descendants" : "auto"}
                  style={[styles.box, styles.week, strip]}
                >
                  <Pager
                    count={span.weeks}
                    at={weekOf(at)}
                    width={width}
                    page={page}
                    onPage={(index) => {
                      picked(dayInWeek(span, index, day, today));
                    }}
                  />
                </Animated.View>
                {holdsMonth ? (
                  <Animated.View
                    collapsable={false}
                    pointerEvents={open ? "auto" : "none"}
                    accessibilityElementsHidden={!open}
                    importantForAccessibility={open ? "auto" : "no-hide-descendants"}
                    onLayout={() => drawn.set(1)}
                    style={[styles.box, styles.tallest, whole]}
                  >
                    <MonthGrid
                      months={months}
                      month={month}
                      width={width}
                      today={today}
                      selected={day}
                      kinds={kinds}
                      onMonth={onMonth}
                      onDay={picked}
                    />
                  </Animated.View>
                ) : null}
              </Animated.View>
            </Animated.View>
          </View>
        </View>
      </GestureDetector>
      <Animated.View
        collapsable={false}
        pointerEvents={open ? "none" : "box-none"}
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? "no-hide-descendants" : "auto"}
        style={[styles.box, { top: shape.foot, left: side, width }, falls]}
      >
        {lane}
      </Animated.View>
    </View>
  );
});

const Week = memo(function Week({
  span,
  week,
  today,
  day,
  kinds,
  onDay,
}: {
  span: Span;
  week: number;
  today: Date;
  day: Date;
  kinds: DayKinds;
  onDay: (day: Date) => void;
}) {
  const days = useMemo(() => weekDays(span, week), [span, week]);
  return (
    <View style={styles.days}>
      {days.map((d) => (
        <DayCell
          key={toYmd(d)}
          day={d}
          isToday={sameDay(d, today)}
          isPast={d < today}
          chosen={sameDay(d, day)}
          kinds={kinds.get(toYmd(d))}
          onDay={onDay}
        />
      ))}
    </View>
  );
});

const TALLEST = MONTH_ROWS * WEEK_ROW;
const NAME_SLOP = { top: SPACE[1], bottom: SPACE[1], left: SPACE[2], right: SPACE[2] };

const styles = StyleSheet.create({
  box: { position: "absolute", left: 0, right: 0 },
  clip: { position: "absolute", left: 0, right: 0, height: TALLEST, overflow: "hidden" },
  tallest: { height: TALLEST },
  week: { height: WEEK_ROW },
  days: { flexDirection: "row", paddingHorizontal: WEEK_X },
  name: { flexShrink: 1 },
  nameIn: { flexDirection: "row", alignItems: "center", gap: SPACE[1] },
  rest: { flex: 1 },
});
