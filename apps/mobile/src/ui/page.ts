import type { OS } from "./type-scale";

/**
 * The sides of a page that is read down its whole width: a conversation, and Conversas' list of them (ADR 0035,
 * addendum of 2026-12-22). A step more air than a screen's 16 (`SCREEN_X`): nothing else frames its words.
 */
export const PAGE_X = 20;

/** The narrowest of the large iPhones (Plus, Max, Air). */
const LARGE_IPHONE = 414;
/** What the system keeps at each side of a bar before what stands in it: an iPhone more on a large screen, an iPad less. */
export function barSide(os: OS, width: number, pad: boolean): number {
  if (os === "android") return 16;
  if (pad) return 10;
  return width >= LARGE_IPHONE ? 20 : 16;
}

/** What the buttons of an iPad's window take at the start of its bar, where it has them (`useBarStart`). */
export const WINDOW_BUTTONS = 68;

/** Your photo at the end of a place's bar on an iPhone, and a finger's room around it. */
export const BAR_PHOTO = 36;
const PHOTO_ROOM = 44;
/** That room, by what the bar keeps past it: the photo ends over the end of what the list holds. */
export function photoRoom(side: number): { width: number; paddingEnd: number } {
  const paddingEnd = PAGE_X - side;
  return { width: Math.max(PHOTO_ROOM, BAR_PHOTO + paddingEnd), paddingEnd };
}
