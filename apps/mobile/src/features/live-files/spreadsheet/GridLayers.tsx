import type { CellTheme } from "@agenteschat/live/spreadsheet";
import { memo, useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedReaction, useAnimatedStyle } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useTheme } from "@/ui";
import { useContentWidth } from "@/ui/area";
import { flat } from "@/ui/flat";
import { crisp, HAIR } from "../shared/crisp";
import { HOLDER } from "../shared/holder";
import { linedBox, Part } from "./GridCells";
import { Letters, Numbers } from "./GridLabels";
import { type GridPeer, Handle, Marks, PeerFace } from "./GridMarks";
import { drawnBox, frozenSize, type GridBox, HEADER_H, rowHeaderWidth, sameBox, visibleBox } from "./grid-view";
import type { GridLayout, GridSource } from "./model";
import type { GridSelection } from "./selection";
import { axesOf, cameraAt, frameOf, type SheetCamera } from "./sheet-camera";

/*
 * A sheet as it stands under its camera (ADR 0339): frozen rows and columns cut it into four parts, each moved whole on
 * the UI thread, the still ones over what passes under them. Only the cells on screen are laid out, a block of them at a
 * time, at the zoom the fingers left it at.
 */

/** The block of cells laid out: it follows the camera, a block at a time. */
function useDrawnBox({ camera, layout, k }: { camera: SheetCamera; layout: GridLayout; k: number }): GridBox {
  const { height } = useWindowDimensions();
  const width = useContentWidth();
  const [seen, setSeen] = useState<{ key: string | undefined; box: GridBox } | null>(null);
  useAnimatedReaction(
    () => {
      const axes = camera.axes.get();
      const rows = axes.rowStarts.length - 1;
      const cols = axes.colStarts.length - 1;
      const visible = visibleBox(cameraAt(camera), frameOf(camera), axes);
      return { key: axes.key, box: drawnBox(visible, rows, cols, axes.frozenRows, axes.frozenCols) };
    },
    (now, was) => {
      if (now.key !== was?.key || !sameBox(now.box, was?.box)) scheduleOnRN(setSeen, now);
    },
    [camera],
  );
  const own = seen?.key === layout.key ? seen.box : null;
  return useMemo(() => {
    const { rows, cols, frozenRows, frozenCols } = layout;
    // Another sheet is drawn from its start until the camera has gone to it.
    const axes = axesOf(layout);
    const start = frozenSize(axes);
    const first = visibleBox({ x: start.w, y: start.h, s: k }, { width, height, lead: 0, foot: 0 }, axes);
    const box = own ?? drawnBox(first, rows, cols, frozenRows, frozenCols);
    return { ...box, r2: Math.min(box.r2, rows - 1), c2: Math.min(box.c2, cols - 1) };
  }, [own, layout, width, height, k]);
}

/** Which way a part of the sheet stays as the rest goes: a frozen column beside it, a frozen row over it. */
interface Still {
  x: boolean;
  y: boolean;
}
const SCROLLS: Still = { x: false, y: false };
const BESIDE: Still = { x: true, y: false };
const OVER: Still = { x: false, y: true };
const CORNER: Still = { x: true, y: true };

export interface LayersProps {
  camera: SheetCamera;
  source: GridSource;
  selection: GridSelection | null;
  peers: readonly GridPeer[];
  /** The active cell is being written: nothing to stretch. */
  writing: boolean;
}

