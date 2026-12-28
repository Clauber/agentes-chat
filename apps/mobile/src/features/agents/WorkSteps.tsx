import { type AgentColorName, gradientOf } from "@agenteschat/ui/agent/engine";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { css } from "react-native-reanimated";
import { useLivePaused } from "@/agent/live";
import { loopStyle } from "@/agent/loop";
import { useReducedMotion, useTheme } from "@/ui";
import { STEPS_MOST, type StepsShown } from "./at-work";

/** A step's square, drawn whole on every screen, and half of it to the next. */
const STEP = 8;
/** The squares' keys, by their place in the row. */
const PLACES = Array.from({ length: STEPS_MOST }, (_, i) => `step-${i}`);

/** A second lit, half of it dim: pixels go on and off, they don't fade. */
const BEAT_MS = 1000;
const BEAT = css.keyframes({ 0: { opacity: 1 }, 0.5: { opacity: 0.35 }, 1: { opacity: 0.35 } });

/**
 * What is happening now, as one pixel that goes on and off once a second: on the UI thread, in step with every other
 * on screen, held with reduced motion and on a screen that isn't showing.
 */
export function useBeat(on: boolean) {
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  const beats = on && !reduced;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again each time it starts
  const startedAt = useMemo(() => Date.now(), [beats]);
  return beats ? loopStyle(BEAT, BEAT_MS, "step-end", -(startedAt % BEAT_MS), paused) : null;
}

/**
 * An agent's work as a row of pixels in its colour (ADR 0339: what lives is drawn in pixels): the steps done in its
 * deep tone, the one it is on beating in its light one, and what is left, where a plan says how much, in a quiet gray.
 * The words of the same thing are read aloud by what holds it. As tall with no step as with all of them.
 */
export function WorkSteps({
  color,
  steps,
  size = STEP,
}: {
  color: AgentColorName;
  steps: StepsShown;
  /** Its squares' side, where it isn't a card's of the strip. */
  size?: number;
}) {
  const { colors: c } = useTheme();
  const beat = useBeat(steps.now);
  const [light, deep] = gradientOf(color);
  const all = steps.done + (steps.now ? 1 : 0) + steps.rest;
  const square = { width: size, height: size, borderRadius: size / 4 };
  return (
    <View
      style={[styles.row, { height: size, gap: size / 2 }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {PLACES.slice(0, all).map((place, i) =>
        steps.now && i === steps.done ? (
          <Animated.View key="now" style={[square, { backgroundColor: light }, beat]} />
        ) : (
          <View key={place} style={[square, { backgroundColor: i < steps.done ? deep : c.tonal }]} />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
});
