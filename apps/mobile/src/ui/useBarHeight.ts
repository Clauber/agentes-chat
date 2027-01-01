import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { iphoneBar } from "./bar-size";

const IPHONE = Platform.OS === "ios" && !Platform.isPad;

/**
 * Where the stack's bar over this screen ends, from its first frame on (`iphoneBar`): Android's toolbar is taller than
 * the iPhone's bar. 0 where no stack has one (a peek), where `useHeaderHeight` throws. `titled`: whether anything of the
 * system's stands at its top, a title or a button at its start.
 */
export function useBarHeight(titled = true): number {
  const said = useContext(HeaderHeightContext) ?? 0;
  const { top } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  return IPHONE ? iphoneBar(said, top, titled, Math.min(width, height)) : said;
}
