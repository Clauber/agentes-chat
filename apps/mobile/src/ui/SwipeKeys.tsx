import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  type DerivedValue,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";
import type { SwipeAction } from "./SwipeRow";
import { KEY_W, keyMiddle, keyShown, keySpan, WORD_FROM } from "./swipe";
import { Text } from "./Text";
import { motion, useTheme } from "./theme";
import { weights } from "./type-scale";

const ICON = 22;
/** The outermost key taking the whole way, or giving it back. */
const TAKES_MS = 180;
const SMALL = 0.7;

/**
 * The iPhone's keys under a swiped row: a strip of color as tall as the row, from the screen's edge to the row wherever
 * the finger has it, each key's icon and word inside it. The outermost is in the ink (red where it destroys), the one a
 * full swipe does, and takes the whole strip then; the others are quiet. They are made when a finger moves the row, never
 * with the list.
 */
export function SwipeKeys({
  actions,
  full,
  toward,
  x,
  armed,
  row,
  open,
  onKey,
}: {
  /** From the row to the edge: the last is the outermost. */
  actions: readonly SwipeAction[];
  /** A full swipe does the outermost; off, it is a quiet key like the others. */
  full: boolean;
  /** 1: the row moved right and the keys stand at its start; -1: it moved left and they stand at its end. */
  toward: 1 | -1;
  x: SharedValue<number>;
  armed: SharedValue<boolean>;
  /** The row's width, said here once they are laid out. */
  row: SharedValue<number>;
  open: boolean;
  onKey: (action: SwipeAction) => void;
}) {
  // What they say, and do, stays as the finger found it while the row closes over them.
  const [{ keys, leads }] = useState({ keys: actions, leads: full });
  // The quiet keys are the first of them, side by side.
  const quiet = leads ? keys.length - 1 : keys.length;
  const [word, setWord] = useState(false);
  const taken = useDerivedValue<number>(() =>
    withTiming(armed.get() ? 1 : 0, { duration: TAKES_MS, easing: motion.easeOut }),
  );
  return (
    <View
      style={StyleSheet.absoluteFill}
      aria-hidden={!open}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        row.set(width);
        setWord(height >= WORD_FROM);
      }}
    >
      {keys.map((action, i) => (
        <Key
          key={action.icon}
          action={action}
          place={keys.length - 1 - i}
          count={keys.length}
          leads={leads && i === keys.length - 1}
          parted={toward === 1 ? i < quiet - 1 : i > 0 && i < quiet}
          toward={toward}
          x={x}
          taken={taken}
          armed={armed}
          word={word}
          onPress={() => onKey(action)}
        />
      ))}
    </View>
  );
}

function Key({
  action,
  place,
  count,
  leads,
  parted,
  toward,
  x,
  taken,
  armed,
  word,
  onPress,
}: {
  action: SwipeAction;
  /** From the edge, 0 the outermost. */
  place: number;
  count: number;
  leads: boolean;
  /**
   * The one on its left is as quiet: a hairline between the two, or they read as one. It stands on this key's left edge:
   * on the other's right one the line and its key were each rounded to a pixel on their own, and as the row moved the
   * line fell outside its key and was cut off.
   */
  parted: boolean;
  toward: 1 | -1;
  x: SharedValue<number>;
  /** How much the outermost has the whole strip to itself, 0 to 1. */
  taken: DerivedValue<number>;
  armed: SharedValue<boolean>;
  word: boolean;
  onPress: () => void;
}) {
  const { colors, reducedMotion } = useTheme();
  const strip = useAnimatedStyle(() => {
    const { end, width } = keySpan(x.get() * toward, count, place, taken.get());
    return toward === 1 ? { left: end, width } : { right: end, width };
  });
  // Its icon stands up as the key takes the strip: from here letting go is enough.
  const stands = useSharedValue(1);
  useAnimatedReaction(
    () => armed.get(),
    (now, before) => {
      if (!leads || !now || before !== false || reducedMotion) return;
      stands.set(withSequence(withTiming(1.2, { duration: 90 }), withTiming(1, { duration: 130 })));
    },
    [reducedMotion, leads],
  );
  const inside = useAnimatedStyle(() => {
    const { width } = keySpan(x.get() * toward, count, place, taken.get());
    const shown = keyShown(width);
    const at = keyMiddle(width, taken.get()) - KEY_W / 2;
    return {
      opacity: shown,
      transform: [
        { translateX: at * toward },
        { scale: (reducedMotion ? 1 : SMALL + (1 - SMALL) * shown) * stands.get() },
      ],
    };
  });
  const fill = leads ? (action.danger ? colors.danger : colors.ink) : colors.tonal;
  const on = leads ? colors.bg : action.danger ? colors.danger : colors.ink;
  return (
    <Animated.View style={[styles.key, leads ? styles.over : null, { backgroundColor: fill }, strip]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        style={({ pressed }) => [StyleSheet.absoluteFill, pressed ? styles.pressed : null]}
      >
        <Animated.View style={[styles.inside, toward === 1 ? styles.start : styles.end, inside]}>
          <Icon name={action.icon} filled={action.filled ?? false} size={ICON} color={on} />
          {word ? (
            <Text variant="caption" numberOfLines={1} maxFontSizeMultiplier={1} style={[styles.word, { color: on }]}>
              {action.word ?? action.label}
            </Text>
          ) : null}
        </Animated.View>
      </Pressable>
      {parted ? <View style={[styles.line, { backgroundColor: colors.separator }]} /> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  key: { position: "absolute", top: 0, bottom: 0, overflow: "hidden" },
  // Over the others as it takes their place.
  over: { zIndex: 1 },
  pressed: { opacity: 0.6 },
  inside: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: KEY_W,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  line: { position: "absolute", top: 0, bottom: 0, left: 0, width: StyleSheet.hairlineWidth },
  start: { left: 0 },
  end: { right: 0 },
  word: { width: KEY_W, textAlign: "center", fontWeight: weights.semibold },
});
