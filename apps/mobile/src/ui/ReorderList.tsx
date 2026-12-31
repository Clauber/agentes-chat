import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { RowFirstLine } from "./Grouped";
import { haptics } from "./haptics";
import { Icon } from "./Icon";
import { heldWithin, type Laid, laidOut, movedTo, offsetsOf, reorderTarget, sameOrder } from "./reorder";
import { GROUPED_ROW } from "./rhythm";
import { motion, useTheme } from "./theme";

/** The handle's grip. */
const GRIP = 20;
/** The held row's corner, off the list. */
const HELD_RADIUS = 18;
/** How long a row let go of takes to come down in its place (ms). */
const LANDS = 120;
/** How long the app may take to show the order a drop asked for (ms). */
const TAKEN = 300;

interface Rows {
  /** The rows by their keys as they read from the top, and as they are laid out. */
  order: SharedValue<readonly string[]>;
  laid: SharedValue<readonly string[]>;
  heights: SharedValue<Record<string, number>>;
  /** The row that is held, until it is down in its place. */
  held: SharedValue<string | null>;
  /** The place it takes if let go of now. */
  to: SharedValue<number>;
  /** How far it stands from where it is laid out: as it was picked up, and now. */
  from: SharedValue<number>;
  at: SharedValue<number>;
  /** Let go of, and on its way down. */
  lands: SharedValue<boolean>;
}

interface ReorderListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /** The first rows that move; the rest (a skipped account at the end) never do. */
  movable: number;
  /** A row the viewer may move (its own account, or any for an admin); every one when left out. */
  canMove?: (item: T) => boolean;
  onMove: (from: number, to: number) => void;
  disabled?: boolean;
  /** Its rows are words alone, with nothing before them. */
  bare?: boolean;
  /** What VoiceOver says the handle is for that row ("Mover Trabalho"). */
  handleLabel: (item: T) => string;
  renderItem: (item: T, index: number) => ReactNode;
}

/**
 * A list reordered by its handles, as the system's own reorder control: the handle (≡ at the row's end) picks the row
 * up, the others step aside as it passes their middles, and it comes down where it is let go of (`onMove(from, to)`;
 * the caller shows the new order at once, or the row goes back). It keeps within the rows that move. Rows of any
 * height. Rows with no `handle` stay put and are never passed. Moving up and down by VoiceOver or a menu is the
 * caller's (each row's own actions), and a new order from anywhere takes each row to its place. The held row lifts off
 * the list it stands in as a plate of its own.
 */
export function ReorderList<T>(props: ReorderListProps<T>) {
  const { keyOf, ...list } = props;
  const order = list.items.map(keyOf);
  const reader = useScreenReaderOn();
  const last = useRef<Laid>({ laid: order, read: order, era: 0 });
  last.current = laidOut(last.current, order, reader);
  return <ReorderRows key={last.current.era} {...list} order={order} laid={last.current.laid} />;
}

/** What the app says the order is: what a drop already made of the list stays, any other takes the rows to it. */
function take(rows: Rows, order: readonly string[], laid: readonly string[]) {
  "worklet";
  rows.laid.set(laid);
  if (sameOrder(rows.order.get(), order)) return;
  rows.held.set(null);
  rows.lands.set(false);
  rows.order.set(order);
}

function ReorderRows<T>({
  items,
  movable,
  canMove,
  onMove,
  disabled = false,
  bare = false,
  handleLabel,
  renderItem,
  order,
  laid,
}: Omit<ReorderListProps<T>, "keyOf"> & { order: readonly string[]; laid: readonly string[] }) {
  const reads = useSharedValue(order);
  const lies = useSharedValue(laid);
  const heights = useSharedValue<Record<string, number>>({});
  const held = useSharedValue<string | null>(null);
  const to = useSharedValue(0);
  const from = useSharedValue(0);
  const at = useSharedValue(0);
  const lands = useSharedValue(false);
  const rows = useMemo<Rows>(
    () => ({ order: reads, laid: lies, heights, held, to, from, at, lands }),
    [reads, lies, heights, held, to, from, at, lands],
  );
  // The rows as they would read if the held one were let go of now, and how far that is from where each is laid out.
  const stands = useDerivedValue(() => {
    const row = held.get();
    const now = row === null ? reads.get() : movedTo(reads.get(), reads.get().indexOf(row), to.get());
    return { first: now[0], off: offsetsOf(now, lies.get(), heights.get()) };
  });
  const shown = useRef("");
  shown.current = order.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another order or another layout, whatever array holds it
  useLayoutEffect(() => scheduleOnUI(take, rows, order, laid), [shown.current, laid.join("\n")]);
  const drop = (was: number, is: number) => {
    const before = shown.current;
    onMove(was, is);
    // A drop the caller didn't take (the order stays): the row goes back to its place.
    setTimeout(() => {
      if (shown.current === before) scheduleOnUI(take, rows, order, laid);
    }, TAKEN);
  };
  return (
    <View>
      {laid.map((row) => {
        const place = order.indexOf(row);
        const item = items[place];
        return item === undefined ? null : (
          <ReorderRow
            key={row}
            row={row}
            rows={rows}
            stands={stands}
            count={movable}
            handle={place < movable && movable > 1 && (canMove?.(item) ?? true)}
            disabled={disabled}
            label={handleLabel(item)}
            onDrop={drop}
            bare={bare}
          >
            {renderItem(item, place)}
          </ReorderRow>
        );
      })}
    </View>
  );
}

