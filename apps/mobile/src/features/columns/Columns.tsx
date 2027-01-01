import { type ReactNode, useLayoutEffect, useMemo, useState } from "react";
import {
  Dimensions,
  Platform,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import Animated, { useAnimatedStyle, useDerivedValue } from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { AreaContext, ListContext, TightContext } from "@/ui/area";
import { useTheme } from "@/ui/theme";
import { isStill, resetTo, routesUp, type StackNow, type StackRoute } from "../links/landing";
import { leaveHeldScreens, somethingHeld } from "../shared/hold-screen";
import { useLatest } from "../shared/parts";
import { ColumnsContext } from "./context";
import { Divider } from "./Divider";
import { Ground } from "./Ground";
import {
  type ColumnsShape,
  canPart,
  drags,
  keptIn,
  listWidth,
  type Parted,
  routeAddress,
  standsOf,
  takesWindow,
} from "./logic";
import { hiddenToReaders, Over, stackWithout, useOver } from "./Over";
import { columns, heard, useColumns, useListInSight } from "./store";
import { type Stand, useStand } from "./useStand";
import { useWindowColumns } from "./window";

/** What is read here of a screen's options. */
interface ScreenOptions {
  contentStyle?: StyleProp<ViewStyle>;
}
/** What the main stack hands whoever lays it out (its `layout`): its screens, and the stack drawn as on a phone. */
interface StackLayout {
  state: { index: number; routes: readonly StackRoute[] };
  descriptors: Readonly<Record<string, { render: () => ReactNode; options?: ScreenOptions } | undefined>>;
  navigation: {
    dispatch: (action: { type: string; payload: object; source?: string; target?: string }) => void;
    /** Tells a screen what its stack tells it. The router types it for one of no kind, which has nothing to tell. */
    emit: (event: never) => unknown;
    isFocused: () => boolean;
    getState: () => StackNow<StackRoute> & { key: string; routeNames: readonly string[] };
  };
  children: ReactNode;
}

const TABS = "(tabs)";
const IPHONE = Platform.OS === "ios" && !Platform.isPad;
const ONE: ColumnsShape = { kind: "one" };

/**
 * The app's stack on a large window (ADR 0212: the iPhone Duo open, a tablet): the places on the left, the very screens
 * a phone has under its pages, and what is opened from them beside them for as long as it is open, a divider between the
 * two to drag. Where there is little room, the places have the whole window until then.
 *
 * Nothing of a phone's way changes in it: what is opened slides in from the right and goes back with the same swipe and
 * the same button, in its own part of the window, over the places. The stack keeps its place in the tree whatever the
 * window does, so opening, folding or turning the device leaves what is open there as it was: its scroll, what is being
 * typed. The places are drawn again in their column.
 */
export function Columns(stack: StackLayout) {
  const [parts] = useState(() => canPart(IPHONE, Dimensions.get("screen")));
  return parts ? <InColumns {...stack} /> : stack.children;
}

function InColumns({ state, descriptors, navigation, children }: StackLayout) {
  const window = useWindowColumns();
  const { width } = useWindowDimensions();
  const routes = routesUp(state);
  const tabs = routes[0]?.name === TABS ? routes[0] : undefined;
  // A stack with no places under it (a link's first moment) is a phone's.
  const shape = tabs ? window : ONE;
  const front = routes.at(-1);
  const over = useOver(routes, shape.kind !== "one");
  const covered = front !== undefined && over.has(front.key);
  // Opened in a phone's window, it is the stack's own, which takes the large one whole for it.
  const whole = !covered && takesWindow(front?.name);
  const page = tabs ? routes.slice(1).find((r) => !over.has(r.key)) : undefined;
  useLayoutEffect(() => columns.window(shape), [shape]);
  useLayoutEffect(() => {
    columns.opened({
      page: page ? { address: routeAddress(page), key: page.key } : null,
      pushed: routes.slice(1).map((r) => r.key),
      whole: covered || whole,
    });
  });
  useLayoutEffect(() => columns.stands(navigation), [navigation]);

  const going = useColumns((n) => n.leaving) === page?.key;
  const open = page !== undefined && !going;
  const taken = useColumns((n) => n.taken) && page !== undefined && going;
  const way = shape.kind === "one" ? "upright" : shape.way;
  const kept = useColumns((n) => keptIn(n.lists, way));
  const { start, list } = standsOf(shape, width, { kept, open, whole });
  const stand = useStand({ shape, width, start, list, open, whole, taken, still: isStill(page?.params) });
  // What holds something not saved is asked first, in its place: held only since the finger took the divider, it is out
  // of sight by now and comes back.
  const close = useLatest(() => {
    if (somethingHeld()) columns.stays();
    leaveHeldScreens(() => {
      const now = navigation.getState();
      navigation.dispatch(resetTo(now, 0, routesUp(now).slice(0, 1)));
    });
  });
  // One element for as long as they are the same: where the two stand is not theirs to be drawn again for.
  const places = useMemo(() => (tabs && descriptors[tabs.key]?.render()) ?? null, [tabs, descriptors]);
  return (
    <ColumnsContext.Provider value={shape.kind !== "one"}>
      {shape.kind === "one" ? null : (
        <List
          shape={shape}
          width={stand.dragged ? listWidth(shape, kept.size) : list}
          end={stand.end}
          tight={stand.tight}
        >
          {places}
        </List>
      )}
      {shape.kind === "beside" ? (
        <Beside shape={shape} list={list} end={stand.end}>
          <Ground covered={open || covered} />
        </Beside>
      ) : null}
      <Pages
        start={stand.laid}
        at={stand.at}
        inColumns={shape.kind !== "one"}
        empty={page === undefined}
        covered={covered}
      >
        {stackWithout(children, over)}
      </Pages>
      {drags(shape) && open && !whole ? (
        <Divider
          shape={shape}
          start={start}
          column={listWidth(shape, kept.size)}
          stand={stand}
          covered={covered}
          onClose={close}
        />
      ) : null}
      {routes.map((r) =>
        over.has(r.key) ? (
          <Over
            key={r.key}
            front={r === front}
            ground={descriptors[r.key]?.options?.contentStyle}
            onIn={() => navigation.emit({ type: "transitionEnd", data: { closing: false }, target: r.key } as never)}
          >
            {descriptors[r.key]?.render()}
          </Over>
        ) : null,
      )}
    </ColumnsContext.Provider>
  );
}

const IN_LIST = heard("list");
const IN_PAGE = heard("page");

/**
 * The places, `width` wide at rest, up to `end` on their way: what of them is laid out by a number is laid out once, and
 * the rest goes with their end; what the system lays out in their bar is given their least (`tight`). Their own ground
 * runs under the page too, so nothing else shows between the two as they part. What goes on past the least they take is
 * covered by the page.
 */
function List({
  shape,
  width,
  end,
  tight,
  children,
}: {
  shape: Parted;
  width: number;
  end: Stand["end"];
  tight: number;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const window = useWindowDimensions().width;
  const insets = useSafeAreaInsets();
  const inSight = useListInSight();
  const column = width < window;
  const around = useMemo(() => (column ? { ...insets, right: 0 } : insets), [insets, column]);
  const most = shape.kind === "parts" ? window : shape.most;
  const { least } = shape;
  const now = useDerivedValue(() => Math.max(least, end.get()), [least]);
  const area = useMemo(() => ({ width, most, now }), [width, most, now]);
  const fits = useAnimatedStyle(() => ({ width: now.get() }));
  const ends = useAnimatedStyle(() => ({ left: end.get(), opacity: end.get() < window ? 1 : 0 }), [window]);
  return (
    <View
      collapsable={false}
      style={[styles.side, styles.end, { backgroundColor: colors.bg }]}
      pointerEvents={inSight ? "auto" : "none"}
      {...hiddenToReaders(!inSight)}
      {...IN_LIST}
    >
      <Animated.View collapsable={false} style={[styles.side, fits]}>
        <ListContext.Provider value={true}>
          <AreaContext.Provider value={area}>
            <TightContext.Provider value={tight}>
              <SafeAreaInsetsContext.Provider value={around}>{children}</SafeAreaInsetsContext.Provider>
            </TightContext.Provider>
          </AreaContext.Provider>
        </ListContext.Provider>
      </Animated.View>
      {/* Parted at a fold, nothing else has to say where the list ends. */}
      {shape.gap > 0 ? null : (
        <Animated.View pointerEvents="none" style={[styles.line, { backgroundColor: colors.separator }, ends]} />
      )}
    </View>
  );
}

/** What stands past the end of a list `list` wide at rest. */
function Beside({
  shape,
  list,
  end,
  children,
}: {
  shape: Parted;
  list: number;
  end: Stand["end"];
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const { least, gap } = shape;
  const area = useMemo(() => ({ width: width - list - gap, most: width - least - gap }), [width, list, least, gap]);
  const stands = useAnimatedStyle(() => ({ left: end.get() + gap }), [gap]);
  return (
    <Animated.View style={[styles.side, styles.end, stands]}>
      <AreaContext.Provider value={area}>{children}</AreaContext.Provider>
    </Animated.View>
  );
}

/**
 * The stack, over the whole window or what the list leaves of it, from `at`, laid out as from `start`. Drawn towards the
 * list, it covers what it leaves bare on the window's other side. With nothing open (`empty`) it is there for what opens
 * next, seen and touched through. `covered`: something takes the whole window over it.
 */
function Pages({
  start,
  at,
  inColumns,
  empty,
  covered,
  children,
}: {
  start: number;
  at: Stand["at"];
  inColumns: boolean;
  empty: boolean;
  covered: boolean;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const area = useMemo(() => (start > 0 ? { width: width - start } : null), [start, width]);
  const around = useMemo(() => (start > 0 ? { ...insets, left: 0 } : insets), [start, insets]);
  const stands = useAnimatedStyle(() => ({ left: at.get() }));
  const wide = width - start;
  return (
    <Animated.View
      collapsable={false}
      style={[styles.side, inColumns ? { width } : styles.end, stands]}
      pointerEvents={inColumns && empty ? "none" : "auto"}
      {...hiddenToReaders(covered)}
      {...(inColumns ? IN_PAGE : null)}
    >
      <View collapsable={false} style={[styles.side, inColumns ? [styles.clip, { width: wide }] : styles.end]}>
        <AreaContext.Provider value={area}>
          <SafeAreaInsetsContext.Provider value={around}>{children}</SafeAreaInsetsContext.Provider>
        </AreaContext.Provider>
      </View>
      {start > 0 && !empty ? (
        <View pointerEvents="none" style={[styles.side, styles.end, { left: wide, backgroundColor: colors.bg }]} />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  side: { position: "absolute", top: 0, bottom: 0, left: 0 },
  end: { right: 0 },
  clip: { overflow: "hidden" },
  // Over what it holds, never a border: that took a third of a point, and two cards of half its width stood in one row
  // each.
  line: {
    position: "absolute",
    top: 0,
    bottom: 0,
    marginLeft: -StyleSheet.hairlineWidth,
    width: StyleSheet.hairlineWidth,
  },
});
