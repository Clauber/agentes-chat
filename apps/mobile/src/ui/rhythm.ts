import { space } from "@agenteschat/tokens";
import { Platform } from "react-native";
import type { OS } from "./type-scale";

/**
 * The phone's page rhythm: a screen's content 16 from its sides, a card's content 16 inside it, a toolbar's controls
 * (Segmented, Filters) 32 tall with their target grown to a finger's (`TOUCH`), a card's rows 54 tall (`GROUPED_ROW`)
 * and a sheet's 58 (`SHEET_ROW`).
 */
export const SCREEN_X = 16;
/**
 * The spacing steps, the web's `--space-N` (4, 8, 12, 16, 24, 32): every padding, margin and gap is one of them.
 * `test/rhythm.test.ts` holds each file's count of other values to what it is (`spacing-ratchet.json`), never more.
 */
export const SPACE = space;
export const CARD_PAD = 16;
/** Side inset for a card in a conversation without bubbles. */
export const MESSAGE_CARD_X = 16;
/** Words, names, captions and card titles share a left edge in a bubble. */
export const BUBBLE_X = SPACE[3] + SPACE[1] / 2;
/** A request and a background job use the same text column and vertical rhythm. */
export const CHAT_CARD_EDGES = {
  bubbles: { x: BUBBLE_X, y: 10 },
  lines: { x: MESSAGE_CARD_X, y: SPACE[3] },
} as const;
/**
 * A request's own room (ADR 0273, addendum of 2026-12-22), the same from its words to its decision: on a page and over
 * the field 20 from its sides, clear of its round corners, and 16 from its top; in bubbles on the edge its bubbles'
 * words share.
 */
export const REQUEST_EDGES = {
  bubbles: { x: BUBBLE_X, y: SPACE[3] },
  lines: { x: SPACE[4] + SPACE[1], y: SPACE[4] },
} as const;
export const TOOL_H = 32;
/** A small control over a list in the message field's own surface: the words over Conversas, the round menu beside them. */
export const FLOAT = 40;
/**
 * A finger's target, the least a control answers to, per system: Apple's 44 points; Android's 48dp, the minimum its
 * accessibility guide asks of every control and the room Material 3 lays a control out in
 * (`minimumInteractiveComponentSize`). A smaller control grows to it with slop, or with room around it.
 */
export const TOUCH_OF: Readonly<Record<OS, number>> = { ios: 44, android: 48 };
/** The running system's `TOUCH_OF`. */
export const TOUCH = TOUCH_OF[Platform.OS === "android" ? "android" : "ios"];
/**
 * A row's measures in a screen's soft card (ADR 0339), the same on both systems: 54 tall with one line, 16 at the sides,
 * 10 above and below. A label that wraps starts where a one-line row's sits, its line (22 on iOS, 24 on Android) centred
 * in the row's 54. A face or a mark that leads a row stands in a 36 column, so the words and the hairline over the row
 * start together at 64. Screens that build a row of their own on these (a field, an editor's row) follow.
 */
export const GROUPED_ROW_OF = {
  ios: { minHeight: 54, padX: 16, padY: 10, gap: 12, tallPadY: (54 - 22) / 2, lead: 36 },
  android: { minHeight: 54, padX: 16, padY: 10, gap: 12, tallPadY: (54 - 24) / 2, lead: 36 },
} as const;
/** The running system's `GROUPED_ROW_OF`. */
export const GROUPED_ROW = GROUPED_ROW_OF[Platform.OS === "android" ? "android" : "ios"];
/** A row that lies straight on a sheet, with no card around it: a step taller, as nothing but air parts it from the next. */
export const SHEET_ROW = { minHeight: 58, tallPadY: GROUPED_ROW.tallPadY + 2 } as const;
/** An Android menu's corners, a step under a card's (`SOFT_RADIUS`): Compose's own 4 read as another app's beside it. */
export const ANDROID_MENU_CORNER = 20;

/**
 * A sheet's content sits 20 from its sides (every sheet: the ones a screen opens, their steps and the ones that are
 * routes), a step more than a screen's: its corners are rounder, and its title, its rows' words and its button share one
 * edge clear of them. 12 between its blocks (a title, a field, a list), and 24 from its top edge to the first of them,
 * clear of the grabber (iOS's 5 tall and 5 down, Android's 4 tall and 10 down).
 */
export const SHEET_X = 20;
export const SHEET_GAP = 12;
export const SHEET_TOP = 24;
/** The picture that may lead a sheet's head, one size for all of them: a face, an app's logo. */
export const SHEET_PICTURE = 44;
