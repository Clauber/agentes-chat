import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PressScale, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { AskFace, type GlassAsk } from "./GlassTools";

/** The glass with something chosen: two lines beside the agent's face. */
export const CHOSEN_H = 54;
const FACE = 34;
/** The face stands as far from the glass's end as from its top. */
const ROOM = (CHOSEN_H - FACE) / 2;

/** What is chosen, as the glass says it. */
export interface ChosenWords {
  /** What it is, and what one must know of what it says: how it is worked out, why it isn't. */
  over: string | null;
  /** What it says, or what several come to. */
  shown: string;
  /** It says nothing yet: `shown` is what may be written there. */
  empty: boolean;
}

/**
 * The glass at a file's foot (`Dock`, ADR 0339) with a part of the file in one's hands (cells, a canvas's things): the
 * file's agent, to be asked about it, what it says, and the few things most done to it (`children`, at its end).
 */
export function ChosenGlass({
  words: { over, shown, empty },
  ask,
  onPress,
  hint,
  children,
}: {
  words: ChosenWords;
  ask: GlassAsk | null;
  /** A tap on what it says. */
  onPress: (() => void) | null;
  /** What that does, for a screen reader. */
  hint?: string | undefined;
  children: ReactNode;
}) {
  const says = (
    <>
      {over ? (
        <Text variant="caption" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
          {over}
        </Text>
      ) : null}
      <Text
        variant="callout"
        tone={empty ? "faint" : "ink"}
        numberOfLines={1}
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        style={empty ? null : styles.shown}
      >
        {shown}
      </Text>
    </>
  );
  const label = over ? `${over}, ${shown}` : shown;
  return (
    <View style={[styles.row, ask ? null : styles.alone]}>
      {ask ? <AskFace {...ask} size={FACE} reach={ROOM} /> : null}
      {onPress ? (
        <PressScale
          haptic={false}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={label}
          {...(hint ? { accessibilityHint: hint } : {})}
          style={styles.words}
          contentStyle={styles.lines}
        >
          {says}
        </PressScale>
      ) : (
        <View accessible accessibilityLabel={label} style={[styles.words, styles.lines]}>
          {says}
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    height: CHOSEN_H,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingStart: ROOM,
    paddingEnd: SPACE[2],
  },
  alone: { paddingStart: SPACE[4] },
  words: { flex: 1, minWidth: 0, height: CHOSEN_H },
  lines: { justifyContent: "center" },
  shown: { fontWeight: "600", fontVariant: ["tabular-nums"] },
});
