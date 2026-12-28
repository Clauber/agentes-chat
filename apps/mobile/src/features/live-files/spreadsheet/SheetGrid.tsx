import { sheetLocale } from "@agenteschat/live/spreadsheet";
import { type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  type AccessibilityActionEvent,
  AccessibilityInfo,
  type LayoutChangeEvent,
  StyleSheet,
  View,
} from "react-native";
import {
  GestureDetector,
  useLongPressGesture,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { haptics, useTheme } from "@/ui";
import { os } from "@/ui/Text";
import { touchHeld, touchLanded } from "@/ui/touched";
import { useLatest } from "../../shared/parts";
import { AT_ITS_EDGE, ON_THE_PAGE } from "../shared/page-pan";
import { chosenWords } from "./cell-acts";
import { Layers } from "./GridLayers";
import { type GridPeer, HANDLE_REACH } from "./GridMarks";
import { boxOnScreen, cameraEnds, dropOf, type GridBox, hitCell, paneOrigin } from "./grid-view";
import { dataGridSource, type GridSource } from "./model";
import {
  beside,
  cellAt,
  chosenAt,
  type GridSelection,
  isChosen,
  isOneCell,
  sameChoice,
  stretchedTo,
} from "./selection";
import {
  brings,
  cameraAt,
  catches,
  comesBack,
  drags,
  frameOf,
  letsGo,
  type SheetCamera,
  useRides,
  useSheetCamera,
  zooms,
} from "./sheet-camera";

export type { GridPeer } from "./GridMarks";
export type { GridSelection } from "./selection";

/**
 * A spreadsheet on the phone (ADR 0196, 0198, 0339): a live file's sheet or a workbook read from an upload, drawn the
 * same way and moved by the finger as the system's own lists are. Frozen rows and columns stay put while the rest moves
 * under them; a pinch zooms from half to twice the size around the fingers, and the words are laid out again at the new
 * size when the fingers lift, so they read sharp.
 *
 * A tap chooses a cell (a column's letter its column, a row's number its row, the corner everything); dragging the
 * round handle of what is chosen stretches it, the sheet going on by itself near its edges; a hold asks for its menu. To
 * a screen reader it is one thing whose value is the cell chosen, gone through by its rows and columns.
 */
export interface SheetGridProps {
  source: GridSource;
  /** Null while nothing is chosen. */
  selection: GridSelection | null;
  onSelect: (selection: GridSelection) => void;
  /**
   * A tap, before it chooses: true when the screen took it (`again`: on what is chosen already, to write in it, or a
   * formula being written takes the address).
   */
  onTap?: (on: GridSelection, again: boolean) => boolean;
  /** A hold, for a menu: on all that is chosen when the finger is on it, else on what a tap there would choose. */
  onHold?: (on: GridSelection) => void;
  peers?: readonly GridPeer[];
  /** Brings a block into view whenever `n` changes (the cell being written, someone followed). */
  reveal?: { box: GridBox; n: number } | null;
  /** The person moved the view themselves (following someone stops). */
  onMoved?: () => void;
  /** The active cell is being written: it stays in view as the keyboard comes over the sheet. */
  editing?: boolean;
}

/** A sheet alone in its place. Under a page's title the page holds its camera (`Grid`). */
export function SheetGrid(props: SheetGridProps) {
  const camera = useSheetCamera(props.source.layout);
  return <Grid {...props} camera={camera} />;
}

/** Points around the round handle where a finger that rests still means it. */
const HANDLE_ITSELF = 14;
/** A drag that starts more than this much along one axis than the other keeps to it until the finger lifts. */
const ONE_WAY = 2;
/** Stretching what is chosen, this near an edge of the sheet's view it goes on by itself, faster the nearer. */
const EDGE = 40;
const EDGE_SPEED = 720;

/** `lead`: how far down the page lays it out for what stands over its letters, as it told the camera (`GridPage`). */
export function Grid({
  camera,
  lead = 0,
  source,
  selection,
  onSelect,
  onTap,
  onHold,
  peers = NOBODY,
  reveal,
  onMoved,
  editing = false,
}: SheetGridProps & { camera: SheetCamera; lead?: number }) {
  const { colors: c } = useTheme();
  const { layout } = source;
  const { size, axes, held, laid, s, x, y } = camera;

  const chosen = useSharedValue<GridBox | null>(selection?.box ?? null);
  useEffect(() => {
    const box = selection?.box ?? null;
    chosen.set(box);
    held.set(editing ? box : null);
  }, [selection, editing, chosen, held]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per request (`n`), the block as it was asked.
  useEffect(() => {
    if (reveal) scheduleOnUI(brings, camera, reveal.box);
  }, [reveal?.n ?? 0]);

  const measured = ({ nativeEvent: { layout: box } }: LayoutChangeEvent) =>
    size.set({ width: box.width, height: box.height });

  const moved = useLatest(() => onMoved?.());
  const tapped = useLatest((row: number, col: number) => {
    const next = chosenAt(layout, { row, col });
    if (!next || onTap?.(next, sameChoice(next, selection))) return;
    haptics.selection();
    onSelect(next);
    // Half out of sight it comes in whole.
    if (isOneCell(layout, next)) scheduleOnUI(brings, camera, next.box);
  });
  const holds = useLatest((row: number, col: number) => {
    const at = { row, col };
    const on = selection && isChosen(layout, selection, at) ? selection : chosenAt(layout, at);
    if (!on) return;
    haptics.medium();
    touchHeld();
    onHold?.(on);
  });
  const stretched = useLatest((row: number, col: number) => {
    if (!selection) return;
    const next = stretchedTo(layout, selection, { row, col });
    if (sameChoice(next, selection)) return;
    haptics.selection();
    onSelect(next);
  });

  // The touch that is on: whether it stopped the sheet as it glided, how far from the handle it landed, and what it
  // became: a drag of the sheet (along one axis alone, or both), of the handle, a hold or a pinch.
  const caught = useSharedValue(false);
  const toHandle = useSharedValue(Number.POSITIVE_INFINITY);
  const landed = useSharedValue({ x: 0, y: 0 });
  const only = useSharedValue<"x" | "y" | null>(null);
  const became = useSharedValue<"drag" | "stretch" | "hold" | "pinch" | null>(null);
  /** The pan it is told by. */
  const by = useSharedValue<"page" | "edge" | null>(null);
  /** The finger that stretches what is chosen, in the grid's own box. */
  const finger = useSharedValue<{ x: number; y: number } | null>(null);

  const takes = (pan: "page" | "edge") =>
    ({
      ...(pan === "page" ? ON_THE_PAGE : AT_ITS_EDGE),
      maxPointers: 2,
      averageTouches: true,
      onBegin: (e) => {
        "worklet";
        // A second finger, on the strip the other one has.
        if (by.get() !== null && by.get() !== pan) return;
        by.set(pan);
        caught.set(catches(camera));
        became.set(null);
        landed.set({ x: e.x, y: e.y });
        const box = held.get() ? null : chosen.get();
        const at = box && boxOnScreen(box, cameraAt(camera), axes.get());
        const near = at && at.w > 0 && at.h > 0 && e.numberOfPointers <= 1;
        toHandle.set(near ? Math.hypot(e.x - at.x - at.w, e.y - at.y - at.h) : Number.POSITIVE_INFINITY);
      },
      onActivate: (e) => {
        "worklet";
        if (by.get() !== pan || became.get() !== null) return;
        if (toHandle.get() <= HANDLE_REACH && e.numberOfPointers <= 1) {
          became.set("stretch");
          return;
        }
        became.set("drag");
        const dx = Math.abs(e.x - landed.get().x);
        const dy = Math.abs(e.y - landed.get().y);
        only.set(e.numberOfPointers > 1 ? null : dy > dx * ONE_WAY ? "y" : dx > dy * ONE_WAY ? "x" : null);
        scheduleOnRN(moved);
      },
      onUpdate: (e) => {
        "worklet";
        if (by.get() !== pan) return;
        const it = became.get();
        if (it === "stretch") {
          finger.set({ x: e.x, y: e.y });
          goesOn(camera, { x: e.x, y: e.y });
        } else if (it === "pinch") drags(camera, e.changeX, e.changeY, false);
        else if (it === "drag") drags(camera, only.get() === "y" ? 0 : e.changeX, only.get() === "x" ? 0 : e.changeY);
      },
      onDeactivate: (e) => {
        "worklet";
        if (by.get() !== pan || became.get() !== "drag") return;
        const across = !e.canceled && only.get() !== "y";
        const down = !e.canceled && only.get() !== "x";
        letsGo(camera, across ? e.velocityX : 0, down ? e.velocityY : 0);
      },
      onFinalize: () => {
        "worklet";
        if (by.get() !== pan) return;
        by.set(null);
        const it = became.get();
        finger.set(null);
        if (it === "stretch") {
          cancelAnimation(x);
          cancelAnimation(y);
        } else if (it !== "drag") comesBack(camera);
      },
    }) satisfies Parameters<typeof usePanGesture>[0];
  const pan = usePanGesture(takes("page"));
  const edge = usePanGesture(takes("edge"));
  // The cell under the finger that stretches, as it moves over the sheet and as the sheet moves under it.
  useAnimatedReaction(
    () => {
      const at = finger.get();
      if (!at) return null;
      const { row, col } = hitCell(at, cameraAt(camera), axes.get());
      return { row: Math.max(0, row), col: Math.max(0, col) };
    },
    (at, was) => {
      if (at && !(was && was.row === at.row && was.col === at.col)) scheduleOnRN(stretched, at.row, at.col);
    },
    [finger, camera, axes, stretched],
  );
  const from = useSharedValue(1);
  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      if (became.get() === "stretch" || became.get() === "hold") return;
      became.set("pinch");
      only.set(null);
      from.set(s.get());
      scheduleOnRN(moved);
    },
    onUpdate: (e) => {
      "worklet";
      if (became.get() === "pinch") zooms(camera, from.get() * e.scale, { x: e.focalX, y: e.focalY });
    },
    onFinalize: () => {
      "worklet";
      laid.set(s.get());
      // The finger that stays goes on dragging it.
      if (became.get() === "pinch") became.set("drag");
    },
  });
  const tap = useTapGesture({
    maxDuration: 400,
    maxDistance: 10,
    onDeactivate: (e) => {
      "worklet";
      // A touch that stops the sheet as it glides chooses nothing, as in any list.
      if (e.canceled || caught.get() || became.get() === "stretch") return;
      const { row, col } = hitCell({ x: e.x, y: e.y }, cameraAt(camera), axes.get());
      scheduleOnRN(tapped, row, col);
    },
  });
  const hold = useLongPressGesture({
    enabled: onHold !== undefined,
    minDuration: 420,
    maxDistance: 10,
    onActivate: (e) => {
      "worklet";
      if (caught.get() || became.get() !== null || toHandle.get() <= HANDLE_ITSELF) return;
      became.set("hold");
      const { row, col } = hitCell({ x: e.x, y: e.y }, cameraAt(camera), axes.get());
      scheduleOnRN(holds, row, col);
    },
  });
  const gestures = useSimultaneousGestures(pinch, pan, edge, tap, hold);

  const rides = useRides(camera);
  const told = useTold({ source, selection, onSelect, onTap, onHold, camera });
  return (
    // What it holds grows its menu from the finger: this one stands still, whatever the sheet does under it.
    <View style={styles.fill} onLayout={measured} onTouchStart={touchLanded} pointerEvents="box-none">
      <GestureDetector gesture={gestures}>
        <Animated.View
          {...told}
          collapsable={false}
          style={[styles.sheet, { top: lead, bottom: -lead, backgroundColor: c.bg }, rides]}
        >
          <Layers camera={camera} source={source} selection={selection} peers={peers} writing={editing} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const NOBODY: readonly GridPeer[] = [];

/** The rows, by the swipe that goes through a value; the columns and the menu by name. */
const STEPS = {
  increment: { down: 1 },
  decrement: { down: -1 },
  nextCol: { across: 1 },
  prevCol: { across: -1 },
} as const;

/** The sheet as a screen reader finds it: the cell chosen on it, and the ways to the next. */
function useTold({
  source,
  selection,
  onSelect,
  onTap,
  onHold,
  camera,
}: Pick<SheetGridProps, "source" | "selection" | "onSelect" | "onTap" | "onHold"> & { camera: SheetCamera }) {
  const { t, i18n } = useTranslation();
  const on = useScreenReaderOn();
  const { layout } = source;
  const says = (what: GridSelection) => {
    const { over, shown } = chosenWords(t, i18n.language, source, what);
    return over ? `${over}, ${shown}` : shown;
  };
  if (!on) return null;
  const step = (way: (typeof STEPS)[keyof typeof STEPS]) => {
    const next = selection ? beside(layout, selection, way) : cellAt(layout, layout.frozenRows, layout.frozenCols);
    if (!next || layout.rows === 0 || layout.cols === 0) return;
    onSelect(next);
    scheduleOnUI(brings, camera, next.box);
    // An iPhone says the new value by itself only for the swipe up or down.
    if (os === "ios" && "across" in way) AccessibilityInfo.announceForAccessibility(says(next));
  };
  return {
    accessible: true,
    accessibilityRole: "adjustable",
    accessibilityLabel: t("live.kinds.spreadsheet"),
    accessibilityValue: { text: selection ? says(selection) : "" },
    accessibilityActions: [
      { name: "increment" },
      { name: "decrement" },
      { name: "nextCol", label: t("mobile.live.sheet.nextCol") },
      { name: "prevCol", label: t("mobile.live.sheet.prevCol") },
      ...(selection && onTap ? [{ name: "activate" }] : []),
      ...(selection && onHold ? [{ name: "menu", label: t("common.more") }] : []),
    ],
    onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
      if (actionName in STEPS) step(STEPS[actionName as keyof typeof STEPS]);
      else if (!selection) return;
      else if (actionName === "menu") onHold?.(selection);
      else if (actionName === "activate") onTap?.(selection, true);
    },
  } as const;
}

