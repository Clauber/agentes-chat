import type { ReactNode } from "react";
import { Text as RNText, StyleSheet, useWindowDimensions, View } from "react-native";
import { Icon, type IconName } from "./Icon";
import type { ChipLine } from "./InlineChip";
import { SPACE } from "./rhythm";
import { MAX_SCALE, os, type TextVariant, variantStyle } from "./Text";
import { drawnAt, useFontScale, useLineCap, useTextCap } from "./text-scale";
import { capWithin, INLINE_MARK, inlineDrop } from "./type-scale";

/**
 * Before a view in a `Text`, U+200B then U+2060: no width, and a line may break before the joiner, never between it and
 * the view. Text first in the line, so a line that starts with the view keeps the text's line height on iOS (which reads
 * it from the first character, and a view has none), and one that holds the view alone the font's on Android. Bare: a
 * pill's plate or a link's underline would paint it at the end of the line before.
 */
export const InlineJoiner = () => <RNText style={styles.bare}>{"\u200b\u2060"}</RNText>;

/** Text between a mark and its words: a space no line breaks at, or the mark ended a line and its words began the next. */
export const MARK_GAP = "\u00a0";

const styles = StyleSheet.create({ bare: { backgroundColor: "transparent", textDecorationLine: "none" } });

/**
 * A mark inside a line of words (a link's logo, a site's icon, a file's, a face): its middle on the capitals' middle, at
 * every text size. A child of the `Text` whose line is `line`. `share`: its size, of the letters'; its child is drawn at
 * the points that makes. `room`: points after it, in its own box (iOS drops a margin there, and a space would be
 * underlined with a link's words). It ends in U+2060, so what follows it stays on its line: its words, or a gap of text
 * that holds on to them too (`MARK_GAP`).
 */
export function InlineMark({
  line,
  share = INLINE_MARK,
  room = 0,
  children,
}: {
  line: ChipLine;
  share?: number;
  room?: number;
  children: (size: number) => ReactNode;
}) {
  const { scale } = useLineCap(line.cap);
  const drawn = { fontSize: drawnAt(line.fontSize, scale), lineHeight: drawnAt(line.lineHeight, scale) };
  const box = Math.round(drawn.fontSize * share);
  return (
    <>
      <InlineJoiner />
      <View style={{ width: box + room, height: box, transform: [{ translateY: inlineDrop(os, box, drawn) }] }}>
        {children(box)}
      </View>
      <RNText style={styles.bare}>{"\u2060"}</RNText>
    </>
  );
}

/**
 * Our icon inside a line of words, as the web's `Icon inline` (an agent's status, ADR 0084 addendum of 2026-12-13):
 * as tall as the letters' size, its middle on the capitals' middle, 4 before the words after it. Both platforms stand
 * a view inside a `Text` on the baseline, so it is lowered from there. Always our own drawing, never the system's
 * symbol: it stands where an emoji stood, in the app's own voice. Only inside a `Text` of `variant`.
 */
export function InlineIcon({
  name,
  variant,
  text,
  color,
  cap = MAX_SCALE[variant],
  after = false,
}: {
  name: IconName;
  variant: TextVariant;
  /** The words' own size over the variant's (a conversation's words), which already carries the app's text size. */
  text?: { fontSize: number; lineHeight: number };
  color?: string;
  /** The text's own cap on the text size (its `maxFontSizeMultiplier`), when it sets one. */
  cap?: number;
  /** It ends its words instead of leading them: a space that never breaks before it, so it goes with the last one. */
  after?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const grown = useFontScale();
  const scale = Math.min(text ? fontScale : grown, capWithin(cap, useTextCap()) ?? Infinity);
  const own = variantStyle(variant);
  const size = Math.round(drawnAt(text?.fontSize ?? own.fontSize ?? 15, scale));
  const lineHeight = drawnAt(text?.lineHeight ?? own.lineHeight ?? 20, scale);
  return (
    <>
      {after ? "\u00a0" : <InlineJoiner />}
      <View
        style={{
          width: after ? size : size + SPACE[1],
          height: size,
          transform: [{ translateY: inlineDrop(os, size, { fontSize: size, lineHeight }) }],
        }}
      >
        <Icon name={name} size={size} own {...(color ? { color } : {})} />
      </View>
    </>
  );
}
