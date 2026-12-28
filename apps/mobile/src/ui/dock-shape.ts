import type { GroundStops } from "./tab-foot";
import type { OS } from "./type-scale";

/**
 * The one glass at the foot of a page (ADR 0339), which takes the shape of what is in one's hands: what its agent may
 * be asked, the place to write it, a cell's words, a drawing's tools. Its measures and where it stands, pure, so the
 * tests read the rules; what the UI thread asks on a frame is a worklet. `Dock` draws it.
 */

/** In points. At rest it is the search's field at the tabs' foot once the places stepped aside: the same place and size. */
export const DOCK = {
  /** From the screen's sides. */
  side: 20,
  height: 48,
  /** Over the keyboard it takes nearly the screen's whole width, and stands this far from the keys. */
  keys: { side: 8, gap: 8 },
  /** Its ends are round until it is this tall twice over, then only its corners are. */
  corner: 27,
  /** Between it and what a page keeps clear of it. */
  air: 16,
} as const;

/** With no inset under it (an iPhone with a button, a phone whose system bar is hidden). */
const LEAST_FOOT = 12;

/**
 * How far over the screen's bottom edge what floats at its foot stands, on a phone whose bottom inset is `inset`. The
 * iPhone's home indicator is a line in the middle of its inset, so it reaches 8 into it, as the system's own bars do;
 * Android's inset holds its gesture bar or its three buttons.
 */
export const footOver = (os: OS, inset: number): number =>
  inset <= 0 ? LEAST_FOOT : os === "ios" ? Math.max(LEAST_FOOT, inset - 8) : inset + 4;

/** The room a page keeps at its end, so its last line rests clear of the glass (`height` 0 where it has none). */
export const dockRoom = (os: OS, inset: number, height: number = DOCK.height): number =>
  footOver(os, inset) + height + DOCK.air;

export const dockCorner = (height: number): number => Math.min(DOCK.corner, height / 2);

/**
 * How far over its place it stands with the keyboard `keyboard` tall from the screen's bottom edge, its own foot `rest`
 * over that edge: still until the keys come near, then as far from them all the way up and down.
 */
export function dockLift(keyboard: number, rest: number): number {
  "worklet";
  return Math.max(0, keyboard + DOCK.keys.gap - rest);
}

/** The page's color at the foot of what scrolls, by how far over the glass's top each stop stands (`[over, alpha]`). */
const GROUND = {
  // Rows still pass under the glass's upper edge: it is glass because something is seen through it. By the line of its
  // words they are nearly gone, and none is cut in half below it.
  glass: [
    [10, 0],
    [-8, 0.2],
    [-18, 0.6],
    [-28, 0.88],
    [-DOCK.height, 1],
  ],
  // A fill of its own: the rows are gone by the time they reach it. Its round ends show what is behind them, and a face
  // passing there drew a colored corner on it.
  solid: [
    [40, 0],
    [20, 0.4],
    [4, 0.9],
    [-6, 1],
  ],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;

/** What a glass whose top is `top` over the screen's bottom edge stands on, over what scrolls under it (`FootGround`). */
export function footGround(top: number, glass: boolean): GroundStops {
  const stops = glass ? GROUND.glass : GROUND.solid;
  const height = top + stops[0][0];
  return {
    height,
    alphas: [...stops.map(([, alpha]) => alpha), 1],
    locations: [...stops.map(([over]) => (stops[0][0] - over) / height), 1],
  };
}
