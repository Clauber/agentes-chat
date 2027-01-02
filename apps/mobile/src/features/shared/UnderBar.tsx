import { HeaderHeightContext } from "expo-router/react-navigation";
import { StatusBar, type StatusBarProps } from "expo-status-bar";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
// Not among the library's exports: what tells its Android toolbars that the status bar's room is taken above them.
import { EdgeInsetApplicationContext } from "react-native-screens/src/components/contexts/EdgeInsetApplicationContext";
import { needsHeaderBlur } from "@/lib/nav";
import { isPad } from "@/ui/area";
import { BAR_LOWERED, barGuessed, clockAtSide, DUO_BAR } from "@/ui/bar-size";
import { os } from "@/ui/Text";
import { useTopRoom } from "../calls/bar";

/** Whether a bar is over the pages, and the status bar's room, which it takes from them (null where none can be). */
const Over = createContext<{ up: boolean; status: number | null }>({ up: false, status: null });

/** How far under the page's top the system's bar starts under ours. */
const LOWERED = Platform.OS === "ios" && !needsHeaderBlur(Platform.OS, Platform.Version) ? BAR_LOWERED : 0;

/**
 * The pages, under a bar of the app's own while there is one (a call's, the dropped connection's): they are laid out
 * below it, native bars too, as below a taller status bar. The bar itself takes the status bar's room.
 */
export function UnderBar({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  const up = bar !== null;
  const insets = useSafeAreaInsets();
  const under = useMemo(() => (up ? { ...insets, top: 0 } : insets), [up, insets]);
  const edges = useContext(EdgeInsetApplicationContext);
  const taken = useMemo(() => (up ? { ...edges, topAlreadyApplied: true } : edges), [up, edges]);
  const out = useContext(Over);
  const status = out.up ? out.status : insets.top;
  const over = useMemo(() => ({ up: up || out.up, status }), [up, out.up, status]);
  return (
    <View style={styles.fill}>
      {bar}
      <View style={styles.fill}>
        <EdgeInsetApplicationContext.Provider value={taken}>
          <SafeAreaInsetsContext.Provider value={under}>
            <Over.Provider value={over}>{children}</Over.Provider>
          </SafeAreaInsetsContext.Provider>
        </EdgeInsetApplicationContext.Provider>
      </View>
    </View>
  );
}

/**
 * The system's bar over a page, as the stack tells where it ends (`told`, undefined with no stack): a moment after the page
 * is laid out. With a bar of the app's arriving or leaving, the page stood that long with its top in the wrong place, so
 * the number is read for what was there as it was told (`under`: a bar of the app's was over the page) and `moved` by what
 * the system's bar has moved by since.
 *
 * `status`: the top inset with no bar of the app's over the page; `top`: the one it has now. The system's tabs give their
 * places theirs a moment late. Under a bar of the app's, `lowered`: how far under the page's top the system's bar starts,
 * past the status bar's room, and `sooner`: how much nearer to it than with none.
 */
export function useSystemBar() {
  const height = useContext(HeaderHeightContext);
  const { up, status: room } = useContext(Over);
  const { top, left, right } = useSafeAreaInsets();
  const window = useWindowDimensions();
  const status = room ?? top;
  // A page opens on a guess from the inset it has: taken for the one of a page with no bar of ours over it. A part of the
  // page that comes later, under one, finds what the system told. Where nothing is lowered the two are the same number.
  const [told, setTold] = useState(() => {
    const under = up && LOWERED > 0 && !!height && !barGuessed(height, top, isPad());
    return { height, end: under || !height ? height : height - top + status, under };
  });
  let last = told;
  if (told.height !== height) {
    last = { height, end: height, under: up };
    setTold(last);
  }
  // The system's bar starts where the status bar ends, and an iPhone Duo's where it always does. Wider than tall, that one
  // and a phone lying down keep theirs in its place.
  const duo = os === "ios" && (status >= DUO_BAR.end || clockAtSide(os, { top: status, left, right }));
  const starts = duo ? (window.height > window.width ? DUO_BAR.top : 0) : status;
  const sooner = starts && starts - LOWERED;
  return {
    told: last.end,
    under: last.under,
    moved: last.under === up ? 0 : up ? -sooner : sooner,
    status,
    top: up ? 0 : top,
    lowered: up ? LOWERED : 0,
    sooner: up ? sooner : 0,
  };
}

/**
 * The status bar of a page with a ground of its own, while that ground lies behind it: under a bar, the bar's does, but
 * for an iPhone Duo's clock at the window's side, which is over the page.
 */
export function PageStatusBar(props: StatusBarProps) {
  const { left, right } = useSafeAreaInsets();
  const { status } = useContext(Over);
  const covered = useTopRoom() > 0 && !clockAtSide(os, { top: status ?? 0, left, right });
  return covered ? null : <StatusBar {...props} />;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
