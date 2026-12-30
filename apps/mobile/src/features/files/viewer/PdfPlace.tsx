import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import {
  CHROME_MAX_SCALE,
  DOCK,
  type DockShape,
  EdgeGrip,
  haptics,
  PressScale,
  SOFT_BUTTON,
  Text,
  TOUCH,
  useTheme,
} from "@/ui";
import { flat } from "@/ui/flat";
import { SPACE } from "@/ui/rhythm";
import { useLatest } from "../../shared/parts";
import { KNOB, knobAt, trackAt } from "../video-controls";
import { flips, type PdfCamera, pageRead, shows } from "./pdf-camera";

/**
 * Which page of a PDF one is on ("3 / 12"), at the end of the glass at its foot (ADR 0339). Pressed, the glass becomes
 * the way through all of them (`pagesShape`), and pressed there, the glass it was. `onPress`: null where it is always
 * that way.
 */
export function PdfPlace({
  index,
  count,
  open,
  onPress,
}: {
  index: number;
  count: number;
  open: boolean;
  onPress: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const words = (page: number) => t("mobile.files.place", { index: page, count });
  const said = t("mobile.files.talk.pdfPage", { page: index + 1, count });
  const number = (
    <View>
      {/* As wide as it gets, so nothing beside it moves as the pages go by. */}
      <Text variant="footnote" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={[styles.number, styles.widest]}>
        {words(count)}
      </Text>
      <View style={styles.now}>
        <Text variant="footnote" tone="ink2" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.number}>
          {words(index + 1)}
        </Text>
      </View>
    </View>
  );
  const pill = [styles.pill, { backgroundColor: colors.tonal }];
  if (!onPress)
    return (
      <View accessible accessibilityLabel={said} style={[pill, styles.pillIn]}>
        {number}
      </View>
    );
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityState={{ expanded: open }}
      hitSlop={{ top: SLOP, bottom: SLOP, right: SPACE[2] }}
      style={pill}
      contentStyle={styles.pillIn}
    >
      {number}
    </PressScale>
  );
}

/** The glass as the way through a PDF's pages. */
export const pagesShape = (content: DockShape["content"]): DockShape => ({
  key: "pages",
  height: DOCK.height,
  content,
});

/** The knob grows a little under the finger. */
const GRIP = { duration: 120 };
/** It goes to the page the fingers brought in, where they moved the pages themselves. */
const GOES = { duration: 160 };
const RAIL = 4;

/**
 * All of a PDF's pages along one line, the last at its end: a finger on it goes through them as it moves, and a tap
 * goes to one. `children`: the number, at the line's end.
 */
export function PdfScrub({
  camera,
  index,
  count,
  children,
}: {
  camera: PdfCamera;
  index: number;
  count: number;
  children: DockShape["content"];
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const last = Math.max(1, count - 1);
  const track = useSharedValue(0);
  const held = useSharedValue(false);
  const grip = useSharedValue(0);
  /** Where the knob is, 0 to 1. */
  const at = useSharedValue(index / last);
  const on = useSharedValue(index);
  const passes = useLatest(() => haptics.selection());
  useAnimatedReaction(
    () => (held.get() ? null : pageRead(camera)),
    (page, was) => {
      if (page === null || page === was) return;
      on.set(page);
      at.set(withTiming(page / last, GOES));
    },
    [camera, last, held, on, at],
  );
  const goes = (x: number) => {
    "worklet";
    const share = trackAt(x, track.get(), KNOB);
    at.set(share);
    const page = Math.round(share * last);
    if (page === on.get()) return;
    on.set(page);
    flips(camera, page);
    scheduleOnRN(passes);
  };
  const pan = usePanGesture({
    activeOffsetX: [-4, 4],
    failOffsetY: [-12, 12],
    maxPointers: 1,
    onActivate: (e) => {
      "worklet";
      held.set(true);
      grip.set(withTiming(1, GRIP));
      goes(e.x);
    },
    onUpdate: (e) => {
      "worklet";
      goes(e.x);
    },
    onFinalize: () => {
      "worklet";
      held.set(false);
      grip.set(withTiming(0, GRIP));
    },
  });
  const tap = useTapGesture({
    onDeactivate: (e) => {
      "worklet";
      if (!e.canceled) goes(e.x);
    },
  });
  const gesture = useExclusiveGestures(pan, tap);
  const fill = useAnimatedStyle(() => {
    const width = track.get();
    const x = knobAt(at.get(), width, KNOB) + KNOB / 2;
    return { transform: [{ translateX: (x - width) / 2 }, { scaleX: width > 0 ? Math.min(1, x / width) : 0 }] };
  }, [track, at]);
  const knob = useAnimatedStyle(
    () => ({ transform: [{ translateX: knobAt(at.get(), track.get(), KNOB) }, ...flat(1 + 0.3 * grip.get())] }),
    [at, track, grip],
  );
  const steps = (by: number) => {
    const to = index + by;
    if (to >= 0 && to < count) scheduleOnUI(shows, camera, to, null);
  };
  return (
    <View style={styles.scrub}>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          onLayout={(e) => track.set(e.nativeEvent.layout.width)}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t("palette.goTo")}
          accessibilityValue={{ text: t("mobile.files.talk.pdfPage", { page: index + 1, count }) }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => steps(e.nativeEvent.actionName === "increment" ? 1 : -1)}
          style={styles.track}
        >
          <View style={[styles.rail, { backgroundColor: colors.outline }]} />
          <Animated.View style={[styles.rail, { backgroundColor: colors.ink }, fill]} />
          <Animated.View style={[styles.knob, { backgroundColor: colors.ink }, knob]}>
            <EdgeGrip reach={SPACE[4]} />
          </Animated.View>
        </View>
      </GestureDetector>
      {children}
    </View>
  );
}

const SLOP = (TOUCH - SOFT_BUTTON) / 2;

const styles = StyleSheet.create({
  // As the conversation's count beside it (`AskRests`).
  pill: { height: SOFT_BUTTON, borderRadius: SOFT_BUTTON / 2 },
  pillIn: { justifyContent: "center", paddingHorizontal: SPACE[3] },
  number: { fontVariant: ["tabular-nums"] },
  widest: { opacity: 0 },
  now: { ...StyleSheet.absoluteFill, alignItems: "center" },
  scrub: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingStart: SPACE[4],
    paddingEnd: SPACE[2],
  },
  track: { flex: 1, height: DOCK.height },
  rail: {
    position: "absolute",
    left: 0,
    right: 0,
    top: (DOCK.height - RAIL) / 2,
    height: RAIL,
    borderRadius: RAIL / 2,
  },
  knob: {
    position: "absolute",
    left: 0,
    top: (DOCK.height - KNOB) / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
  },
});
