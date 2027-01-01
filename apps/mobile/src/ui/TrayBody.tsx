import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  BackHandler,
  Keyboard,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  type StyleProp,
  StyleSheet,
  type ViewStyle,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { LivePause } from "@/agent/live";
import { FADE_OUT } from "./entrances";
import { SheetLists } from "./Grouped";
import { SOFT_BUTTON } from "./IconButton";
import { SHEET_GAP, SHEET_TOP, SHEET_X } from "./rhythm";
import { SheetContent, useSheetBody, useSheetSide } from "./SheetContent";
import { useSays } from "./SheetHead";
import { motion, useTheme } from "./theme";
import {
  FIRST_PAGE,
  type SheetWay,
  SheetWayContext,
  type Tray,
  type TraySlots,
  TraySlotsContext,
  trayUp,
} from "./tray";

/** How far a page comes from as it takes the place of the one before, which gives way sooner than the new one stands. */
const SLIDE = 24;
/** Where a page that isn't in view stands. */
const AWAY = 10_000;
const COMES = { duration: motion.base, easing: motion.easeOut };
const GOES = { duration: motion.fast, easing: motion.easeOut };

/**
 * The least a sheet measures on an iPhone. Up to 100 points iOS 26 lifts it off the screen's edge and draws it smaller,
 * without the home indicator's room that the foot of every sheet counts on (`useSheetBody`): a tray that says one line
 * had it on its very edge.
 */
const LEAST = 102;
/** What the head pinned over a page takes of that, at the least. */
const HEAD = SHEET_TOP + SOFT_BUTTON + SHEET_GAP;

/** For how long a page that begins further down is held there: the sheet takes its height as it opens. */
const BEGINS_MS = 800;

const NEVER = () => false;

/**
 * What a sheet scrolls: its first page and, in its place, whatever opened from it (`Tray`). A page out of view is kept
 * as it was, words typed in it included, and comes back where it had been scrolled to. The sheet follows the height of
 * the page in view (`"auto"`). Android's back goes a page back before it takes the sheet away.
 */
