import type { ReactNode } from "react";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReducedMotion } from "@/ui";
import { clockAtSide } from "@/ui/bar-size";
import { MOVES_WITH } from "@/ui/entrances";
import { os } from "@/ui/Text";

/**
 * What a place (Drive, Agentes, Caixa) holds from its bar down: its cards side by side (`CardStrip`), the words over its
 * list (`PlaceFilters`) and the list. The words and the list go up as the last card leaves and down as the first one
 * comes, by time and not on a spring, which a slow frame holds back: what comes is timed to find its place free.
 *
 * A closed iPhone Duo has its clock and its battery down the window's right side (ADR 0212), where the words, as all
 * that is laid out clear of it, end before them and the cards go on to the edge. There the words come first, and the
 * cards start under the clock.
 */
export function PlaceTop({ cards, words, children }: { cards: ReactNode; words: ReactNode; children: ReactNode }) {
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const wordsFirst = insets.right > 0 && clockAtSide(os, insets);
  return (
    <>
      {wordsFirst ? words : null}
      {cards}
      <Animated.View layout={reduced ? undefined : MOVES_WITH}>
        {wordsFirst ? null : words}
        {children}
      </Animated.View>
    </>
  );
}
