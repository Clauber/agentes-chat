import { findNodeHandle, type GestureResponderEvent, type HostInstance } from "react-native";
import { fingerMenu, type Pressed } from "./finger-menu";

/** The pressable part a finger landed on last, and what it became. */
export interface Touch {
  part: HostInstance;
  page: { x: number; y: number };
  /** When it was told as a press or as a hold; null until then (a finger that scrolls never is). */
  told: { at: number; held: boolean } | null;
  event: object;
}

/** How soon after a press something still answers it (ms). Later the app asks on its own, from no place at all. */
const ANSWERS_MS = 1000;

let last: Touch | null = null;

/** A finger landed (`useTap`). Of the parts one landing reaches, the innermost hears it first: the one it presses. */
export function touchLanded({ currentTarget: part, nativeEvent }: GestureResponderEvent) {
  if (last?.event === nativeEvent || typeof part !== "object") return;
  last = { part, page: { x: nativeEvent.pageX, y: nativeEvent.pageY }, told: null, event: nativeEvent };
}

/** It is told as a press, or as a hold (`held`). A press no finger made (TalkBack's) comes from no place. */
export function touchTold({ nativeEvent }: GestureResponderEvent, held = false) {
  const { identifier }: Partial<GestureResponderEvent["nativeEvent"]> = nativeEvent;
  if (identifier === undefined) last = null;
  else if (last) last.told = { at: Date.now(), held };
}

/** The finger that landed is held, told by a gesture of the app's own, which has no press event to say it with. */
export function touchHeld() {
  if (last) last.told = { at: Date.now(), held: true };
}

/** What comes next answers something no finger of ours pressed (a native bar's button): no place to grow from. */
export function forgetTouch() {
  last = null;
}

/**
 * The press that what opens now answers, once: what it asks next has no press of its own. None where the system has no
 * menu to grow from it.
 */
export function takeTouch(): Touch | null {
  const touch = last;
  last = null;
  return fingerMenu && touch?.told && Date.now() - touch.told.at <= ANSWERS_MS ? touch : null;
}

/** Where the part it pressed stands in the window now; null when it is gone. */
export async function placeOf({ part, page, told }: Touch): Promise<Pressed | null> {
  const tag = findNodeHandle(part);
  const at = tag == null ? null : await fingerMenu?.place(tag).catch(() => null);
  if (!at) return null;
  // The finger's own point, by the part's corner as React Native measures it: in a sheet, both from the sheet's corner.
  const corner = await new Promise<{ x: number; y: number }>((measured) =>
    part.measureInWindow((x, y) => measured({ x, y })),
  );
  const finger = { x: at.x + page.x - corner.x, y: at.y + page.y - corner.y };
  return { part: at, finger, held: Boolean(told?.held) };
}
