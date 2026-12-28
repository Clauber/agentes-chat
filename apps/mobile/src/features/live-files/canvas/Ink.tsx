import {
  ARROW_AIR,
  type ArrowHeads,
  type ArrowRoute,
  arrowHeadPoints,
  arrowPath,
  type Box,
  type CanvasBackground,
  isBoxEnd,
  type Point,
  type Segment,
  type ShapeView,
} from "@agenteschat/live/canvas";
import { Canvas, DashPathEffect, Fill, Group, Path, Shader, Skia, type SkPath } from "@shopify/react-native-skia";
import { memo, useMemo } from "react";
import { StyleSheet } from "react-native";
import {
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "@/ui";
import { crisp } from "../shared/crisp";
import { lineInk } from "./board";
import { dotAlpha, dotOffset, dotSpacing } from "./camera";
import { colorFloats, DOTS_SHADER } from "./dots";
import { aheadOf, type Bent, type BentWay } from "./hand";
import { DASH, headSize, routeOf, THIN } from "./lines";
import { PEN_WIDTHS, type PenStyle } from "./logic";
import type { Travel } from "./Placed";
import type { PlaneCamera } from "./plane-camera";
import type { PlaneTouch } from "./plane-touch";

/*
 * What the UI thread draws of a canvas by itself (ADR 0196 §2, ADR 0339): the ground, and the lines that change as a
 * finger goes: the pen's, an arrow's, and the arrows tied to what it carries.
 */

type Read<T> = Pick<SharedValue<T>, "get">;

// ── The ground ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Compiled once. Null if the phone refuses it: the ground is then plain. */
let compiled: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
function effect() {
  if (compiled === undefined) {
    try {
      compiled = Skia.RuntimeEffect.Make(DOTS_SHADER);
    } catch {
      compiled = null;
    }
  }
  return compiled;
}

const DOTS = { light: "#dcdde3", dark: "#26262a" } as const;

/** Dots, a grid or nothing, as the canvas says. They move and grow with the world, and thin out from far off. */
export const Ground = memo(function Ground({ camera, kind }: { camera: PlaneCamera; kind: CanvasBackground }) {
  const { scheme } = useTheme();
  const { cam } = camera;
  const [r, g, b] = useMemo(() => colorFloats(DOTS[scheme]), [scheme]);
  const grid = kind === "grid" ? 1 : 0;
  const uniforms = useDerivedValue(() => {
    const now = cam.get();
    const spacing = dotSpacing(now.s);
    const off = dotOffset(now, spacing);
    return { off: [off.x, off.y], spacing, r: grid ? 0 : 0.75, grid, color: [r, g, b, dotAlpha(now.s)] };
  }, [cam, grid, r, g, b]);
  const shader = kind === "plain" ? null : effect();
  if (!shader) return null;
  return (
    <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
      <Fill>
        <Shader source={shader} uniforms={uniforms} />
      </Fill>
    </Canvas>
  );
});

// ── Lines that go with a finger ───────────────────────────────────────────────────────────────────────────────────

/** An arrow at one step of the finger: its line and its heads. */
interface ArrowNow {
  line: SkPath;
  heads: SkPath;
}

const noArrow = (): ArrowNow => {
  "worklet";
  return { line: Skia.PathBuilder.Make().build(), heads: Skia.PathBuilder.Make().build() };
};

/** An arrow along that line, as its shape is drawn (`arrowDrawn`), in world units. */
const arrowNow = (line: Segment, look: Pick<ShapeView, "route" | "heads" | "strokeWidth">): ArrowNow => {
  "worklet";
  if (Math.hypot(line.x2 - line.x1, line.y2 - line.y1) < 1) return noArrow();
  const { d, start, end, startDir, endDir } = routeOf(line, look);
  const size = headSize(look.strokeWidth ?? 2);
  const heads = Skia.PathBuilder.Make();
  const head = ([tip, a, b]: [Point, Point, Point]) => {
    heads.moveTo(tip.x, tip.y);
    heads.lineTo(a.x, a.y);
    heads.lineTo(b.x, b.y);
    heads.close();
  };
  if ((look.heads?.end ?? "arrow") === "arrow") head(arrowHeadPoints(end, endDir, size));
  if (look.heads?.start === "arrow") head(arrowHeadPoints(start, { x: -startDir.x, y: -startDir.y }, size));
  return { line: Skia.Path.MakeFromSVGString(d) ?? Skia.PathBuilder.Make().build(), heads: heads.build() };
};

function ArrowGoing({
  now,
  camera: { zoom },
  color,
  width,
  dashed = false,
}: {
  now: Read<ArrowNow>;
  camera: PlaneCamera;
  color: string;
  width: number;
  dashed?: boolean;
}) {
  const line = useDerivedValue(() => now.get().line, [now]);
  const heads = useDerivedValue(() => now.get().heads, [now]);
  const thick = useDerivedValue(() => Math.max(width, THIN / zoom.get()), [zoom, width]);
  return (
    <>
      <Path path={line} style="stroke" strokeWidth={thick} strokeCap="round" strokeJoin="round" color={color}>
        {dashed ? <DashPathEffect intervals={[...DASH]} /> : null}
      </Path>
      <Path path={heads} color={color} />
      <Path path={heads} style="stroke" strokeWidth={1.5} strokeJoin="round" color={color} />
    </>
  );
}

/** One of the arrows that bend after what a finger carries. */
function BentGoing({
  i,
  arrow,
  touch: { hand },
  travel,
  shows,
  camera,
}: {
  i: number;
  arrow: ShapeView;
  touch: PlaneTouch;
  travel: Read<Travel>;
  shows: Read<number>;
  camera: PlaneCamera;
}) {
  const { colors: c } = useTheme();
  const now = useDerivedValue(() => {
    const held = hand.get();
    const it: BentWay | undefined = held.bent[i];
    if (!it || shows.get() === 0) return noArrow();
    const by = aheadOf(held, travel.get());
    const went = (end: Box | Point) =>
      isBoxEnd(end) ? { x: end.x + by.x, y: end.y + by.y, w: end.w, h: end.h } : { x: end.x + by.x, y: end.y + by.y };
    const from = it.goes === "from" ? went(it.from) : it.from;
    const to = it.goes === "to" ? went(it.to) : it.to;
    return arrowNow(arrowPath(from, to, ARROW_AIR), it);
  }, [hand, travel, shows, i]);
  const { stroke, strokeWidth = 2, dashed = false } = arrow;
  return <ArrowGoing now={now} camera={camera} color={lineInk(stroke, c)} width={strokeWidth} dashed={dashed} />;
}

/** What an arrow being drawn is tied to at each end: the box of the thing there. */
export interface Aimed {
  /** Which drawing it is about: the next one starts tied to nothing. */
  of: number;
  from: Box | null;
  to: Box | null;
}

/** How an arrow that is drawn will look. */
export interface ArrowStyle {
  route: ArrowRoute;
  heads?: ArrowHeads;
  /** The pen's. */
  ink: string;
}

/** The pen's line and the arrow under the finger, and the arrows that bend after what it carries. */
export const Ink = memo(function Ink({
  touch,
  travel,
  camera,
  pen,
  arrow,
  aimed,
  bent,
  shows,
}: {
  touch: PlaneTouch;
  travel: Read<Travel>;
  camera: PlaneCamera;
  pen: PenStyle;
  arrow: ArrowStyle;
  aimed: Read<Aimed>;
  bent: readonly Bent[];
  shows: Read<number>;
}) {
  const { colors: c } = useTheme();
  const { cam, zoom } = camera;
  const { ink } = touch;
  const world = useDerivedValue(() => {
    const { x, y, s } = cam.get();
    return [{ translateX: crisp(-x * s) }, { translateY: crisp(-y * s) }, { scale: s }];
  }, [cam]);
  const stroke = useDerivedValue(() => {
    const { as, points } = ink.get();
    const path = Skia.PathBuilder.Make();
    const n = as === "pen" ? points.length : 0;
    if (n < 2) return path.build();
    path.moveTo(points[0] ?? 0, points[1] ?? 0);
    // Through the middles between its points, as the stroke it becomes.
    for (let i = 2; i + 3 < n; i += 2) {
      const [x = 0, y = 0, nextX = 0, nextY = 0] = [points[i], points[i + 1], points[i + 2], points[i + 3]];
      path.quadTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }
    path.lineTo((points[n - 2] ?? 0) + (n === 2 ? 0.01 : 0), points[n - 1] ?? 0);
    return path.build();
  }, [ink]);
  const { route, heads } = arrow;
  const drawn = useDerivedValue(() => {
    const { of, as, points } = ink.get();
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = points;
    if (as !== "arrow" || points.length < 4) return noArrow();
    const on = aimed.get();
    const from = on.of === of ? on.from : null;
    const to = on.of === of ? on.to : null;
    const line = arrowPath(from ?? { x: x1, y: y1 }, to ?? { x: x2, y: y2 }, ARROW_AIR);
    return arrowNow(line, { route, ...(heads ? { heads } : {}) });
  }, [ink, aimed, route, heads]);
  const width = PEN_WIDTHS[pen.tool][pen.size];
  const thick = useDerivedValue(() => Math.max(width, THIN / zoom.get()), [zoom, width]);
  return (
    <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
      <Group transform={world}>
        {bent.map(({ arrow: one }, i) => (
          <BentGoing key={one.id} i={i} arrow={one} touch={touch} travel={travel} shows={shows} camera={camera} />
        ))}
        <Path
          path={stroke}
          style="stroke"
          strokeWidth={thick}
          strokeCap="round"
          strokeJoin="round"
          color={lineInk(pen.color, c)}
          opacity={pen.tool === "marker" ? 0.4 : 1}
        />
        <ArrowGoing now={drawn} camera={camera} color={lineInk(arrow.ink, c)} width={2} />
      </Group>
    </Canvas>
  );
});

/** This drawing runs in a frame of its own: one hands over to the other while both are there (ms). */
const HANDS_OVER = 34;
const AT_ONCE = { duration: 1, reduceMotion: ReduceMotion.Never };

/**
 * The arrows that bend are drawn here while a finger is ahead of the file (`shows`), and as the canvas's own things
 * otherwise (`veil`: how much of those shows). Whichever comes is there before the other one goes.
 */
export function useBending({ hand }: PlaneTouch, travel: Read<Travel>) {
  const shows = useSharedValue(0);
  const veil = useSharedValue(1);
  useAnimatedReaction(
    () => {
      const held = hand.get();
      const by = aheadOf(held, travel.get());
      return held.bent.length > 0 && (by.x !== 0 || by.y !== 0);
    },
    (ahead, was) => {
      if (ahead === was) return;
      if (ahead) {
        shows.set(1);
        veil.set(withDelay(HANDS_OVER, withTiming(0, AT_ONCE), ReduceMotion.Never));
      } else {
        veil.set(1);
        shows.set(withDelay(3 * HANDS_OVER, withTiming(0, AT_ONCE), ReduceMotion.Never));
      }
    },
    [hand, travel, shows, veil],
  );
  return { shows, veil };
}
