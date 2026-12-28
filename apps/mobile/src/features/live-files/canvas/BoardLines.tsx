import type { Segment, ShapeView } from "@agenteschat/live/canvas";
import { type ComponentProps, memo, useMemo } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import Svg, { Path, Polygon } from "react-native-svg";
import { useTheme } from "@/ui";
import { flat } from "@/ui/flat";
import { faceStyle, useNativeFaces } from "../shared/fonts";
import { LINES, wordsHere } from "../shared/LaidWords";
import { LABEL_SIZE, lineInk, PLAIN_FACE } from "./board";
import { overlaps, type Pt, type WBox } from "./camera";
import { arrowDrawn, DASH, type Drawn, strokeLine } from "./lines";
import { LaidOut, type Lift, Placed } from "./Placed";

/*
 * Arrows, lines and pen strokes on a canvas (ADR 0196 §2, ADR 0339): straight ones as turned bars, bent ones as small
 * drawings that touch (`lines`), so that none takes more of the phone's memory for being long or seen from close.
 */

/** A line this long (points) draws only what of it is near the screen. */
export const LONG_LINE = 1200;

function LineDrawn({
  line: { bars, pieces, width },
  color,
  dash,
  near,
}: {
  line: Drawn;
  color: string;
  dash?: readonly number[] | undefined;
  near: WBox | undefined;
}) {
  return (
    <>
      {bars.map(({ a, b }, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: the bits of one line, in order
          key={i}
          style={[
            styles.bar,
            { width: Math.hypot(b.x - a.x, b.y - a.y) + width, height: width, borderRadius: width / 2 },
            {
              backgroundColor: color,
              transform: [
                { translateX: a.x },
                { translateY: a.y },
                { rotate: `${Math.atan2(b.y - a.y, b.x - a.x)}rad` },
                { translateX: -width / 2 },
                { translateY: -width / 2 },
              ],
            },
          ]}
        />
      ))}
      {pieces.map(({ box, d, from }, i) =>
        near && !overlaps(box, near) ? null : (
          <Svg
            // biome-ignore lint/suspicious/noArrayIndexKey: the bits of one line, in order
            key={i}
            width={box.w}
            height={box.h}
            style={[styles.piece, { left: box.x, top: box.y }]}
          >
            <Path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={width}
              strokeLinecap="round"
              strokeLinejoin="round"
              {...(dash ? { strokeDasharray: [...dash], strokeDashoffset: from } : {})}
            />
          </Svg>
        ),
      )}
    </>
  );
}

/** The part of the world laid out, as a line that begins at `x` and `y` of it counts its own points. */
const nearTo = (seen: WBox | undefined, x: number, y: number, k: number): WBox | undefined =>
  seen && { x: (seen.x - x) * k, y: (seen.y - y) * k, w: seen.w * k, h: seen.h * k };

/** A pen's stroke in its box, or the marker's: wide, and what is under it shows through. */
export function Stroke({ shape, k, seen }: { shape: ShapeView; k: number; seen: WBox | undefined }) {
  const { colors: c } = useTheme();
  const { x, y, w, h, rot, stroke, tool, src } = shape;
  const line = useMemo(() => strokeLine(shape, k), [shape, k]);
  const color = src && stroke ? stroke : lineInk(stroke, c);
  const marker = tool === "marker";
  // Its whole box is one see-through layer: where its bits meet it is no darker.
  const air = marker ? line.width : 0;
  return (
    <LaidOut w={w} h={h} k={k} out={air / k} style={marker && styles.marker} needsOffscreenAlphaCompositing={marker}>
      <View style={[styles.piece, { left: air, top: air }]}>
        <LineDrawn line={line} color={color} near={rot ? undefined : nearTo(seen, x, y, k)} />
      </View>
    </LaidOut>
  );
}

/** A head's own drawing: its round corners stand out by this much of a unit. */
const HEAD_EDGE = 1.5;

