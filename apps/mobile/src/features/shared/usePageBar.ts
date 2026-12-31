import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useMemo } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { needsHeaderBlur } from "@/lib/nav";
import { usePane } from "@/ui/pane";

/** The bar's height where no stack measures one (a peek, which has no bar): the iPhone's. */
const PEEK_BAR = 44;
const IOS = Platform.OS === "ios";
/** iOS 26's bar goes on for this much under its buttons. */
const UNDER_BUTTONS = IOS && !needsHeaderBlur(Platform.OS, Platform.Version) ? 10 : 0;

/** A letter of the bar's word, about, and the air round it. */
const LETTER = 9;
const WORD_AIR = 32;
/** What the bar's buttons take at its end, with some air before them, a word that saves among them. */
const endRoom = (buttons: number, word = "") => {
  const said = word ? WORD_AIR + LETTER * word.length : 0;
  return IOS ? 24 + Math.max(44, 44 * buttons + said) : 12 + 48 * buttons + said;
};
/**
 * The same on iOS 26, whose buttons share one glass capsule: 54 each, 10 from the screen's edge, and up to 5 more under
 * the system's largest letters, which widen it. A word has its own.
 */
const capsuleRoom =
  (letters: number) =>
  (buttons: number, word = "") => {
    const each = 54 + 5 * Math.min(1, Math.max(0, letters - 1));
    return 20 + Math.max(each, each * buttons + (word ? WORD_AIR + LETTER * word.length + 8 : 0));
  };

/**
 * The bar over a page that runs under it: where it ends (`bar`), and for a small title the page draws there itself, the
 * line its buttons stand on (`row`) and the room so many of them, and its word, take at its end (`end`).
 */
export function usePageBar(): {
  bar: number;
  row: { top: number; height: number };
  end: (buttons: number, word?: string) => number;
} {
  const { top } = useSafeAreaInsets();
  // The stack's own measure (Android's toolbar is taller than iOS's bar, a pane's bar is its own), read without
  // `useHeaderHeight`, which throws where no stack's header is.
  const measured = useContext(HeaderHeightContext);
  const inPane = usePane() !== null;
  const bar = measured || top + PEEK_BAR;
  const under = measured && !inPane ? UNDER_BUTTONS : 0;
  const { fontScale } = useWindowDimensions();
  return useMemo(
    () => ({ bar, row: { top, height: bar - top - under }, end: under ? capsuleRoom(fontScale) : endRoom }),
    [bar, top, under, fontScale],
  );
}
