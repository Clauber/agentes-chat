import {
  arrowHeadPoints,
  lineWidth,
  type RoutedArrow,
  routeArrow,
  type Segment,
  type ShapeView,
} from "@agenteschat/live/canvas";
import type { Pt, WBox } from "./camera";
import { thinPoints } from "./logic";

/*
 * An arrow, a line or a pen's stroke as the phone draws it (ADR 0196 §2, ADR 0339). A drawing takes the memory of its
 * whole box however little of it is drawn, and a long curve brought close would take all there is: so a line is cut in
 * small pieces, each a drawing of its own, and a straight one is no drawing at all, only a turned bar. All of it is in
 * points, as large as the line is laid out (`k` of them a world unit). Pure: the plane draws it and the tests read it.
 */

/** No drawing is larger than this on a side. */
const MOST = 180;
/** No line is thinner than this, however far off it is seen from. */
export const THIN = 1.25;
/** The dashes of an arrow (world units): a stroke, a gap. */
export const DASH = [8, 7] as const;
const wide = (width: number, k: number) => Math.max(THIN, width * k);

/** A straight bit of a line. */
export interface Bar {
  a: Pt;
  b: Pt;
}

/** A bent bit of it: from `a` to `b`, pulled towards `c`. */
export interface Bend extends Bar {
  c: Pt;
}

/** A drawing of a few bits, one after another: its box, their path in it, and how far along the line it begins. */
export interface Piece {
  box: WBox;
  d: string;
  from: number;
}

export interface Line {
  bars: (Bar & { from: number })[];
  pieces: Piece[];
}

const mid = (p: Pt, q: Pt): Pt => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
/** A straight line said as a bend. */
const straight = (a: Pt, b: Pt): Bend => ({ a, c: mid(a, b), b });
const far = (p: Pt, q: Pt) => Math.hypot(q.x - p.x, q.y - p.y);
const round = (v: number) => Math.round(v * 100) / 100;
/** How long a bend is, near enough for its dashes to go on from one piece to the next. */
const lengthOf = ({ a, b, c }: Bend) => (2 * far(a, b) + far(a, c) + far(c, b)) / 3;

