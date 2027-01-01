import { createContext, useSyncExternalStore } from "react";
import type { SharedValue } from "react-native-reanimated";

/** The page's color at the foot of a list: a gradient this tall from the screen's bottom edge up, its stops top down. */
export interface GroundStops {
  height: number;
  alphas: readonly number[];
  locations: readonly number[];
}

/** Where a list stands: `y` from its top, of the `end` it can go to. */
export interface ListAt {
  y: number;
  end: number;
}

/** What the bar at the foot of the tabs (`features/tabs`) and the root over it say to each other. */
export interface FootBar {
  /** How far over its place its field stands, in points (under it: negative). On the UI thread. */
  lift: SharedValue<number>;
  /** Where the list in front stands, set as it moves by the root it is of. On the UI thread. */
  list: SharedValue<ListAt | null>;
  /** Whether the search it opens stands over the roots. */
  covered: { get: () => boolean; subscribe: (listener: () => void) => () => void };
  /** Hands over how the list in front goes to its top (a tap on the place it is), and takes back what forgets it. */
  onTop: (run: () => void) => () => void;
  /** Where the system's bar over the root in front ends, from the window's top. */
  tops: (end: number) => void;
  /** What it stands on over a list, in the root's own color. */
  ground: GroundStops;
}

/** What the tab roots keep at their foot: the bar, and the room their lists leave for it at their end (`height`). */
export interface Foot {
  height: number;
  bar: FootBar;
}

/** None outside the tabs. */
export const TabFoot = createContext<Foot | null>(null);

const never = () => () => {};
const no = () => false;

/** Whether the bar's search stands over this root: what is under it holds still. */
export const useCovered = (bar: FootBar | undefined): boolean =>
  useSyncExternalStore(bar ? bar.covered.subscribe : never, bar ? bar.covered.get : no);
