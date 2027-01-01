import { readableOn } from "@agenteschat/live";
import { type DocBlock, runsText } from "@agenteschat/live/document";
import { memo, useEffect, useMemo, useState } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { motion, Text, useReducedMotion } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { widthOf } from "@/ui/word-width";
import { Runs, WordsBefore, type WordsStyle, wordsWidth } from "./DocWords";
import { blockRuns } from "./logic";
import { caretIn, type DrawnLine, TAG, type TagPlace, tagPlace } from "./page";

/** Someone else's caret in a block (ADR 0200). */
export interface PeerCaret {
  /** Theirs alone, of all who are in the file. */
  key: number;
  name: string;
  tint: string;
  /** After how many of the block's letters (null: its last). */
  at: number | null;
}

export const sameCarets = (a: readonly PeerCaret[] | undefined, b: readonly PeerCaret[] | undefined) =>
  a === b ||
  (a !== undefined &&
    a.length === b?.length &&
    a.every((x, i) => {
      const y = b[i];
      return x.key === y?.key && x.at === y.at && x.name === y.name && x.tint === y.tint;
    }));

const PAPER = "#ffffff";
const INK = "#111111";

/** How long a name stays on the words it lies on, and how long it takes to go. */
const COVERS_MS = 3000;
const GOES_MS = 600;

/**
 * Where the others' carets stand in a block's words, each with its owner's name (ADR 0200, ADR 0339), as the web's
 * editor shows them. An unseen copy of the words says where their lines fall, whether they are read here or written:
 * a field doesn't tell. Only a block someone is in has one.
 */
export const PeerCarets = memo(function PeerCarets({
  carets,
  block,
  words,
  width,
}: {
  carets: readonly PeerCaret[];
  block: DocBlock;
  words: WordsStyle;
  /** How wide the page is. */
  width: number;
}) {
  const runs = useMemo(() => blockRuns(block), [block]);
  const plain = useMemo(() => runsText(runs), [runs]);
  const [lines, setLines] = useState<readonly DrawnLine[]>([]);
  const tall = words.drawn * 1.25;
  // A card cuts what goes past its edge.
  const card = block.type === "blockquote" || block.type === "code_block";
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text
        maxFontSizeMultiplier={CONTENT_MAX_SCALE}
        style={[words.style, styles.copy]}
        onTextLayout={(e) => setLines(e.nativeEvent.lines)}
      >
        {plain ? <Runs runs={runs} size={words.size} strong={words.strong} ground={words.ground} /> : " "}
      </Text>
      {carets.map((caret) => {
        const place = caretIn(plain, lines, caret.at);
        if (!place) return null;
        const { line, from, to, ends } = place;
        const index = lines.indexOf(line);
        const before = widthOf(plain.slice(from, to));
        // At a line's end the line says where. Among its words only those before it do, drawn there again.
        const x = line.x + (to === from ? 0 : ends ? line.width : (line.width * before) / (widthOf(line.text) || 1));
        const among = to > from && !ends;
        const tag = tagPlace({
          name: caret.name,
          x,
          width: wordsWidth(block, width),
          ends,
          first: index === 0,
          last: index === lines.length - 1 && !card,
        });
        return (
          <View key={caret.key} style={[styles.at, { left: among ? line.x : x, top: line.y, height: line.height }]}>
            {among ? <WordsBefore runs={runs} to={{ start: from, end: to }} words={words} /> : null}
            <View style={[styles.bar, { height: tall, backgroundColor: caret.tint }]}>
              <NameTag key={`${index}:${tag.at}`} name={caret.name} tint={caret.tint} place={tag} tall={tall} />
            </View>
          </View>
        );
      })}
    </View>
  );
});

/** A caret's name. Over words it goes after a moment, until the caret is on another line. */
function NameTag({ name, tint, place, tall }: { name: string; tint: string; place: TagPlace; tall: number }) {
  const reduced = useReducedMotion();
  const said = useSharedValue(1);
  const { at, back, covers } = place;
  useEffect(() => {
    if (!covers) return;
    const id = setTimeout(() => {
      said.value = reduced ? 0 : withTiming(0, { duration: GOES_MS, easing: motion.easeOut });
    }, COVERS_MS);
    return () => clearTimeout(id);
  }, [covers, reduced, said]);
  const seen = useAnimatedStyle(() => ({ opacity: said.value }));
  return (
    <Animated.View
      style={[
        styles.tag,
        { backgroundColor: tint },
        at === "beside" ? { left: TAG.away, top: (tall - TAG.height) / 2 } : back ? { right: 0 } : { left: 0 },
        at === "over" ? { bottom: tall } : at === "under" ? { top: tall } : null,
        seen,
      ]}
    >
      <TagWords name={name} tint={tint} />
    </Animated.View>
  );
}

function TagWords({ name, tint }: { name: string; tint: string }) {
  return (
    <RNText allowFontScaling={false} numberOfLines={1} style={[styles.name, { color: readableOn(tint, [PAPER, INK]) }]}>
      {name}
    </RNText>
  );
}

/** Who is on a block that has no words to stand in: a picture, a table. */
export function PeerTags({ carets }: { carets: readonly PeerCaret[] }) {
  return (
    <View
      pointerEvents="none"
      style={styles.tags}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {carets.map(({ key, name, tint }) => (
        <View key={key} style={[styles.still, { backgroundColor: tint }]}>
          <TagWords name={name} tint={tint} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  copy: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  at: { position: "absolute", flexDirection: "row", alignItems: "center" },
  // In a row, so its tag is as wide as its name and not as the caret.
  bar: { flexDirection: "row", width: 2, left: -1 },
  tag: { position: "absolute", height: TAG.height, maxWidth: TAG.longest, borderRadius: 6 },
  name: { fontSize: TAG.size, lineHeight: TAG.height, fontWeight: "600", marginHorizontal: TAG.side },
  tags: { position: "absolute", top: SPACE[2], right: SPACE[2], flexDirection: "row", gap: SPACE[1] },
  still: { height: TAG.height, maxWidth: TAG.longest, borderRadius: 6 },
});
