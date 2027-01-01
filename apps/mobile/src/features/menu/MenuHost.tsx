import { useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useFocusEffect } from "expo-router/react-navigation";
import { type ReactNode, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Platform, Pressable, StyleSheet, useWindowDimensions } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PERF_BENCH } from "@/lib/perf-bench";
import { useContentWidth, useInList } from "@/ui/area";
import { displayCornerRadius } from "@/ui/display-corner";
import { haptics } from "@/ui/haptics";
import { withAlpha } from "@/ui/palette";
import { closeWaitingRows } from "@/ui/swipe-open";
import { TextCap } from "@/ui/text-scale";
import { Paper, useTheme } from "@/ui/theme";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { columns } from "../columns/store";
import { useAfterLaunch } from "../launch/after-launch";
import { WORKSPACES_ACROSS } from "../me/WorkspacesPages";
import { stage } from "../preview/stage";
import { useOrgId } from "../shared/hooks";
import { useBarControl } from "../tabs/control";
import { MenuContext, type MenuControl } from "./control";
import { lift, menuWidth, PICK_MS, progress } from "./logic";
import { MenuPanel } from "./MenuPanel";
import { type Home, settle } from "./settle";
import { usePull } from "./usePull";

const IOS = Platform.OS === "ios";
/** The home's corners beside the menu: the iPhone's own; Material's largest container's on Android and in a column. */
const LARGEST_CORNER = 28;
const LEAST_CORNER = 12;
/** The panel's views are made this long after the app is in view, a tap going first, so the first pull has them. */
const DRAWN_AFTER_MS = 500;
/** Left by the menu for another screen, it goes back over its place once that screen covers it. */
const COVERED_MS = 600;
const TABS_ROUTE = "(tabs)";

/**
 * The menu under the app's four places (ADR 0035, addendum of 2026-12-22; ADR 0339): the workspaces, the places of the
 * one you are in and you. The tabs lie over it and slide off to the right, under the finger that pulls the place in
 * front or at a tap on its name; a strip of it stays in sight, and a tap on that, a pull to the left or Android's back
 * brings it over again.
 *
 * On a large window it lies under them in their column (ADR 0212), at the column's width, and a finger on the page beside
 * closes it too. Its own state redraws the panel alone: the tabs keep their elements. The home moves by a transform on
 * the UI thread; its corners, edge and hush are the same frame's. The panel is made a moment after the launch, hidden,
 * and reads what it shows from the first touch that may open it.
 *
 * One view holds the tabs, moves and clips them: the iPhone's test tools (XCTest, and what stands on it) stop reading a
 * screen some 60 views deep, and Conversas' widgets are near it.
 */