/** Near an edge of its view the sheet goes on under the finger that stretches what is chosen, to its own end. */
function goesOn(camera: SheetCamera, at: { x: number; y: number }) {
  "worklet";
  const now = cameraAt(camera);
  const axes = camera.axes.get();
  const frame = frameOf(camera);
  const { low, high } = cameraEnds(now.s, frame, axes);
  const pane = paneOrigin(axes, now.s);
  const bottom = frame.height - frame.foot - dropOf(now, axes);
  const go = (v: SheetCamera["x"], before: number, after: number, start: number, end: number) => {
    const near = Math.max(before, after);
    const to = after > 0 ? end : start;
    const far = Math.abs(to - v.get()) * now.s;
    if (near <= 0 || far < 1) {
      cancelAnimation(v);
      return;
    }
    const duration = (far / (Math.min(1, near / EDGE) * EDGE_SPEED)) * 1000;
    v.set(withTiming(to, { duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
  };
  go(camera.x, pane.x + EDGE - at.x, at.x - frame.width + EDGE, low.x, high.x);
  go(camera.y, pane.y + EDGE - at.y, at.y - bottom + EDGE, low.y, high.y);
}

/** A sheet as it opens: its lines and its letters, with nothing in its cells yet. */
export function GridBones(): ReactNode {
  const { t } = useTranslation();
  return (
    <View
      style={styles.fill}
      accessible
      accessibilityLabel={t("mobile.common.loading")}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
    >
      <SheetGrid source={EMPTY} selection={null} onSelect={() => {}} />
    </View>
  );
}

/** As large as a new sheet. */
export const EMPTY = dataGridSource({ name: "", rows: 100, cols: 26, cells: [] }, sheetLocale("en"), "empty");

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  sheet: { position: "absolute", left: 0, right: 0 },
});
