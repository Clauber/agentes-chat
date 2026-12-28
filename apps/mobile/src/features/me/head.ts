import { SPACE } from "@/ui/rhythm";

/** The pure part of your own page's head: how you stand in your sky, and what of it the bar takes when. */

/** Your status, one line of it: up and to the side of your photo, as if it said it. */
export const BUBBLE = 36;
/** Your photo, as large as an agent stands on its own page. */
export const PHOTO = 104;
/** What both take under the bar, their feet on your name. */
export const ROOM = BUBBLE + SPACE[3] + PHOTO;

/** Your sky: how far under the bar it goes, and over how much of its foot it melts into the page. */
export const SKY = { tall: ROOM + SPACE[6], melt: 130 } as const;
/** How far the page goes until your name is under the bar, which says it from there on. */
export const TAKES = ROOM + 18;
/** Over how much of that way your photo shrinks onto your name (`standing`). */
export const SHRINKS = ROOM + 6;

/** Where your status stands beside the photo's middle: what is left of the line, so much of it before and after. */
export const ASIDE = { before: 2.2, after: 1 } as const;