export function MenuHost({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { colors, scheme, reducedMotion } = useTheme();
  const { height } = useWindowDimensions();
  const screen = useContentWidth();
  const inList = useInList();
  const insets = useSafeAreaInsets();
  const orgId = useOrgId();
  const queries = useQueryClient();
  const navigation = useNavigation();
  const launched = useAfterLaunch();
  const width = menuWidth(screen);

  const x = useSharedValue(0);
  const awake = useSharedValue(false);
  const shown = useSharedValue(1);
  const [open, setOpen] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [live, setLive] = useState(false);

  const home = useMemo<Home>(
    () => ({ x, width, awake, fades: reducedMotion, shown, told: setOpen }),
    [x, width, awake, reducedMotion, shown],
  );
  const wake = useCallback(() => {
    setLive(true);
    // The other workspaces' unread, asked again when it is old by now.
    void queries.refetchQueries({ queryKey: [WORKSPACES_ACROSS], type: "active", stale: true });
  }, [queries]);
  const openMenu = useCallback(() => {
    closeWaitingRows();
    wake();
    settle(home, true, 0);
  }, [wake, home]);
  const close = useCallback(() => settle(home, false, 0), [home]);
  /** Over its place at once, with nobody looking: another screen covers it. */
  const rest = useCallback(() => {
    x.set(0);
    awake.set(false);
    setOpen(false);
  }, [x, awake]);

  const menu = useMemo<MenuControl>(() => ({ ...home, open: openMenu, close, wake }), [home, openMenu, close, wake]);
  const pan = usePull(menu, { opening: false, enabled: open });

  // A measuring build's preview opens it and closes it with nobody at the screen.
  useEffect(() => {
    if (!PERF_BENCH) return;
    stage.menu = menu;
    return () => {
      if (stage.menu === menu) stage.menu = null;
    };
  }, [menu]);

  useEffect(() => {
    if (!launched || drawn) return;
    const timer = setTimeout(() => startTransition(() => setDrawn(true)), DRAWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [launched, drawn]);

  // The window changed under it open: the home stays at the menu's side.
  const wasWidth = useRef(width);
  useEffect(() => {
    const changed = wasWidth.current !== width;
    wasWidth.current = width;
    if (open && changed) x.set(width);
  }, [open, width, x]);

  // Another screen pushed over the tabs (a place picked here, a notice tapped), or their column put away: the menu isn't
  // what they come back to. A sheet over it leaves the tabs in front of their stack, and the menu as it was. Heard while
  // it is open alone: a conversation opened over the tabs runs nothing here.
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stay = () => clearTimeout(timer);
    const offBlur = navigation.addListener("blur", () => {
      stay();
      timer = setTimeout(() => {
        const stack = navigation.getState();
        if (inList || (stack && stack.routes[stack.index]?.name !== TABS_ROUTE)) rest();
      }, COVERED_MS);
    });
    const offFocus = navigation.addListener("focus", stay);
    return () => {
      stay();
      offBlur();
      offFocus();
    };
  }, [open, inList, navigation, rest]);

  // Another place than the one it was opened from, or the search, brought to the front from elsewhere (a notice, a
  // link): it comes whole over the menu.
  const isOpen = useRef(open);
  isOpen.current = open;
  const bar = useBarControl();
  useEffect(() => {
    if (!open || !bar) return;
    const from = bar.get().tab;
    return bar.subscribe(() => {
      const { tab, searching } = bar.get();
      if (searching || tab !== from) close();
    });
  }, [open, bar, close]);

  // Beside a page, a finger on that page goes on with it: the places come back over the menu meanwhile.
  useEffect(() => (open && inList ? columns.onPage(close) : undefined), [open, inList, close]);

  useFocusEffect(
    useCallback(() => {
      if (!open) return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        close();
        return true;
      });
      return () => back.remove();
    }, [open, close]),
  );

  // A workspace picked: once its home is drawn and the plate has reached it, the home comes back as that one's. One
  // chosen anywhere else (the sheet, a notice) finds the menu closed, and nothing of the home moves.
  const pickedAt = useRef(0);
  const onPick = useCallback(() => {
    pickedAt.current = Date.now();
  }, []);
  const at = useRef(orgId);
  useEffect(() => {
    if (at.current === orgId) return;
    at.current = orgId;
    // The one left is one of the others now, with what was read there.
    void queries.invalidateQueries({ queryKey: [WORKSPACES_ACROSS] });
    const timer = setTimeout(
      () => {
        if (isOpen.current) close();
      },
      Math.max(0, PICK_MS - (Date.now() - pickedAt.current)),
    );
    return () => clearTimeout(timer);
  }, [orgId, close, queries]);

  const corner =
    IOS && !inList ? Math.max(LEAST_CORNER, displayCornerRadius("ios", screen, height, insets.bottom)) : LARGEST_CORNER;
  const dark = scheme === "dark";
  const host = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const under = useAnimatedStyle(() => ({ opacity: x.get() > 0 ? 1 : 0 }));
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const rounded = useAnimatedStyle(() => ({ borderRadius: corner * lift(x.get()) }));
  const edge = useAnimatedStyle(() => ({ opacity: lift(x.get()), borderRadius: corner * lift(x.get()) }));
  const hush = useAnimatedStyle(() => ({ opacity: progress(x.get(), width) }));

  return (
    <MenuContext.Provider value={menu}>
      <GestureDetector gesture={pan}>
        <Animated.View collapsable={false} style={[styles.fill, { backgroundColor: colors.bg }, host]}>
          <Animated.View
            style={[styles.under, { width }, under]}
            pointerEvents={open ? "auto" : "none"}
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? "auto" : "no-hide-descendants"}
            onAccessibilityEscape={close}
          >
            {drawn || live ? (
              <TextCap max={CONTENT_MAX_SCALE}>
                <Paper>
                  <MenuPanel
                    x={x}
                    width={width}
                    under={corner}
                    awake={awake}
                    open={open}
                    live={live}
                    onPick={onPick}
                    close={close}
                  />
                </Paper>
              </TextCap>
            ) : null}
          </Animated.View>
          {IOS && !dark ? (
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.shade, { backgroundColor: colors.bg }, place, edge]}
            />
          ) : null}
          {/* Open, nothing in the home hears the finger: a row's own swipe would go with the pull that closes the menu
              (Android looks for gestures under the strip's button too). */}
          <Animated.View
            style={[styles.fill, styles.clip, place, rounded]}
            pointerEvents={open ? "none" : "auto"}
            accessibilityElementsHidden={open}
            importantForAccessibility={open ? "no-hide-descendants" : "auto"}
          >
            {children}
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.ink, dark ? 0.07 : 0.05) }, hush]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                styles.edge,
                { borderColor: withAlpha(colors.ink, dark ? 0.22 : 0.1) },
                edge,
              ]}
            />
          </Animated.View>
          {/* Over the strip of the home in sight, always there to follow it: what it holds comes and goes. */}
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, place]}>
            {open ? (
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel={t("mobile.menu.close")}
                onPress={() => {
                  haptics.light();
                  close();
                }}
              />
            ) : null}
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </MenuContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  under: { position: "absolute", left: 0, top: 0, bottom: 0 },
  clip: { overflow: "hidden", borderCurve: "continuous" },
  edge: { borderWidth: StyleSheet.hairlineWidth, borderCurve: "continuous" },
  // The system's own shadow (a path of the rounded shape), not a picture of a screen this size.
  shade: {
    borderCurve: "continuous",
    shadowColor: "#0d0d0f",
    shadowOpacity: 0.1,
    shadowRadius: 13,
    shadowOffset: { width: -4, height: 0 },
  },
});
