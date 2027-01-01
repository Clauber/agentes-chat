import type { OS } from "./type-scale";

/**
 * The sides of a page that is read down its whole width: a conversation, and Conversas' list of them (ADR 0035,
 * addendum of 2026-12-22). A step more air than a screen's 16 (`SCREEN_X`): nothing else frames its words.
 */
export const PAGE_X = 20;

/** As wide as the narrowest of the large iPhones (Plus, Max, Air). */
const LARGE_IPHONE = 414;
/** What the system keeps at each side of a bar that wide before what stands in it: an iPhone more in a large one, an iPad less. */
export function barSide(os: OS, width: number, pad: boolean): number {
  "worklet";
  if (os === "android") return 16;
  if (pad) return 10;
  return width >= LARGE_IPHONE ? 20 : 16;
}
