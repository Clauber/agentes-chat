import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Text as RNText, StyleSheet, type TextInstance, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Count } from "./Count";
import type { FiltersProps } from "./Filters";
import { haptics } from "./haptics";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";
import { TOUCH } from "./rhythm";
import { systemText } from "./Text";
import { useFontScale } from "./text-scale";
import { useTheme } from "./theme";
import { CHROME_MAX_SCALE, stackSegmentCounts, weights } from "./type-scale";

export type SegmentedProps = FiltersProps & {
  /**
   * As wide as its box, the segments sharing it evenly (a screen's views, as the tasks' List · Board), or each as wide
   * as its words where an even part is too narrow for one of them. `fit`: always so (a form's choice).
   */
  wide?: boolean | "fit";
  /** A whole screen's views: the track 44 tall. */
  size?: "page";
};

/** The track's inset around the segments. */
const PAD = 3;
/** A segment's height inside the track: 34 (40 with the track), a screen's views 38 (44, a finger's target whole). */
const SEGMENT_H = 34;
const PAGE_SEGMENT_H = 38;

const ANDROID = Platform.OS === "android";
/**
 * What its labels take until each stands on one line, as a phone's largest letters or a long translation ask: widths of
 * their own, then smaller letters, the same for all of them. A word is never broken in two.
 */
const TRIES = [
  { fit: false, letters: 1 },
  ...[1, 0.94, 0.88, 0.82, 0.76].map((letters) => ({ fit: true, letters })),
] as const;
/** None did: they wrap between their words, in their own letters. */
const WRAPS = 1;
/** What slides, just off its track. */
const THUMB_SHADOW = "0px 1px 3px rgba(0, 0, 0, 0.12)";

/**
 * One choice among a few, the same capsule on both systems (ADR 0339): the choice slides along a soft track with round
 * ends. The corners stay the same as the choice changes, including while a finger is down.
 */
