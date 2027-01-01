import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, type PanGestureConfig, usePanGesture } from "react-native-gesture-handler";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { EdgeGrip } from "@/ui/EdgeGrip";
import { haptics } from "@/ui/haptics";
import { withAlpha } from "@/ui/palette";
import { holdFrom } from "@/ui/swipe";
import { useTheme } from "@/ui/theme";
import { somethingHeld } from "../shared/hold-screen";
import { landsAt, type Parted } from "./logic";
import { hiddenToReaders } from "./Over";
import { columns } from "./store";
import { MOVES, type Stand } from "./useStand";

/** What a finger finds of it: the line from top to bottom, and around its bar much more. */
const LINE = 12;
const GRIP = { width: 32, height: 120 } as const;
const BAR = { width: 5, height: 46, held: 64, ring: 3 } as const;
/** At the window's edge, with the list away, the bar stands this far in. */
const BAR_IN = 8;
/** How far a finger goes sideways before it holds the line, and up or down before it can't. */
const HOLDS_AT = 5;
/** It is there once the page has slid in. */
const COMES = FadeIn.delay(380).duration(180);
const HOLDS = { duration: 160 } as const;
/** How much further a flick takes it: its speed for that many seconds. */
const CARRIES = 0.12;
/** What a screen reader's step makes the list wider or narrower by. */
const STEP = 32;

/**
 * The line between the list and the page beside it (ADR 0212), the person's to drag: the list goes with the finger, as
 * wide as it is let go of, put away under the page towards the window's side, or the page closed towards the other, where
 * one that holds something not saved goes back to its place and asks first. A tap on its bar puts the list away and
 * brings it back. The page goes along as wide as it was, and is laid out again once, where it is let go of.
 */
