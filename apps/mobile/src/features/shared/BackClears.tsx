import { useIsFocused } from "expo-router";
import { useEffect } from "react";
import { BackHandler } from "react-native";

/**
 * Android's back takes a place's whole list back before it leaves the place, as messaging apps there do. It draws
 * nothing, and knows by itself whether the place is in front: the screen isn't drawn again for that.
 */
export function BackClears({
  filtered,
  onWhole,
}: {
  /** The list shows only some of what it holds. */
  filtered: boolean;
  /** Shows all of it again. */
  onWhole: () => void;
}) {
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused || !filtered) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onWhole();
      return true;
    });
    return () => sub.remove();
  }, [focused, filtered, onWhole]);
  return null;
}
