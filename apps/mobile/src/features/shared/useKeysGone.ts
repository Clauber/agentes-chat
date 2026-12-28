import { useEffect } from "react";
import { Keyboard } from "react-native";
import { useLatest } from "./parts";

/** By now a keyboard that was leaving as the field opened has left, and one that is up is the field's own. */
const SETTLE_MS = 600;

/**
 * Tells once the keyboard of the field it is used in has gone. Android's Back puts the keyboard away and leaves the
 * field its focus: writing ends with either. A keyboard that was already leaving as the field opened isn't its own, so
 * going from one field to the next ends neither.
 */
export function useKeysGone(gone: () => void) {
  const tell = useLatest(gone);
  useEffect(() => {
    let up = false;
    const shown = Keyboard.addListener("keyboardDidShow", () => {
      up = true;
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      if (up) tell();
    });
    const settled = setTimeout(() => {
      up ||= Keyboard.isVisible();
    }, SETTLE_MS);
    return () => {
      shown.remove();
      hidden.remove();
      clearTimeout(settled);
    };
  }, [tell]);
}