export function TrayBody({
  tray,
  onClose,
  leaving = NEVER,
  scroll,
  fill = false,
  scrollStyle,
  children,
}: {
  tray: Tray;
  /** The way out of the whole sheet. */
  onClose: () => void;
  /** It was told to close: nothing opens in it any more. */
  leaving?: () => boolean;
  scroll: RefObject<ScrollViewInstance | null>;
  /** A sheet of fixed heights: its content fills them. */
  fill?: boolean;
  scrollStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const pages = useSyncExternalStore(tray.subscribe, tray.pages, tray.pages);
  const latest = useRef({ onClose, leaving });
  latest.current = { onClose, leaving };
  const ways = useMemo(() => {
    const first = { close: () => latest.current.onClose(), push: tray.push };
    return { first, over: { ...first, back: () => void tray.back() } } satisfies Record<string, SheetWay>;
  }, [tray]);
  useEffect(() => trayUp(tray, () => latest.current.leaving()), [tray]);

  // Where each page was scrolled to, for when it is back in view.
  const at = useRef(new Map<string, number>());
  const top = pages.at(-1)?.key ?? FIRST_PAGE;
  const was = useRef(top);
  const keep = (e: NativeSyntheticEvent<NativeScrollEvent>) => at.current.set(top, e.nativeEvent.contentOffset.y);
  useLayoutEffect(() => {
    if (was.current === top) return;
    was.current = top;
    Keyboard.dismiss();
    scroll.current?.scrollTo({ y: at.current.get(top) ?? 0, animated: false });
  }, [top, scroll]);

  const begins = useRef<{ page: string; y: number; until: number } | null>(null);
  const goThere = () => {
    const to = begins.current;
    if (to && to.page === was.current && Date.now() < to.until) scroll.current?.scrollTo({ y: to.y, animated: false });
  };
  const startAt = (page: string, y: number) => {
    at.current.set(page, y);
    begins.current = { page, y, until: Date.now() + BEGINS_MS };
    goThere();
  };

  const deep = pages.length > 0;
  useEffect(() => {
    if (!deep) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", tray.back);
    return () => sub.remove();
  }, [deep, tray]);

  const page = (key: string, slots: TraySlots, content: ReactNode) => (
    <Page
      key={key}
      name={key}
      tray={tray}
      slots={slots}
      ways={key === FIRST_PAGE ? ways.first : ways.over}
      shown={key === top}
      over={key !== FIRST_PAGE}
      fill={fill}
      scrolled={() => at.current.get(key) ?? 0}
      startAt={(y) => startAt(key, y)}
    >
      {content}
    </Page>
  );
  return (
    <SheetContent fill={fill} side={useSheetSide(tray)}>
      <ScrollView
        ref={scroll}
        style={fill ? [styles.fill, scrollStyle] : scrollStyle}
        keyboardShouldPersistTaps="handled"
        // A sheet with a field (an answer, a fix): a drag down its content puts the keyboard away.
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        onScroll={keep}
        scrollEventThrottle={64}
        onLayout={goThere}
        onContentSizeChange={goThere}
        onScrollBeginDrag={() => {
          begins.current = null;
        }}
      >
        {page(FIRST_PAGE, tray.slots, children)}
        {pages.map((p) => page(p.key, p.slots, p.content))}
      </ScrollView>
    </SheetContent>
  );
}

/**
 * What a sheet holds when it lays itself out and never turns a page (a long list of its own, a call): its head and its
 * foot are still the sheet's to draw.
 */
export function TrayAlone({
  tray,
  onClose,
  fill,
  children,
}: {
  tray: Tray;
  onClose: () => void;
  fill: boolean;
  children?: ReactNode;
}) {
  const latest = useRef(onClose);
  latest.current = onClose;
  const way = useMemo<SheetWay>(
    () => ({ close: () => latest.current(), hold: (ask) => tray.hold(FIRST_PAGE, ask) }),
    [tray],
  );
  // One with no head of the sheet's draws its whole page (a call), and keeps clear of the system's sides by itself.
  const side = useSheetSide(tray);
  const headed = useSays(tray.slots.head);
  return (
    <SheetContent fill={fill} side={headed ? side : 0}>
      <TraySlotsContext.Provider value={tray.slots}>
        <SheetWayContext.Provider value={way}>{children}</SheetWayContext.Provider>
      </TraySlotsContext.Provider>
    </SheetContent>
  );
}

/**
 * One page, on every sheet's sides. As another one opens over it, it fades where it stood, already out of the layout,
 * so the sheet moves to the new one's height at once. Then it is kept as it is off the screen, not by
 * `display: "none"`: the iPhone takes those views away, and what was typed in them with it. Gone back to, it comes from
 * the side it left by.
 */
function Page({
  name,
  tray,
  slots,
  ways,
  shown,
  over,
  fill,
  scrolled,
  startAt,
  children,
}: {
  name: string;
  tray: Tray;
  slots: TraySlots;
  ways: SheetWay;
  shown: boolean;
  /** It opened from another one. */
  over: boolean;
  fill: boolean;
  /** Where it was scrolled to as it was left. */
  scrolled: () => number;
  startAt: (y: number) => void;
  children: ReactNode;
}) {
  const { reducedMotion } = useTheme();
  const starts = useRef(startAt);
  starts.current = startAt;
  const way = useMemo<SheetWay>(
    () => ({ ...ways, startAt: (y) => starts.current(y), hold: (ask) => tray.hold(name, ask) }),
    [ways, tray, name],
  );
  const headed = useSays(slots.head) || over;
  const footed = useSays(slots.foot);
  const body = useSheetBody(headed ? 0 : SHEET_TOP, fill);
  const k = useSharedValue(over && !reducedMotion ? 0 : 1);
  const side = useSharedValue(1);
  useEffect(() => {
    if (!shown) side.set(-1);
    const to = shown ? 1 : 0;
    k.set(reducedMotion ? to : withTiming(to, shown ? COMES : GOES));
  }, [shown, reducedMotion, k, side]);
  const moves = useAnimatedStyle(() => {
    const now = k.get();
    return { opacity: now, transform: [{ translateX: now === 0 ? AWAY : (1 - now) * SLIDE * side.get() }] };
  });
  return (
    <TraySlotsContext.Provider value={slots}>
      <SheetWayContext.Provider value={way}>
        <Animated.View
          collapsable={false}
          pointerEvents={shown ? "auto" : "none"}
          accessibilityElementsHidden={!shown}
          importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
          {...(over && !reducedMotion ? { exiting: FADE_OUT } : {})}
          style={[
            body,
            footed ? styles.overFoot : headed ? styles.underHead : styles.whole,
            shown ? null : [styles.aside, { top: -scrolled() }],
            moves,
          ]}
        >
          <LivePause paused={!shown}>
            <SheetLists inset={SHEET_X}>{children}</SheetLists>
          </LivePause>
        </Animated.View>
      </SheetWayContext.Provider>
    </TraySlotsContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The foot brings the room to the sheet's edge.
  overFoot: { paddingBottom: 0 },
  underHead: Platform.OS === "ios" ? { minHeight: LEAST - HEAD } : {},
  whole: Platform.OS === "ios" ? { minHeight: LEAST } : {},
  // As wide as it was, so nothing in it is laid out again.
  aside: { position: "absolute", left: 0, right: 0 },
});
