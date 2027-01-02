import { useMemo } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { needsHeaderBlur } from "@/lib/nav";
import { PAGE_X } from "@/ui/page";
import { useBarHeight } from "@/ui/useBarHeight";
import { type PageBarLines, pageBarLines } from "./page-bar";
import { useSystemBar } from "./UnderBar";

const IOS = Platform.OS === "ios";
/** iOS 26's bar goes on for this much under its buttons. */
export const UNDER_BUTTONS = IOS && !needsHeaderBlur(Platform.OS, Platform.Version) ? 10 : 0;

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
/** And what an iPhone Duo's clock and battery take past them, upright. */
const CLOCK = 134;
/** What the way back takes at the line's start. */
const BACK_ROOM = IOS ? 72 : 64;

export interface PageBar extends PageBarLines {
  /** The room the way back takes at the start of the small title's line. */
  start: number;
  /** The room so many of the bar's buttons, and its word, take at that line's end. */
  end: (buttons: number, word?: string) => number;
}

/**
 * The bar over a page that runs under it (`pageBarLines`), for a page that draws its own title there. `titled`: the bar
 * has a title of the system's instead.
 */
export function usePageBar(titled = false): PageBar {
  const bar = useBarHeight(titled);
  const { top, lowered, sooner } = useSystemBar();
  const { fontScale } = useWindowDimensions();
  return useMemo(() => {
    const lines = pageBarLines(bar, top + (bar ? lowered : 0), UNDER_BUTTONS, sooner);
    if (lines.beside === "nothing") return { ...lines, start: PAGE_X, end: () => PAGE_X };
    const room = bar && UNDER_BUTTONS ? capsuleRoom(fontScale) : endRoom;
    const past = lines.beside === "clock" ? CLOCK : 0;
    return { ...lines, start: BACK_ROOM, end: (buttons: number, word?: string) => room(buttons, word) + past };
  }, [bar, top, lowered, sooner, fontScale]);
}
