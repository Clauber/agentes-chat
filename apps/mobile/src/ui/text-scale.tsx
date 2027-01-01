import { createContext, type ReactNode, useContext } from "react";
import { PixelRatio, Platform, useWindowDimensions } from "react-native";
import { useContentWidth } from "./area";
import { APP_TEXT_SCALE, type AppTextSize, androidSp, capWithin, fullWidthRowText } from "./type-scale";

/**
 * The person's text size for the whole app (`APP_TEXT_SCALE`): `Text` grows its variant by it, and whatever lines an
 * icon up with a text line (`textLineOf`) reads `useFontScale`, so both move together. 1 outside the provider.
 */
const TextScaleContext = createContext(1);

export function TextScaleProvider({ size, children }: { size: AppTextSize; children: ReactNode }) {
  return <TextScaleContext.Provider value={APP_TEXT_SCALE[size] ?? 1}>{children}</TextScaleContext.Provider>;
}

/** The app's own text multiplier (1 at the default size). */
export const useTextScale = () => useContext(TextScaleContext);

const TextCapContext = createContext<number | undefined>(undefined);

/**
 * A box whose height doesn't grow (the strip over the tab bar, a card on the home's strip): the most its words grow
 * with the text size, the app's and the system's together. All of them stop at once, so the box keeps its proportions
 * and no line leaves it. A text's own lower cap still holds.
 */
export function TextCap({ max, children }: { max: number; children: ReactNode }) {
  return <TextCapContext.Provider value={max}>{children}</TextCapContext.Provider>;
}

/** The cap of the box this is in, or undefined outside one. */
export const useTextCap = () => useContext(TextCapContext);

/** The system's text size times the app's: what a line of `Text` grows by, for `textLineOf`. */
export function useFontScale(): number {
  const scale = useWindowDimensions().fontScale * useTextScale();
  return Math.min(scale, useTextCap() ?? scale);
}

/**
 * What the system's text size grows a line by whose `Text` has the cap `own` (its `maxFontSizeMultiplier`): up to that
 * cap, or the lower one of the box it is in.
 */
export function useLineCap(own: number | undefined): { cap: number | undefined; scale: number } {
  const { fontScale } = useWindowDimensions();
  const cap = capWithin(own, useTextCap());
  return { cap, scale: cap ? Math.min(fontScale, cap) : fontScale };
}

/**
 * The points a text's size or line of `size` takes on screen, grown by `k` (`useFontScale`, or a cap under it): what
 * stands beside words, or lines up with one of their lines, is reckoned from this, never `size * k`. Android 14 and up
 * grow text along a curve (`androidSp`): there a 24 line at the largest setting is 36, and an icon centred on 48 sat
 * 6 points under its words. The app's own step (`useTextScale`) comes before the curve, as `Text` sets it, and `k`
 * still bounds the two. iOS and Android before 14 grow it by `k` itself.
 */
export function drawnAt(size: number, k: number): number {
  if (Platform.OS !== "android" || Number(Platform.Version) < 34) return size * k;
  const system = PixelRatio.getFontScale();
  return Math.min(androidSp(size * Math.max(1, k / system), system), size * k);
}

/** Use the same effective size for the item's line boxes and the space beside them. */
export function useRowType() {
  const width = useContentWidth();
  const fontScale = useFontScale();
  return { width, fontScale, fullWidth: fullWidthRowText(width, fontScale) };
}
