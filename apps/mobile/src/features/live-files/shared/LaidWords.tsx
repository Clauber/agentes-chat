import type { ReactNode } from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import { flat } from "@/ui/flat";
import { os } from "@/ui/Text";
import { wordsAt } from "./laid-words";

/** For a file's words: their lines end where the web ends them, at the last word that fits. Android evens lines out. */
export const LINES = os === "android" ? ({ textBreakStrategy: "simple" } as const) : null;

/** The scale this phone lays words of this size out at, to draw them at `k` points a unit. */
export const wordsHere = (size: number, k: number) => wordsAt(size, k, os, PixelRatio.get());

/** The box it fills, what is in it laid out at the scale its words need and drawn at `k` points a unit. */
export function LaidWords({ size, k, children }: { size: number; k: number; children: (at: number) => ReactNode }) {
  const at = wordsHere(size, k);
  const share = `${(100 * at) / k}%` as const;
  return (
    <View style={styles.fill}>
      {at === k ? (
        children(k)
      ) : (
        <View style={[styles.laid, { width: share, height: share, transform: flat(k / at) }]}>{children(at)}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  laid: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
});
