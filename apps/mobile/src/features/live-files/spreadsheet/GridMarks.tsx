import { memo } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { EdgeGrip, useTheme } from "@/ui";
import { withAlpha } from "@/ui/palette";
import { Face } from "../../shared/Face";
import { crisp, HAIR } from "../shared/crisp";
import { laidBox } from "./GridCells";
import { type BlockSides, type GridBox, sidesOf, sidesOnScreen } from "./grid-view";
import type { GridLayout } from "./model";
import { cellAt, type GridSelection, isOneCell } from "./selection";
import { cameraDrawn, type SheetCamera } from "./sheet-camera";

/*
 * What is chosen on a sheet, in ink (never an agent's color), and where everyone else is, a ring in their own color
 * with their face on its corner. The rings stand in the parts of the grid with its cells, so they move as one with them.
 */

/** Someone else's selection on this sheet. */
export interface GridPeer {
  key: string;
  box: GridBox;
  tint: string;
  who: { type: "agent" | "person"; id: string };
  editing: boolean;
}

/** The ring around a block, and the finer one around the active cell of several. */
const RING = { line: 2, corner: 5 };
const FINE = { line: 1, corner: 0 };

/**
 * A ring around a block, as much of it as a part of the grid draws. Where the block goes on in another part, or out of
 * sight, the ring stays open there. Null where none of it is.
 */
function ringOf(
  layout: GridLayout,
  box: GridBox,
  lined: GridBox,
  k: number,
  { line, corner } = RING,
): ViewStyle | null {
  const cut = {
    r1: Math.max(box.r1, lined.r1),
    c1: Math.max(box.c1, lined.c1),
    r2: Math.min(box.r2, lined.r2),
    c2: Math.min(box.c2, lined.c2),
  };
  if (cut.r1 > cut.r2 || cut.c1 > cut.c2) return null;
  const { left, top, width, height } = laidBox(layout, cut, k);
  const up = cut.r1 === box.r1;
  const down = cut.r2 === box.r2;
  const before = cut.c1 === box.c1;
  const after = cut.c2 === box.c2;
  return {
    position: "absolute",
    // From the line before it to its own last one.
    left: left - HAIR,
    top: top - HAIR,
    width: width + HAIR,
    height: height + HAIR,
    borderTopWidth: up ? line : 0,
    borderBottomWidth: down ? line : 0,
    borderLeftWidth: before ? line : 0,
    borderRightWidth: after ? line : 0,
    borderTopLeftRadius: up && before ? corner : 0,
    borderTopRightRadius: up && after ? corner : 0,
    borderBottomLeftRadius: down && before ? corner : 0,
    borderBottomRightRadius: down && after ? corner : 0,
  };
}

/** The rings of one part of the grid, laid out at `k` as its cells are. */
export const Marks = memo(function Marks({
  layout,
  lined,
  k,
  selection,
  peers,
}: {
  layout: GridLayout;
  /** The rows and columns whose lines this part draws. */
  lined: GridBox;
  k: number;
  selection: GridSelection | null;
  peers: readonly GridPeer[];
}) {
  const { colors: c } = useTheme();
  const one = selection !== null && isOneCell(layout, selection);
  const cell = selection && !one ? cellAt(layout, selection.row, selection.col).box : null;
  const active = cell ? ringOf(layout, cell, lined, k, FINE) : null;
  const whole = selection ? ringOf(layout, selection.box, lined, k) : null;
  return (
    <>
      {peers.map((p) => {
        const ring = ringOf(layout, p.box, lined, k);
        // An agent writing washes its cells in its color.
        const wash = p.who.type === "agent" && p.editing ? withAlpha(p.tint, 0.12) : undefined;
        return ring ? <View key={p.key} style={[ring, { borderColor: p.tint, backgroundColor: wash }]} /> : null;
      })}
      {whole ? (
        <View style={[whole, { borderColor: c.ink, backgroundColor: one ? undefined : withAlpha(c.ink, 0.06) }]} />
      ) : null}
      {active ? <View style={[active, { borderColor: c.ink }]} /> : null}
    </>
  );
});

/** The round handle that stretches what is chosen, and the ground around it. */
const HANDLE = 11;
const HANDLE_RIM = 2;
const HANDLE_OUT = HANDLE / 2 + HANDLE_RIM;
/** Points it answers to around its middle. */
export const HANDLE_REACH = 26;

/** At the end of what is chosen, over whichever of the grid's parts that is in, at its own size at any zoom. */
export const Handle = memo(function Handle({
  box,
  layout,
  camera,
}: {
  box: GridBox;
  layout: GridLayout;
  camera: SheetCamera;
}) {
  const sides = sidesOf(box, layout);
  // Where that end moves (rows that others put in above it) it is drawn anew: one already there would follow its ring
  // a frame late, as what the UI thread moves does.
  return sides ? <HandleAt key={`${sides.x2}:${sides.y2}`} sides={sides} camera={camera} /> : null;
});

function HandleAt({ sides, camera }: { sides: BlockSides; camera: SheetCamera }) {
  const { colors: c } = useTheme();
  const at = useAnimatedStyle(() => {
    const r = sidesOnScreen(sides, cameraDrawn(camera), camera.axes.get());
    if (r.w <= 0 || r.h <= 0) return AWAY;
    return {
      opacity: 1,
      transform: [{ translateX: crisp(r.x + r.w - HANDLE_OUT) }, { translateY: crisp(r.y + r.h - HANDLE_OUT) }],
    };
  }, [sides, camera]);
  return (
    <Animated.View style={[styles.handle, { backgroundColor: c.ink, borderColor: c.bg }, at]}>
      <EdgeGrip reach={HANDLE_REACH - HANDLE_OUT} />
    </Animated.View>
  );
}

/** Not in sight, and off the screen: unseen there, a handle would still keep a finger from going back. */
const AWAY = { opacity: 0, transform: [{ translateX: -100 }, { translateY: 0 }] };

const FACE = 14;
const FACE_RIM = 2;
const FACE_OUT = FACE / 2 + FACE_RIM;

/** Someone's face on the corner of their ring, at its own size at any zoom. */
export const PeerFace = memo(function PeerFace({
  peer,
  layout,
  camera,
}: {
  peer: GridPeer;
  layout: GridLayout;
  camera: SheetCamera;
}) {
  const sides = sidesOf(peer.box, layout);
  const at = useAnimatedStyle(() => {
    const r = sides && sidesOnScreen(sides, cameraDrawn(camera), camera.axes.get());
    if (!r || r.w <= 0 || r.h <= 0) return AWAY;
    return {
      opacity: 1,
      transform: [{ translateX: crisp(r.x + r.w - FACE_OUT) }, { translateY: crisp(r.y - FACE_OUT) }],
    };
  }, [sides, camera]);
  return (
    <Animated.View pointerEvents="none" style={[styles.face, { borderColor: peer.tint }, at]}>
      <Face who={peer.who} size={FACE} live={false} />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  handle: {
    position: "absolute",
    left: 0,
    top: 0,
    width: HANDLE + HANDLE_RIM * 2,
    height: HANDLE + HANDLE_RIM * 2,
    borderRadius: HANDLE_OUT,
    borderWidth: HANDLE_RIM,
  },
  face: { position: "absolute", left: 0, top: 0, borderWidth: FACE_RIM, borderRadius: 6, overflow: "hidden" },
});