/** Everything drawn of a sheet. */
export const Layers = memo(function Layers({ camera, source, selection, peers, writing }: LayersProps) {
  const { colors: c, scheme } = useTheme();
  const theme = useMemo<CellTheme>(
    () => ({ dark: scheme === "dark", cell: c.bg, ink: c.ink, danger: c.danger }),
    [scheme, c.bg, c.ink, c.danger],
  );
  const { layout } = source;
  const { laid } = camera;
  const [k, setK] = useState(() => laid.get());
  useAnimatedReaction(
    () => laid.get(),
    (now, was) => {
      if (was !== null && now !== was) scheduleOnRN(setK, now);
    },
    [laid],
  );
  const drawn = useDrawnBox({ camera, layout, k });
  const { rows, cols, frozenRows, frozenCols } = layout;
  const headerW = rowHeaderWidth(rows);

  const part = (still: Still) => {
    const whole = {
      r1: still.y ? 0 : frozenRows,
      r2: still.y ? frozenRows - 1 : rows - 1,
      c1: still.x ? 0 : frozenCols,
      c2: still.x ? frozenCols - 1 : cols - 1,
    };
    const box = {
      r1: still.y ? whole.r1 : Math.max(whole.r1, drawn.r1),
      r2: still.y ? whole.r2 : drawn.r2,
      c1: still.x ? whole.c1 : Math.max(whole.c1, drawn.c1),
      c2: still.x ? whole.c2 : drawn.c2,
    };
    if (box.r2 < box.r1 || box.c2 < box.c1) return null;
    return (
      <Quarter
        // Laid out anew at another zoom it is another one: its place and its size change in the same frame.
        key={`${layout.key}:${still.x}:${still.y}:${k}`}
        {...box}
        camera={camera}
        source={source}
        still={still}
        k={k}
        whole={whole}
        theme={theme}
        selection={selection}
        peers={peers}
      />
    );
  };
  const box = selection?.box;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {part(SCROLLS)}
      {frozenCols > 0 ? part(BESIDE) : null}
      {frozenRows > 0 ? part(OVER) : null}
      {frozenRows > 0 && frozenCols > 0 ? part(CORNER) : null}
      {box && !writing ? <Handle box={box} layout={layout} camera={camera} /> : null}
      <Numbers
        key={`n${k}`}
        camera={camera}
        layout={layout}
        headerW={headerW}
        k={k}
        from={Math.max(frozenRows, drawn.r1)}
        to={drawn.r2}
        chosen={box?.r1 ?? -1}
        chosenTo={box?.r2 ?? -1}
      />
      <Letters
        key={`l${k}`}
        camera={camera}
        layout={layout}
        k={k}
        from={Math.max(frozenCols, drawn.c1)}
        to={drawn.c2}
        chosen={box?.c1 ?? -1}
        chosenTo={box?.c2 ?? -1}
      />
      <View style={[styles.corner, { width: headerW, backgroundColor: c.bg }]} />
      {peers.map((p) => (
        <PeerFace key={p.key} peer={p} layout={layout} camera={camera} />
      ))}
    </View>
  );
});

/** One of the four parts, moved and scaled whole by the camera. */
function Quarter({
  camera,
  source,
  still,
  k,
  r1,
  r2,
  c1,
  c2,
  whole,
  theme,
  selection,
  peers,
}: GridBox & Omit<LayersProps, "writing"> & { still: Still; k: number; whole: GridBox; theme: CellTheme }) {
  const { colors: c } = useTheme();
  const { x, y, s, axes, shift, shifted } = camera;
  const goes = useAnimatedStyle(() => {
    const zoom = s.get();
    const a = axes.get();
    const start = frozenSize(a);
    const by = shifted.get();
    return {
      transform: [
        { translateX: crisp(a.headerW + (still.x ? 0 : (start.w - x.get()) * zoom)) },
        { translateY: crisp(HEADER_H + (still.y ? 0 : Math.min(0, start.h - y.get()) * zoom)) },
        ...flat(zoom / k),
        { translateX: still.x ? 0 : crisp(by.x * k) },
        { translateY: still.y ? 0 : crisp(by.y * k) },
      ],
    };
  }, [x, y, s, axes, shifted, still, k]);
  /** Laid out that much back (`shift`). */
  const back = { left: still.x ? 0 : -crisp(shift.x * k), top: still.y ? 0 : -crisp(shift.y * k) };
  const { layout } = source;
  const box = useMemo(() => ({ r1, r2, c1, c2 }), [r1, r2, c1, c2]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `whole` is made anew each time, its numbers aren't.
  const lined = useMemo(() => linedBox(box, whole), [box, whole.r1, whole.r2, whole.c1, whole.c2]);
  const cells = (
    <>
      <Part source={source} box={box} lined={lined} k={k} theme={theme} line={c.separator} />
      <Marks layout={layout} lined={lined} k={k} selection={selection} peers={peers} />
    </>
  );
  if (!still.x && !still.y)
    return (
      <Animated.View style={[HOLDER, goes]}>
        <View style={[HOLDER, back]}>{cells}</View>
      </Animated.View>
    );
  // What stays covers what passes under it, and nothing of it goes past its own edge.
  const top = still.y ? 0 : (layout.rowStarts[lined.r1] ?? 0) * k;
  const left = still.x ? 0 : (layout.colStarts[lined.c1] ?? 0) * k;
  const width = (layout.colStarts[lined.c2 + 1] ?? 0) * k - left;
  const height = (layout.rowStarts[lined.r2 + 1] ?? 0) * k - top;
  return (
    <Animated.View style={[HOLDER, goes]}>
      <View
        style={[styles.still, { left: left + back.left, top: top + back.top, width, height, backgroundColor: c.bg }]}
      >
        <View style={[HOLDER, { left: -left, top: -top }]}>{cells}</View>
        {still.x ? <View style={[styles.beside, { backgroundColor: c.line2 }]} /> : null}
        {still.y ? <View style={[styles.under, { backgroundColor: c.line2 }]} /> : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  still: { position: "absolute", overflow: "hidden" },
  beside: { position: "absolute", right: 0, top: 0, bottom: 0, width: 1 },
  under: { position: "absolute", left: 0, right: 0, bottom: 0, height: 1 },
  corner: { position: "absolute", left: 0, top: 0, height: HEADER_H - HAIR },
});
