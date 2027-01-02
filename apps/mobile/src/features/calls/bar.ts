import { useIsFocused } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { TOUCH } from "@/ui/rhythm";

/** The height of the call's bar, under the status bar: a finger's. */
export const CALL_BAR = TOUCH;

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** One entry for each that holds it, and the room it takes. */
const held = { up: new Map<object, number>(), off: new Map<object, number>() };
function hold(what: keyof typeof held, height = 0) {
  const own = {};
  const tell = () => {
    for (const l of listeners) l();
  };
  held[what].set(own, height);
  tell();
  return () => {
    held[what].delete(own);
    tell();
  };
}

/** Said by a bar over the pages (a call's, a dropped connection's) while it is drawn: its height under the status bar. */
export const holdTopRoom = (height: number) => hold("up", height);
export const holdCallBar = () => holdTopRoom(CALL_BAR);

/**
 * What takes the whole screen, status bar and all (a computer lying down, slides shown), has no bar of the app's over
 * it. A page opened from it has.
 */
export function useNoTopBar(on: boolean) {
  const whole = useIsFocused() && on;
  useEffect(() => (whole ? hold("off") : undefined), [whole]);
}
const off = () => held.off.size > 0;
export const useTopBarOff = () => useSyncExternalStore(subscribe, off, off);

/** The room the bars take under the status bar: what lies over the screens' top starts below them. */
const room = () => [...held.up.values()].reduce((sum, height) => sum + height, 0);
export const useTopRoom = () => useSyncExternalStore(subscribe, room, room);