function ReorderRow({
  row,
  rows,
  stands,
  count,
  handle,
  disabled,
  label,
  onDrop,
  bare,
  children,
}: {
  row: string;
  rows: Rows;
  /** Which row reads first, and how far each stands from where it is laid out. */
  stands: Pick<SharedValue<{ first: string | undefined; off: Record<string, number> }>, "get">;
  count: number;
  handle: boolean;
  disabled: boolean;
  label: string;
  onDrop: (from: number, to: number) => void;
  bare: boolean;
  children: ReactNode;
}) {
  const { colors, shadows } = useTheme();
  // Where the row's label reads while the row stands its own marks on that line (a grouped row of more lines than
  // one), so the grip stands there too, never on the middle of three lines; null: the row centres them, the grip too.
  // The handle still reaches the row's whole height for the finger.
  const [lineAt, setLineAt] = useState<number | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { height } = e.nativeEvent.layout;
    rows.heights.modify((all) => {
      "worklet";
      all[row] = height;
      return all;
    });
  };
  const pan = usePanGesture({
    enabled: handle && !disabled,
    minDistance: 0,
    onActivate: () => {
      "worklet";
      if (rows.held.get() !== null) return;
      const off = stands.get().off[row] ?? 0;
      rows.from.set(off);
      rows.at.set(off);
      rows.to.set(rows.order.get().indexOf(row));
      rows.held.set(row);
      scheduleOnRN(haptics.selection);
    },
    onUpdate: (e) => {
      "worklet";
      if (rows.held.get() !== row || rows.lands.get()) return;
      const all = rows.heights.get();
      const order = rows.order.get();
      const heights = order.slice(0, count).map((one) => all[one] ?? 0);
      const place = order.indexOf(row);
      const by = heldWithin(heights, place, e.translationY);
      rows.at.set(rows.from.get() + by);
      const to = reorderTarget(heights, place, by);
      if (to === rows.to.get()) return;
      rows.to.set(to);
      scheduleOnRN(haptics.selection);
    },
    onFinalize: () => {
      "worklet";
      if (rows.held.get() !== row || rows.lands.get()) return;
      const order = rows.order.get();
      const place = order.indexOf(row);
      const to = rows.to.get();
      const next = movedTo(order, place, to);
      rows.lands.set(true);
      rows.at.set(
        withTiming(offsetsOf(next, rows.laid.get(), rows.heights.get())[row] ?? 0, { duration: LANDS }, () => {
          "worklet";
          if (rows.held.get() !== row) return;
          rows.order.set(next);
          rows.held.set(null);
          rows.lands.set(false);
          if (to !== place) scheduleOnRN(onDrop, place, to);
        }),
      );
    },
  });
  const moved = useAnimatedStyle(() => {
    const held = rows.held.get() === row;
    return {
      zIndex: held ? 1 : 0,
      transform: [{ translateY: held ? rows.at.get() : withSpring(stands.get().off[row] ?? 0, motion.sheet) }],
    };
  });
  // At once under the finger, or a quick drag would show the words of two rows in one place.
  const lifted = useAnimatedStyle(() => ({
    opacity: rows.held.get() === row ? 1 : withTiming(0, { duration: motion.fast }),
  }));
  // The hairline over a row, as a grouped list's rows have: the first one has none, nor one that is held.
  const parted = useAnimatedStyle(() => ({
    opacity: withTiming(rows.held.get() === row || stands.get().first === row ? 0 : 1, { duration: motion.fast }),
  }));
  return (
    <Animated.View onLayout={onLayout} style={moved}>
      <Animated.View
        pointerEvents="none"
        style={[styles.plate, { backgroundColor: colors.lift, boxShadow: shadows.e2 }, lifted]}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.divider, bare ? null : styles.dividerLed, { backgroundColor: colors.separator }, parted]}
      />
      <View style={styles.row}>
        <RowFirstLine.Provider value={setLineAt}>
          <View style={styles.grow}>{children}</View>
        </RowFirstLine.Provider>
        {handle ? (
          <GestureDetector gesture={pan}>
            <View
              style={[styles.handle, lineAt === null ? null : [styles.handleTop, { paddingTop: lineAt - GRIP / 2 }]]}
              accessible
              accessibilityLabel={label}
              accessibilityState={{ disabled }}
              hitSlop={8}
            >
              <Icon name="grip" size={GRIP} color={colors.faint} />
            </View>
          </GestureDetector>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  plate: { ...StyleSheet.absoluteFill, borderRadius: HELD_RADIUS, borderCurve: "continuous" },
  row: { flexDirection: "row", alignItems: "center" },
  // Over its row and in none of its height: a row that comes first loses it, and stands where it stood.
  divider: {
    position: "absolute",
    top: 0,
    left: GROUPED_ROW.padX,
    right: GROUPED_ROW.padX,
    height: StyleSheet.hairlineWidth,
  },
  // A row with a leading column (its number): the hairline starts at the words, as `GroupedList` draws it.
  dividerLed: { left: GROUPED_ROW.padX + GROUPED_ROW.lead + GROUPED_ROW.gap },
  grow: { flex: 1, minWidth: 0 },
  // The system's reorder control: a 44-point column at the row's end.
  handle: { width: 44, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
  // Beside a row of more lines than one, the grip on its label's line (`lineAt`), the column still the row's height.
  handleTop: { justifyContent: "flex-start" },
});
