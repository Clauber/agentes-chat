import { useMemo, useRef, useState } from "react";
import { Text as RNText, type StyleProp, StyleSheet, type TextStyle, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { useTheme } from "@/ui";
import { FADE_IN, FADE_OUT } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { type Line, type Piece, piecesOf, type Range } from "./plates";

/** How far a plate goes past its words, and its corners. */
const PAST = 3;
const CORNER = 7;

interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where each plate stands, once every width it takes is known. */
function placesOf(pieces: readonly Piece[], wide: ReadonlyMap<string, number>): Place[] | null {
  const places: Place[] = [];
  for (const { before, text, y, height } of pieces) {
    const width = wide.get(text);
    const whole = before ? wide.get(before + text) : width;
    if (width === undefined || whole === undefined) return null;
    places.push({ x: whole - width, y, width, height });
  }
  return places;
}

/**
 * The words of a field that were understood, each on a soft plate where it is written (ADR 0339). A field draws no such
 * thing, and what stands in it would be typed around, so this lies under it: the same words in the same letters, unseen,
 * say where the lines turn, and how wide a line is up to a word says where that word starts. Place it before the field,
 * `style` standing it where the field's words are. Taller than `room` they scroll in the field, and there are none.
 */
export function WordPlates({
  words,
  marks,
  letters,
  cap,
  room,
  style,
}: {
  words: string;
  marks: readonly Range[];
  /** The field's own letters. */
  letters: TextStyle;
  /** Its `maxFontSizeMultiplier`. */
  cap: number;
  room: number;
  style: StyleProp<ViewStyle>;
}) {
  const { colors, reducedMotion } = useTheme();
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [wide, setWide] = useState<ReadonlyMap<string, number>>(new Map());
  const end = lines.at(-1);
  const scrolls = end !== undefined && end.y + end.height > room;
  const pieces = useMemo(() => (scrolls ? [] : piecesOf(words, lines, marks)), [scrolls, words, lines, marks]);
  // Until the words just typed are laid out and measured, the plates stay where they were.
  const last = useRef<Place[]>([]);
  const now = pieces && placesOf(pieces, wide);
  if (now) last.current = now;
  const rulers = new Set(pieces?.flatMap(({ before, text }) => [before + text, text]));
  const same = { style: letters, maxFontSizeMultiplier: cap, textBreakStrategy: "simple" as const };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={style}
    >
      {last.current.map(({ x, y, width, height }, i) => (
        <Animated.View
          // biome-ignore lint/suspicious/noArrayIndexKey: the first plate is the first one wherever its words move to
          key={i}
          {...(reducedMotion ? null : { entering: FADE_IN, exiting: FADE_OUT })}
          style={[
            styles.plate,
            { left: x - PAST, top: y, width: width + 2 * PAST, height, backgroundColor: colors.tonal },
          ]}
        />
      ))}
      <View style={styles.unseen}>
        <RNText {...same} onTextLayout={(e) => setLines(e.nativeEvent.lines)}>
          {words}
        </RNText>
      </View>
      <View style={styles.rulers}>
        {[...rulers].map((text) => (
          <RNText
            key={text}
            {...same}
            numberOfLines={1}
            onLayout={(e) => {
              const { width } = e.nativeEvent.layout;
              setWide((was) => (was.get(text) === width ? was : new Map(was).set(text, width)));
            }}
          >
            {text}
          </RNText>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  plate: { position: "absolute", borderRadius: CORNER, borderCurve: "continuous" },
  // As tall as its words, whatever the field shows of them.
  unseen: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0 },
  // Wider than any line, so each stands whole on one, as wide as its words.
  rulers: { position: "absolute", top: 0, left: 0, right: -SPACE[8], alignItems: "flex-start", opacity: 0 },
});