export function Divider({
  shape,
  start,
  column,
  stand,
  covered,
  onClose,
}: {
  shape: Parted;
  /** Where the page starts; 0: the list is away. */
  start: number;
  /** How wide the list is beside it. */
  column: number;
  stand: Stand;
  /** Something takes the whole window over it. */
  covered: boolean;
  /** The page is to close: it is out of sight, or still in its place to be asked about. */
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors, reducedMotion } = useTheme();
  const { width } = useWindowDimensions();
  const { edge, end, at, takes, lands, there, drops } = stand;
  const away = start === 0;
  const rest = shape.kind === "parts" ? width : column;
  const down = useSharedValue(0);
  const from = useSharedValue(0);
  const held = useSharedValue(0);
  // What letting go there comes to, told under the finger as it changes: the page closed, the list away, a column.
  const comes = useSharedValue(1);
  /** Something not saved would go with the page. */
  const asks = useSharedValue(false);
  const grabs = useCallback(() => {
    asks.set(somethingHeld());
    takes();
  }, [asks, takes]);
  useEffect(() => drops, [drops]);

  const drag = usePanGesture(
    useMemo((): PanGestureConfig => {
      const { kind, least, most } = shape;
      return {
        activeOffsetX: [-HOLDS_AT, HOLDS_AT],
        failOffsetY: [-4 * HOLDS_AT, 4 * HOLDS_AT],
        onBegin: (e) => {
          "worklet";
          down.set(e.absoluteX);
        },
        onActivate: (e) => {
          "worklet";
          from.set(holdFrom(edge.get(), e.absoluteX - down.get(), e.translationX, HOLDS_AT));
          comes.set(away ? 0 : 1);
          held.set(withTiming(1, HOLDS));
          scheduleOnRN(grabs);
        },
        onUpdate: (e) => {
          "worklet";
          const x = Math.max(0, Math.min(width, from.get() + e.translationX));
          edge.set(x);
          end.set(kind === "beside" ? Math.min(most, x) : x);
          at.set(x);
          const to = landsAt({ least, most }, width, x);
          const now = to === null ? -1 : Math.min(1, to);
          if (now === comes.get()) return;
          comes.set(now);
          scheduleOnRN(haptics.selection);
        },
        onDeactivate: (e) => {
          "worklet";
          held.set(withTiming(0, HOLDS));
          const left = e.canceled ? start : landsAt({ least, most }, width, edge.get() + CARRIES * e.velocityX);
          const stays = left === null && asks.get();
          const to = stays ? start : left;
          // Told first: where they end up is known before they are there.
          scheduleOnRN(lands, to);
          if (stays) scheduleOnRN(onClose);
          edge.set(withTiming(to ?? width, MOVES));
          end.set(
            to === 0
              ? withTiming(0, MOVES, () => {
                  "worklet";
                  end.set(rest);
                })
              : withTiming(to ?? rest, MOVES),
          );
          at.set(
            withTiming(to ?? width, MOVES, (done) => {
              "worklet";
              // Taken again on its way, it gets where the finger leaves it.
              if (!done) return;
              scheduleOnRN(there);
              if (to === null) scheduleOnRN(onClose);
            }),
          );
        },
      };
    }, [shape, width, start, away, rest, edge, end, at, down, from, held, comes, asks, grabs, lands, there, onClose]),
  );
  // Where it is, never a transform: that one is drawn ahead of where the two beside it are laid out.
  const stands = useAnimatedStyle(() => ({ left: Math.max(0, edge.get() - GRIP.width / 2) }));
  const bar = useAnimatedStyle(() => {
    const x = edge.get();
    const now = held.get();
    return {
      transform: [
        { translateX: Math.max(BAR_IN, x) - Math.max(0, x - GRIP.width / 2) - BAR.width / 2 - BAR.ring },
        { scaleY: 1 + (BAR.held / BAR.height - 1) * now },
      ],
    };
  });
  const lit = useAnimatedStyle(() => ({ opacity: held.get() }));

  const keep = (size: number) => columns.keep({ size: Math.max(shape.least, Math.min(shape.most, size)), away: false });
  const toggle = () => {
    haptics.light();
    columns.keep({ away: !away });
  };
  const turn = t(away ? "mobile.columns.show" : "mobile.columns.hide");
  return (
    <Animated.View
      entering={reducedMotion ? undefined : COMES}
      pointerEvents="box-none"
      style={[styles.grip, stands]}
      {...hiddenToReaders(covered)}
    >
      <GestureDetector gesture={drag}>
        <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <View collapsable={false} style={styles.line} />
          <Pressable
            style={styles.around}
            onPress={toggle}
            accessibilityRole="adjustable"
            accessibilityLabel={t("mobile.columns.width")}
            accessibilityValue={{ min: shape.least, max: shape.most, now: away ? 0 : column }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }, { name: "activate", label: turn }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (actionName === "activate") toggle();
              else if (actionName === "increment") keep(away ? column : column + STEP);
              else if (column > shape.least) keep(column - STEP);
              else columns.keep({ away: true });
            }}
          >
            <Animated.View style={[styles.bar, { backgroundColor: colors.bg }, bar]}>
              <View style={[styles.ink, { backgroundColor: withAlpha(colors.ink, 0.24) }]} />
              <Animated.View style={[styles.ink, { backgroundColor: colors.ink }, lit]} />
            </Animated.View>
            <EdgeGrip />
          </Pressable>
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  grip: { position: "absolute", top: 0, bottom: 0, width: GRIP.width },
  line: { position: "absolute", top: 0, bottom: 0, left: (GRIP.width - LINE) / 2, width: LINE },
  around: { position: "absolute", top: "50%", left: 0, right: 0, height: GRIP.height, marginTop: -GRIP.height / 2 },
  // A ring of the page's own color parts it from the line it stands on.
  bar: {
    position: "absolute",
    left: 0,
    top: (GRIP.height - BAR.height) / 2 - BAR.ring,
    width: BAR.width + 2 * BAR.ring,
    height: BAR.height + 2 * BAR.ring,
    borderRadius: BAR.width / 2 + BAR.ring,
  },
  ink: {
    position: "absolute",
    top: BAR.ring,
    bottom: BAR.ring,
    left: BAR.ring,
    right: BAR.ring,
    borderRadius: BAR.width / 2,
  },
});