export function Segmented({ items, value, onChange, wide: asked = false, size }: SegmentedProps) {
  const scale = useFontScale();
  const stack = stackSegmentCounts(scale, items);
  const words = useRef(new Map<string, TextInstance>());
  const of = [scale, ...items.map(({ key, label }) => (typeof label === "string" ? label : key))].join("|");
  const [tried, setTried] = useState({ of, at: 0, done: false });
  const { at: trying, done } = tried.of === of ? tried : { at: 0, done: false };
  const { fit, letters } = TRIES[trying] ?? TRIES[0];
  const wide = asked === true && fit ? "fit" : asked;
  const { fontSize = 15, lineHeight = 20 } = systemText("subhead");
  const line = lineHeight * letters * Math.min(scale, CHROME_MAX_SCALE);
  // Read as it is laid out, before it is drawn: it never shows one way and then another.
  useLayoutEffect(() => {
    if (done) return;
    const past = items.filter(({ key }) => (words.current.get(key)?.offsetHeight ?? 0) > line * 1.5);
    if (past.length === 0) return;
    if (trying + 1 < TRIES.length) return setTried({ of, at: trying + 1, done: false });
    const spaced = past.every(({ label }) => typeof label === "string" && label.trim().includes(" "));
    setTried({ of, at: spaced ? WRAPS : trying, done: true });
  });
  // Its box changed, as when the phone turns: what they take is read again, from how they were asked for.
  const room = useRef(0);
  const stretched = Boolean(wide) || stack;
  const segment = size === "page" ? PAGE_SEGMENT_H : SEGMENT_H;
  const height = segment + 2 * PAD;
  const { colors } = useTheme();
  const [boxes, setBoxes] = useState<Record<string, SegmentBox>>({});
  const at = boxes[value];
  const selection = {
    top: PAD,
    bottom: PAD,
    borderRadius: segment / 2,
    backgroundColor: colors.thumb,
    boxShadow: THUMB_SHADOW,
  };
  // The slop gives a segment the target a finger needs, past the track's own padding.
  const slop = Math.max(0, (TOUCH - height) / 2) + PAD;
  return (
    <View
      style={{
        flexDirection: "row",
        padding: PAD,
        borderRadius: height / 2,
        backgroundColor: colors.tonal,
        alignSelf: stretched ? "stretch" : "flex-start",
      }}
      accessibilityRole="tablist"
      onLayout={(e) => {
        const { width } = e.nativeEvent.layout;
        const was = room.current;
        // A track as wide as its words narrows with their letters: there, only more room than ever is its box's doing.
        room.current = stretched ? width : Math.max(was, width);
        if (was && Math.abs(room.current - was) > 1) setTried({ of, at: 0, done: false });
      }}
    >
      {at ? <SlidingMark at={at} style={selection} /> : null}
      {items.map((item) => {
        const on = item.key === value;
        const off = item.disabled === true && !on;
        return (
          <Pressable
            key={item.key}
            disabled={off}
            onPress={() => {
              if (!on) haptics.selection();
              onChange(item.key);
            }}
            // UIKit exposes each segment as a selectable button. RN's tab maps to a generic iOS element.
            accessibilityRole={ANDROID ? "tab" : "button"}
            accessibilityState={{ selected: on, disabled: off }}
            accessibilityLabel={item.accessibilityLabel}
            onLayout={(e) => {
              const { x: left, width: w } = e.nativeEvent.layout;
              setBoxes((b) =>
                b[item.key]?.x === left && b[item.key]?.width === w ? b : { ...b, [item.key]: { x: left, width: w } },
              );
            }}
            style={({ pressed }) => [segmentWidth(stack && !wide ? "fit" : wide), pressed && !on ? styles.down : null]}
            hitSlop={{ top: slop, bottom: slop }}
          >
            <View
              style={[
                styles.segment,
                { minHeight: segment, borderRadius: segment / 2, paddingHorizontal: items.length > 2 ? 8 : 12 },
                stack ? styles.stacked : null,
              ]}
            >
              {on && !at ? <View pointerEvents="none" style={[selection, styles.first]} /> : null}
              {item.icon ? <Icon name={item.icon} size={14} color={on ? colors.ink : colors.muted} /> : null}
              <RNText
                ref={(text) => {
                  if (text) words.current.set(item.key, text);
                  else words.current.delete(item.key);
                }}
                maxFontSizeMultiplier={CHROME_MAX_SCALE}
                style={[
                  systemText("subhead", off ? weights.regular : weights.semibold),
                  letters === 1 ? null : { fontSize: fontSize * letters, lineHeight: lineHeight * letters },
                  styles.words,
                  { color: on ? colors.ink : colors.muted },
                ]}
              >
                {item.label}
              </RNText>
              {item.count !== undefined ? (
                <Count value={item.count} max={item.max} size={15} color={colors.muted} />
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

type SegmentBox = { x: number; width: number };

/** The first measured frame has the same size as the selection already inside the pressed segment.
 * Start at that box so there is no frame with a zero-width mark while JS catches up. */
function SlidingMark({ at, style }: { at: SegmentBox; style: ViewStyle }) {
  const { motion, reducedMotion } = useTheme();
  const x = useSharedValue(at.x);
  const width = useSharedValue(at.width);
  useEffect(() => {
    const timing = { duration: motion.base, easing: motion.easeOut };
    x.value = reducedMotion ? at.x : withTiming(at.x, timing);
    width.value = reducedMotion ? at.width : withTiming(at.width, timing);
  }, [at, x, width, reducedMotion, motion]);
  const plate = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: width.value }));
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0 }, style, plate]} />;
}

/** Fit to the labels first, but keep long translations inside the control. */
function segmentWidth(wide: boolean | "fit") {
  if (wide === true) return { flex: 1, minWidth: 0 };
  return { flexGrow: wide ? 1 : 0, flexShrink: 1, minWidth: 0 };
}

const styles = StyleSheet.create({
  segment: { flexGrow: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  stacked: { flexDirection: "column", paddingVertical: 4, gap: 0 },
  first: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  words: { textAlign: "center", flexShrink: 1 },
  down: { opacity: 0.6 },
});
