import { os } from "@/ui/Text";

/*
 * A page that moves under the finger by gestures of its own (a sheet's cells, a canvas: ADR 0339) is left on an iPhone
 * as any other: by a finger that comes in from the screen's very edge. The system gives that touch to whatever takes it
 * first, so the page's pan keeps off that strip, and a second one hears of it there: up and down it takes the page
 * along as anywhere else, and across it leaves the finger to the way back.
 */

/** iOS: how far into the screen its swipe back begins. */
const GOES_BACK = 16;
/** The least a finger moves (points) to take the page along. */
const MOVES = 6;

/** The page's own pan. */
export const ON_THE_PAGE = {
  minDistance: MOVES,
  ...(os === "ios" ? { hitSlop: { left: -GOES_BACK } } : {}),
};

/** The one on that strip. */
export const AT_ITS_EDGE = {
  enabled: os === "ios",
  hitSlop: { left: 0, width: GOES_BACK },
  activeOffsetY: [-MOVES, MOVES] as [number, number],
  failOffsetX: [-MOVES, MOVES] as [number, number],
};
