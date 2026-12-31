/**
 * A row's swipe, as numbers and decisions (pure; the worklets run on the UI thread): where it may start, what it
 * uncovers on the iPhone, and what letting go does. `SwipeRow` moves the row with them.
 */

/** Keep the system back gesture free. On Android it can start from either edge. */
export function swipeInsets(android: boolean) {
  return android ? { left: -32, right: -32 } : { left: -24 };
}

/**
 * The row takes a move this far to its side, and gives it up once the finger went `SWIPE_OFF` up or down first: a scroll
 * that drifts stays a scroll. A row that waits open takes a shorter one, so a drag back is its own before it is the
 * screen's (Conversas' pull to the menu takes 12, `features/menu`).
 */
const SIDEWAYS = { ios: 12, android: 16 } as const;
const SIDEWAYS_OPEN = 9;
export const SWIPE_OFF = 8;
export const swipeSlop = (android: boolean, open: boolean): number =>
  open ? SIDEWAYS_OPEN : SIDEWAYS[android ? "android" : "ios"];

/**
 * Where a drag takes hold of what stands `at`: the points it took to be a drag (`slop`) are left out, so nothing jumps
 * as it starts, and past them the finger is followed point for point. `went` is how far it is from where it came down: a
 * quick one is well past the slop by the first event, and the iPhone's gesture starts its own count over as it is taken
 * (`counted`, its translation then), so what it had gone by then would be lost and what it drags left that far behind.
 */
export function holdFrom(at: number, went: number, counted: number, slop: number): number {
  "worklet";
  return at + went - Math.max(-slop, Math.min(slop, went)) - counted;
}
// Gesture Handler takes a numeric bound on each side. Keep an unused direction outside the screen.
const OUT_OF_REACH = 1e6;

/**
 * Where the drag starts, to the left and to the right: a closed row leaves a pull toward a side with nothing on it to
 * the screen, even when a fast event crosses both thresholds. A row waiting open needs both, one of them to close it.
 */
export function swipeOffsets(
  android: boolean,
  hasLeft: boolean,
  hasRight: boolean,
  open: boolean,
): [toLeft: number, toRight: number] {
  const start = swipeSlop(android, open);
  return [open || hasRight ? -start : -OUT_OF_REACH, open || hasLeft ? start : OUT_OF_REACH];
}

/** How wide a key is with the row resting open on it. The keys stand side by side with no air: one strip, edge to edge. */
export const KEY_W = 76;
/** A key's word stands under its icon in a row this tall; a shorter one shows the icon alone. */
export const WORD_FROM = 56;
/** The letters that fit in a key, at the one size the words have. */
export const WORD_MAX = 10;
/** A key is this wide before its icon and word start to come in. */
const COMES_IN = 20;

/** Where a row rests open on this many keys. */
export const keysWidth = (count: number): number => count * KEY_W;

/**
 * Where the key at this place stands (from the edge, 0: the outermost) with the row `moved` off its `count` keys: they
 * share what it uncovers, so color fills all of it wherever the finger is. Once letting go would do it the outermost has
 * the whole of it (`taken`, 0 to 1), and the others wait under it.
 */
export function keySpan(moved: number, count: number, place: number, taken: number): { end: number; width: number } {
  "worklet";
  const width = Math.max(0, moved) / count;
  return place === 0 ? { end: 0, width: width + (moved - width) * taken } : { end: place * width, width };
}

/** How much of a key's icon and word shows at this width, 0 to 1. */
export function keyShown(width: number): number {
  "worklet";
  return Math.max(0, Math.min(1, (width - COMES_IN) / (KEY_W - COMES_IN)));
}

/**
 * Where the middle of a key's icon and word stands, from the edge: the middle of the key, and beside the row once it has
 * the whole way, so it goes with the finger.
 */
export function keyMiddle(width: number, taken: number): number {
  "worklet";
  return width / 2 + Math.max(0, (width - KEY_W) / 2) * taken;
}

/**
 * Whether letting go does the outermost key at once: past 62% of the row's width, or 140 past its keys where that comes
 * first (one key, a wide row), never before they all show. A finger resting on the line never flickers it.
 */
export function fullSwipe(moved: number, open: number, row: number, was: boolean): boolean {
  "worklet";
  const line = Math.max(open + 24, Math.min(row * 0.62, open + 140));
  return moved >= line - (was ? 24 : 0);
}

/** A row whose keys all have to be pressed (none is a full swipe's): past them it follows the finger at a third. */
export function heldAt(moved: number, open: number): number {
  "worklet";
  return moved <= open ? moved : open + (moved - open) / 3;
}

/**
 * Let go short of that: whether the row waits open on its keys. A flick decides; else a whole key uncovered opens it
 * (half the way with one key alone) and as much of the way back closes it (`was`: it waited open). Whoever sees the key
 * they came for finds it there once the finger lifts.
 */
export function staysOpen(moved: number, speed: number, open: number, was: boolean): boolean {
  "worklet";
  if (Math.abs(speed) > 350) return speed > 0;
  const turns = Math.min(open / 2, KEY_W);
  return moved > (was ? open - turns : turns);
}

/**
 * Android: Material 3's swipe to act (SwipeToDismissBox). Letting go past 56, its default positional threshold, or with a
 * fling that would cross it, does the row's one action on that side.
 */
export const ACT_AT = 56;
/** How far a fling carries, in seconds of travel at the speed it is let go at. */
const TOSS_S = 0.05;

/** Whether a swipe stands past the line that acts. A small reversal near it shouldn't play another tick. */
export function swipeArmed(moved: number, line: number, was: boolean): boolean {
  "worklet";
  return moved >= line - (was ? 12 : 0);
}

/** Whether letting go acts. */
export function swipeActs(moved: number, speed: number, armed: boolean): boolean {
  "worklet";
  return swipeArmed(moved + speed * TOSS_S, ACT_AT, armed);
}
