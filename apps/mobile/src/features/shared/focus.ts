import { useFocusEffect } from "expo-router/react-navigation";
import { useCallback, useState, useSyncExternalStore } from "react";

/** Whether a screen is the one in front, as its navigation told it last. */
export interface FocusTold {
  get: () => boolean;
  subscribe: (told: () => void) => () => void;
}

function createFocus() {
  let focused = false;
  const hear = new Set<() => void>();
  return {
    get: () => focused,
    subscribe(told: () => void) {
      hear.add(told);
      return () => void hear.delete(told);
    },
    set(now: boolean) {
      if (focused === now) return;
      focused = now;
      for (const told of [...hear]) told();
    },
  };
}

/**
 * The focus of the screen one is in, for who asks for it at the moment it matters: nothing is drawn as it changes.
 *
 * It is heard, never read from the router's context (`useIsFocused`). A conversation opened over the tabs changes that
 * context above every one of them, and React runs each part that reads it, the hidden places' too. One whose own answer
 * is the same is let off, unless what it reads changed meanwhile without a word (a list from the server gone old): then
 * it is drawn whole, behind the conversation coming in. A part that draws nothing may still read it.
 */
export function useFocusTold(): FocusTold {
  const [focus] = useState(createFocus);
  useFocusEffect(
    useCallback(() => {
      focus.set(true);
      return () => focus.set(false);
    }, [focus]),
  );
  return focus;
}

/** Whether the screen one is in is in front, for what looks different then: drawn again only as that changes. */
export function useFocusHeard(): boolean {
  const { subscribe, get } = useFocusTold();
  return useSyncExternalStore(subscribe, get);
}