const around = (points: readonly Pt[]): WBox => {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** A bend cut in two at its middle until none is larger than `most`. */
function cut(bend: Bend, most: number): Bend[] {
  const { w, h } = around([bend.a, bend.b, bend.c]);
  if (Math.max(w, h) <= most) return [bend];
  const left = mid(bend.a, bend.c);
  const right = mid(bend.c, bend.b);
  const half = mid(left, right);
  return [...cut({ a: bend.a, c: left, b: half }, most), ...cut({ a: half, c: right, b: bend.b }, most)];
}

/**
 * Bends one after another as drawings, none larger than `most` on a side, with `air` around each for the line's width.
 * Each stands on whole points: where two meet nothing is a hair off.
 */
export function piecesOf(bends: readonly Bend[], most: number, air: number, from = 0): Piece[] {
  const pieces: Piece[] = [];
  let bits: Bend[] = [];
  let gone = from;
  let start = from;
  const ends = () => {
    const [first] = bits;
    if (!first) return;
    const bare = around(bits.flatMap(({ a, b, c }) => [a, b, c]));
    const x = Math.floor(bare.x - air);
    const y = Math.floor(bare.y - air);
    const box = { x, y, w: Math.ceil(bare.x + bare.w + air) - x, h: Math.ceil(bare.y + bare.h + air) - y };
    const at = (p: Pt) => `${round(p.x - x)} ${round(p.y - y)}`;
    pieces.push({ box, d: `M${at(first.a)}${bits.map(({ b, c }) => ` Q${at(c)} ${at(b)}`).join("")}`, from: start });
    bits = [];
    start = gone;
  };
  for (const bend of bends.flatMap((one) => cut(one, most))) {
    const grown = around([...bits, bend].flatMap(({ a, b, c }) => [a, b, c]));
    if (bits.length > 0 && Math.max(grown.w, grown.h) > most) ends();
    bits.push(bend);
    gone += lengthOf(bend);
  }
  ends();
  return pieces;
}

/** The bends of a stroke through its points (x, y pairs), smooth through the middles between them (`strokePath`). */
export function bendsOf(points: readonly number[]): Bend[] {
  const n = Math.floor(points.length / 2);
  const at = (i: number): Pt => ({ x: points[2 * i] ?? 0, y: points[2 * i + 1] ?? 0 });
  if (n < 3) return [];
  const bends: Bend[] = [];
  let a = at(0);
  for (let i = 1; i < n - 1; i++) {
    const b = mid(at(i), at(i + 1));
    bends.push({ a, c: at(i), b });
    a = b;
  }
  const last = at(n - 1);
  bends.push({ a, c: mid(a, last), b: last });
  return bends;
}

/** A line as it is drawn: how thick, and what of it. */
export interface Drawn extends Line {
  width: number;
}

/** A pen's stroke from its box's corner: a dot and a line of two points are a bar. */
export function strokeLine({ points = [], ...shape }: ShapeView, k: number): Drawn {
  const width = wide(lineWidth(shape), k);
  // From far off a point a hair from the last one adds nothing but work.
  const close = k < 1 ? thinPoints(points, 1 / k) : points;
  const at = close.map((v) => v * k);
  const [x = 0, y = 0, x2 = x, y2 = y] = at;
  if (at.length < 2) return { width, bars: [], pieces: [] };
  if (at.length < 6) return { width, bars: [{ a: { x, y }, b: { x: x2, y: y2 }, from: 0 }], pieces: [] };
  return { width, bars: [], pieces: piecesOf(bendsOf(at), MOST, width / 2 + 1) };
}

/** What of an arrow is drawn: its line, its heads (a tip and its two corners each) and where its words go. */
export interface ArrowDrawn extends Drawn {
  heads: [Pt, Pt, Pt][];
  mid: Pt;
}

/** How long an arrow's head is, for the width of its line. */
export const headSize = (width: number) => {
  "worklet";
  return 12 + width;
};

/** How an arrow runs from end to end, its line ending under its heads. */
export const routeOf = (line: Segment, arrow: Pick<ShapeView, "route" | "heads" | "strokeWidth">): RoutedArrow => {
  "worklet";
  const { heads, route, strokeWidth = 2 } = arrow;
  const under = headSize(strokeWidth) * 0.8;
  const start = heads?.start === "arrow" ? under : 0;
  const end = (heads?.end ?? "arrow") === "arrow" ? under : 0;
  return routeArrow(line, route ?? "straight", { start, end });
};

/** An arrow along its line (world units), from the same corner of the world the line is told from. */
export function arrowDrawn(line: Segment, arrow: ShapeView, k: number): ArrowDrawn {
  const width = wide(lineWidth(arrow), k);
  const long = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) > 1;
  const routed = routeOf(line, arrow);
  const numbers = (routed.d.match(/-?\d*\.?\d+/g) ?? []).map((n) => Number(n) * k);
  const points: Pt[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i] ?? 0, y: numbers[i + 1] ?? 0 });
  const size = headSize(lineWidth(arrow)) * k;
  const heads: [Pt, Pt, Pt][] = [];
  const { start, end, startDir, endDir, mid: middle } = routed;
  const laid = ({ x, y }: Pt): Pt => ({ x: x * k, y: y * k });
  if (long && (arrow.heads?.end ?? "arrow") === "arrow") heads.push(arrowHeadPoints(laid(end), endDir, size));
  if (long && arrow.heads?.start === "arrow")
    heads.push(arrowHeadPoints(laid(start), { x: -startDir.x, y: -startDir.y }, size));
  const drawn = { width, heads, mid: laid(middle) };
  const [a, b, c] = points;
  const bend = routed.d.includes("Q") && a && b && c ? [{ a, c: b, b: c }] : null;
  // The dashes of a straight one are drawn too.
  const bends = bend ?? (arrow.dashed ? points.slice(1).map((to, i) => straight(points[i] ?? to, to)) : null);
  if (bends) return { ...drawn, bars: [], pieces: piecesOf(bends, MOST, width / 2 + 1) };
  let from = 0;
  const bars = points.slice(1).map((to, i) => {
    const bar = { a: points[i] ?? to, b: to, from };
    from += far(bar.a, bar.b);
    return bar;
  });
  return { ...drawn, bars, pieces: [] };
}
