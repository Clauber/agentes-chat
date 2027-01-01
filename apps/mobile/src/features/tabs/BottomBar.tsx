import { useIsFocused } from "expo-router";
import { memo, useEffect } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { PERF_BENCH } from "@/lib/perf-bench";
import { useInList } from "@/ui/area";
import { columns } from "../columns/store";
import { onPlaceAsked } from "../links/place-asked";
import { stage } from "../preview/stage";
import { useOrgId } from "../shared/hooks";
import { BarGlass, BarVeil } from "./BarGlass";
import { BarPlaces } from "./BarPlaces";
import { BAR_BOX, type BarParts } from "./bar";
import { type BarControl, useBarState } from "./control";
import { SearchLayer } from "./SearchLayer";
import type { BarMotion } from "./use-bar-motion";

export interface BottomBarProps {
  control: BarControl;
  motion: BarMotion;
  parts: BarParts;
  glass: boolean;
  /** Unread conversations, and what waits on you: a dot on their places. */
  chats: number;
  waiting: number;
}

/**
 * The bar at the foot of the phone's tabs (ADR 0035, addendum of 2026-12-22), over them and moving with them: the
 * search's field over the four places. Reading down a list the places step aside and the field comes down to their
 * line; the search opens from the field, on the keyboard, over whatever place is in front, and the field's glass grows
 * into what there is to start (`BarGlass`, ADR 0339). It draws over the tabs and holds none of them, so nothing it does
 * draws a root again.
 *
 * Its box is a native view at all times (`collapsable`): one that only lays out is none until it is a modal, and as
 * the search opened its children, the focused field among them, were moved into the new one, which took the keyboard
 * down on the iPhone.
 */
export const BottomBar = memo(function BottomBar({ control, motion, parts, glass, chats, waiting }: BottomBarProps) {
  const searching = useBarState(control, (s) => s.searching);
  const alone = useBarState(control, (s) => s.searching || s.make !== null);
  const { lift } = motion;
  const rides = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }), [lift]);
  return (
    <View collapsable={false} pointerEvents="box-none" accessibilityViewIsModal={alone} style={StyleSheet.absoluteFill}>
      {searching ? <SearchLayer control={control} motion={motion} parts={parts} /> : null}
      <BarPlaces control={control} motion={motion} parts={parts} chats={chats} waiting={waiting} />
      <BarVeil control={control} motion={motion} />
      {/* As tall as the screen: Android hears no press past the box of what holds it. */}
      <Animated.View pointerEvents="box-none" style={[BAR_BOX, styles.tall, rides]}>
        <BarGlass control={control} motion={motion} parts={parts} glass={glass} />
      </Animated.View>
      <BarEnds control={control} />
    </View>
  );
});

/**
 * What puts the search and "New" away besides their ×, in a leaf that draws nothing: another workspace, whatever goes to
 * one of the places by its name, and Android's back (the search hears its own). A screen opened from the search leaves
 * it as it was, to come back to, its keyboard down. In a large window's column, what "New" offers is done with as the
 * person goes on with the page or puts the list away.
 */
function BarEnds({ control }: { control: BarControl }) {
  const focused = useIsFocused();
  const orgId = useOrgId();
  const making = useBarState(control, (s) => s.make !== null);
  useEffect(() => {
    if (!making || !focused) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      control.leave();
      return true;
    });
    return () => back.remove();
  }, [making, focused, control]);
  useEffect(() => {
    if (!focused) control.field.get()?.blur();
  }, [focused, control]);
  const inList = useInList();
  const offers = useBarState(control, (s) => s.make === "all");
  useEffect(() => {
    if (inList && offers) return focused ? columns.onPage(control.picked) : control.picked();
  }, [inList, offers, focused, control]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the workspace is what ends it
  useEffect(() => () => control.close(), [orgId, control]);
  useEffect(() => onPlaceAsked(control.linked), [control]);
  // A measuring build's preview types and leaves the search with nobody at the screen.
  useEffect(() => {
    if (!PERF_BENCH) return;
    stage.search = {
      focus: () => control.field.get()?.focus(),
      type: control.type,
      cancel: control.close,
    };
    return () => {
      stage.search = null;
    };
  }, [control]);
  return null;
}

const styles = StyleSheet.create({ tall: { top: 0 } });