function Head({ points, color, k }: { points: readonly Pt[]; color: string; k: number }) {
  const edge = HEAD_EDGE * k;
  const left = Math.floor(Math.min(...points.map(({ x }) => x)) - edge);
  const top = Math.floor(Math.min(...points.map(({ y }) => y)) - edge);
  const width = Math.ceil(Math.max(...points.map(({ x }) => x)) + edge) - left;
  const height = Math.ceil(Math.max(...points.map(({ y }) => y)) + edge) - top;
  return (
    <Svg width={width} height={height} style={[styles.piece, { left, top }]}>
      <Polygon
        points={points.map(({ x, y }) => `${x - left},${y - top}`).join(" ")}
        fill={color}
        stroke={color}
        strokeWidth={edge}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** An arrow's words are no wider than this, in world units, and smaller than this on the screen they aren't drawn. */
const WORDS = 280;
const LEAST = 4;
/** More than the tallest of them take: they stand in the middle of this much room, about their line. */
const TALLEST = 600;
/** What their plate leaves around them, in world units. */
const PLATE = { up: 2, side: 8 } as const;
const FACES = [PLAIN_FACE];

export interface ArrowProps {
  arrow: ShapeView;
  /** Where it runs, worked out from what its ends are on. */
  line: Segment;
  k: number;
  lift: Lift | null;
  /** How much of it shows, for one that bends after a finger: it is drawn apart as it does (`Ink`). */
  veil: ComponentProps<typeof Placed>["veil"];
  seen: WBox | undefined;
  fresh: boolean;
}

/** An arrow's words, on a plate about the middle of its line. */
function Label({ words, at: { x, y }, k: drawn }: { words: string; at: Pt; k: number }) {
  const { colors: c } = useTheme();
  useNativeFaces(FACES);
  const k = wordsHere(LABEL_SIZE, drawn);
  const [w, h] = [WORDS * k, TALLEST * k];
  return (
    <View
      style={[
        styles.words,
        { left: x - w / 2, top: y - h / 2, width: w, height: h },
        k === drawn ? null : { transform: flat(drawn / k) },
      ]}
    >
      <RNText
        {...LINES}
        allowFontScaling={false}
        style={[
          styles.label,
          faceStyle(PLAIN_FACE),
          {
            fontSize: LABEL_SIZE * k,
            lineHeight: LABEL_SIZE * 1.35 * k,
            paddingVertical: PLATE.up * k,
            paddingHorizontal: PLATE.side * k,
            borderRadius: 7 * k,
            backgroundColor: c.bg,
            color: c.ink,
          },
        ]}
      >
        {words}
      </RNText>
    </View>
  );
}

/** An arrow or a line among the things of the canvas, its words on a plate in its middle. */
export const Arrow = memo(
  function Arrow({ arrow, line, k, lift, veil, seen, fresh }: ArrowProps) {
    const { colors: c } = useTheme();
    const { x1, y1, x2, y2 } = line;
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const drawn = useMemo(
      () => arrowDrawn({ x1: x1 - x, y1: y1 - y, x2: x2 - x, y2: y2 - y }, arrow, k),
      [arrow, k, x, y, x1, y1, x2, y2],
    );
    const color = lineInk(arrow.stroke, c);
    const near = nearTo(seen, x, y, k);
    return (
      <Placed at={{ x, y, w: 0, h: 0 }} k={k} lift={lift} veil={veil} fresh={fresh}>
        <LaidOut w={0} h={0} k={k}>
          <LineDrawn line={drawn} color={color} dash={arrow.dashed ? DASH.map((v) => v * k) : undefined} near={near} />
          {drawn.heads.map((points, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: one at each end
            <Head key={i} points={points} color={color} k={k} />
          ))}
          {arrow.label && LABEL_SIZE * k >= LEAST ? <Label words={arrow.label} at={drawn.mid} k={k} /> : null}
        </LaidOut>
      </Placed>
    );
  },
  (a, b) =>
    a.arrow === b.arrow &&
    a.k === b.k &&
    a.lift === b.lift &&
    a.veil === b.veil &&
    a.seen === b.seen &&
    a.line.x1 === b.line.x1 &&
    a.line.y1 === b.line.y1 &&
    a.line.x2 === b.line.x2 &&
    a.line.y2 === b.line.y2,
);

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
  piece: { position: "absolute" },
  marker: { opacity: 0.4 },
  words: { position: "absolute", alignItems: "center", justifyContent: "center" },
  label: { overflow: "hidden", textAlign: "center" },
});
