import { NativeTabs, type NativeTabsProps } from "expo-router/native-tabs";
import { memo, type RefObject, useMemo } from "react";
import type { HostInstance } from "react-native";
import { os } from "@/ui/Text";
import { useTheme } from "@/ui/theme";
import { BAR_ROUTE, BAR_TABS } from "./bar";
import { keepsOwnInsets } from "./logic";

/** The places by their routes, and the search's, which only a link names: it opens over the conversations. */
const ROUTES = [...BAR_TABS.map((tab) => BAR_ROUTE[tab]), "search"] as const;

/**
 * One of the tabs, by its route, asked of their native view itself: in view on the next frame, as from a finger on the
 * system's own bar, since every tab's screen is there already. Only what is in view: React says the same a moment later
 * (`useGoToPlace`), and from then on what it says is what the view follows.
 */
export function showTab(host: HostInstance | null, route: string) {
  host?.setNativeProps({ navStateRequest: { selectedScreenKey: route, baseProvenance: 0 } });
}

/**
 * The places in the system's tabs, which keep each one's screen and stack: their own bar is hidden, ours stands in its
 * place (`BottomBar`). `host`: where their native view is kept, for whoever asks it for a place itself (`showTab`).
 */
export const PlaceTabs = memo(function PlaceTabs({ host }: { host: RefObject<HostInstance | null> }) {
  const { colors } = useTheme();
  // What is handed here goes to the tabs' native view as it is, a ref too (which the library's types leave out).
  const view = useMemo(() => ({ ref: host }) as NativeTabsProps["unstable_nativeProps"] & object, [host]);
  const ground = useMemo(() => ({ backgroundColor: colors.bg }), [colors.bg]);
  return (
    <NativeTabs hidden unstable_nativeProps={view} backgroundColor={colors.bg}>
      {ROUTES.map((route) => (
        <NativeTabs.Trigger
          key={route}
          name={route}
          contentStyle={ground}
          disableAutomaticContentInsets={keepsOwnInsets(os, route)}
        />
      ))}
    </NativeTabs>
  );
});
