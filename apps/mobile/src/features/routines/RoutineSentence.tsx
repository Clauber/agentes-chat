import { plainInline } from "@agenteschat/client/lib/markdown";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { CHROME_MAX_SCALE, CodeWords, corners, PressScale, SOFT_BUTTON, Text, textLineOf, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { weights } from "@/ui/type-scale";
import { AgentFace } from "../shared/Face";
import { type Piece, type SentencePart, sentenceBoxes, sentenceText } from "./sentence";

/** What pressing a part does, and the name of what it says ("Quem faz"), which a screen reader says before its words. */
export type SentencePresses = Partial<Record<SentencePart, { label: string; onPress: () => void }>>;

/**
 * A routine read as its sentence (`sentence.ts`, ADR 0339): the parts one changes are soft pills among its quiet words,
 * and wrap with them. A part with nothing to press is only said louder than what is around it.
 */
export function RoutineSentence({
  pieces,
  presses,
  agentId,
}: {
  pieces: readonly Piece[];
  presses: SentencePresses;
  /** Whose face stands before the agent's name; none while nobody is picked. */
  agentId: string | null;
}) {
  const { colors } = useTheme();
  const scale = useFontScale();
  // The words stand on the pills' own line, whatever the letters' size.
  const pad = { paddingVertical: Math.max(SPACE[1], (SOFT_BUTTON - textLineOf("title2", scale).height) / 2) };
  const pressed = pieces.some((piece) => piece.part && presses[piece.part]);
  const face = FACE * Math.min(scale, CHROME_MAX_SCALE);
  const inside = (piece: Piece, padded: boolean): ReactNode => (
    <>
      {piece.part === "agent" && agentId ? <AgentFace agentId={agentId} size={face} live={false} /> : null}
      <Text variant="title2" style={[styles.strong, padded ? pad : null]}>
        <CodeWords text={piece.text} />
      </Text>
    </>
  );
  const drawn = (piece: Piece, key: string): ReactNode => {
    if (!piece.part)
      return (
        <Text
          key={key}
          variant="title2"
          tone="ink2"
          style={[styles.quiet, pad]}
          // Where its parts are pressed, each says by itself what it is.
          {...(pressed ? { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } : {})}
        >
          {piece.text}
        </Text>
      );
    const press = presses[piece.part];
    if (!press)
      return (
        <View key={key} style={styles.part}>
          {inside(piece, true)}
        </View>
      );
    return (
      <PressScale
        key={key}
        fill={false}
        hitSlop={{ top: LINE_GAP / 2, bottom: LINE_GAP / 2 }}
        accessibilityRole="button"
        accessibilityLabel={`${press.label}, ${plainInline(piece.text)}`}
        onPress={press.onPress}
        style={[styles.pill, { backgroundColor: colors.tonal }]}
        contentStyle={[styles.part, styles.inPill, pad]}
      >
        {inside(piece, false)}
      </PressScale>
    );
  };
  return (
    <View
      style={styles.sentence}
      {...(pressed
        ? {}
        : { accessible: true, accessibilityRole: "text", accessibilityLabel: plainInline(sentenceText(pieces)) })}
    >
      {sentenceBoxes(pieces).map((box, i) => (
        // A part keeps its place in the tree as the words before it change.
        <View key={box[0]?.part ?? `word-${i}`} style={styles.box}>
          {box.map((piece, j) => drawn(piece, piece.part ?? `after-${j}`))}
        </View>
      ))}
    </View>
  );
}

const FACE = 24;
/** Between two words, and between two lines of pills. */
const LINE_GAP = SPACE[3] / 2;
/** From a pill's side to its words. */
const PILL_SIDE = SPACE[2] + SPACE[1] / 2;
const styles = StyleSheet.create({
  sentence: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: LINE_GAP, rowGap: LINE_GAP },
  // What touches a part ("#geral,") stands at its last line, and a long part wraps inside its own pill.
  box: { flexDirection: "row", alignItems: "flex-end", flexShrink: 1, maxWidth: "100%" },
  pill: { flexShrink: 1, ...corners(13, 13, 13, 4) },
  part: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  inPill: { paddingHorizontal: PILL_SIDE },
  strong: { flexShrink: 1, fontWeight: weights.semibold },
  quiet: { fontWeight: weights.regular },
});
