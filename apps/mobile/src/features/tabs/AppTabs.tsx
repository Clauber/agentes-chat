import { useIsFocused } from "expo-router";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type HostInstance, Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { composerGlass } from "@/ui/field-surface";
import { liquidHere } from "@/ui/Glass";
import { AndroidTabsShown } from "@/ui/navigation";
import { os } from "@/ui/Text";
import { useToastAnchor } from "@/ui/Toast";
import { type Foot, TabFoot } from "@/ui/tab-foot";
import { useTheme } from "@/ui/theme";
import { MenuHost } from "../menu/MenuHost";
import { BottomBar } from "./BottomBar";
import { BAR, barParts, barRoom } from "./bar";
import { BarContext, type BarControl, createBarControl, useBarState } from "./control";
import { PlaceTabs, showTab } from "./PlaceTabs";
import { SEARCH_MOVES, useBarMotion } from "./use-bar-motion";

const ANDROID = Platform.OS === "android";

export interface AppTabsProps {
  /** Unread conversations, and what waits on you. */
  chats: number;
  waiting: number;
}

/**
 * The app's tabs and what stands around them: the bar at their foot is ours (`BottomBar`), over the system's tabs with
 * their own bar hidden, which hold each place's screen and its stack (`PlaceTabs`). Under them all is the menu
 * (`MenuHost`). The same on every screen: on a phone they are the window, on a large one its column (ADR 0212).
 *
 * What the bar shows reaches it as counts, and what moves it stays on the UI thread (`useBarMotion`): the tabs are
 * drawn again for neither.
 */
export function AppTabs({ chats, waiting }: AppTabsProps) {
  const { bottom } = useSafeAreaInsets();
  const glass = composerGlass(liquidHere, useTheme());
  const [control] = useState(createBarControl);
  const parts = useMemo(() => barParts(os, bottom), [bottom]);
  const motion = useBarMotion(control, parts, glass);
  const host = useRef<HostInstance>(null);
  useLayoutEffect(() => control.tabs.hand((route) => showTab(host.current, route)), [control]);
  const foot = useMemo<Foot>(
    () => ({ height: barRoom(os, bottom, parts), bar: motion.foot }),
    [bottom, parts, motion.foot],
  );
  const tabs = <PlaceTabs host={host} />;
  return (
    <BarContext.Provider value={control}>
      <TabFoot.Provider value={foot}>
        {ANDROID ? <ToastRoom control={control} height={parts.top} lift={parts.field - BAR.gap} /> : null}
        <MenuHost>
          {ANDROID ? <Under control={control}>{tabs}</Under> : tabs}
          <BottomBar control={control} motion={motion} parts={parts} glass={glass} chats={chats} waiting={waiting} />
        </MenuHost>
      </TabFoot.Provider>
    </BarContext.Provider>
  );
}

/**
 * Android: what the search and "New" cover is out of TalkBack's reach, and not drawn once the search's page is whole
 * over it; it is back in the frame that closes the search. The iPhone reads the bar's layer alone, as a modal. A native
 * view at all times (`collapsable`), so the tabs never move from one parent to another.
 */
function Under({ control, children }: { control: BarControl; children: ReactNode }) {
  const covered = useBarState(control, (s) => s.searching);
  const veiled = useBarState(control, (s) => s.make !== null);
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (!covered) return;
    const timer = setTimeout(() => setWhole(true), 2 * SEARCH_MOVES.duration);
    return () => {
      clearTimeout(timer);
      setWhole(false);
    };
  }, [covered]);
  return (
    <View
      collapsable={false}
      style={[styles.fill, covered && whole ? styles.unseen : null]}
      aria-hidden={covered || veiled}
    >
      {children}
    </View>
  );
}

/**
 * Android: while the tabs are in view (no screen pushed over them), the snackbar keeps over the bar, and over the
 * search's field, or what is written there, where that rides the keyboard (`lift`). A leaf of its own that draws
 * nothing: the tabs read no focus.
 */
function ToastRoom({ control, height, lift }: { control: BarControl; height: number; lift: number }) {
  const focused = useIsFocused();
  const rides = useBarState(control, (s) => s.searching || s.make === "write");
  const tabsShown = useContext(AndroidTabsShown);
  useLayoutEffect(() => {
    if (focused && tabsShown) tabsShown.current = true;
  }, [focused, tabsShown]);
  useToastAnchor(focused ? { height, ridesKeyboard: rides, keyboardLift: lift } : null);
  return null;
}

const styles = StyleSheet.create({ fill: { flex: 1 }, unseen: { opacity: 0 } });
