import { contrastRatio, readableOn } from "@agenteschat/live";
import {
  arrowLine,
  type CanvasTextStyle,
  type CanvasView,
  center,
  containsPoint,
  type NoteColor,
  readShapes,
  type ShapeView,
  shapeBounds,
} from "@agenteschat/live/canvas";
import type { RichDoc } from "@agenteschat/live/rich";
import type { TextLook } from "@agenteschat/live/slides";
import type * as Y from "yjs";
import { blend } from "../shared/blend";
import { facesOf, type Lettering, type NativeFace } from "../shared/faces";
import type { Writes } from "./acts";
import {
  boxAround,
  type Cam,
  type Frame,
  inside,
  laidOutBox,
  overlaps,
  sameCam,
  sameZoom,
  viewBox,
  type WBox,
} from "./camera";
import { routeOf } from "./lines";
import { holdsWords, isInk } from "./logic";

/*
 * What of a canvas stands on the phone's screen, and how each thing on it looks (ADR 0196 §2, ADR 0339). Pure: the
 * plane draws it and the tests read it.
 */

// ── What is laid out ──────────────────────────────────────────────────────────────────────────────────────────────

/** The part of the world whose things are laid out, at how many points a world unit. */
export interface Laid {
  k: number;
  box: WBox;
  /** On its way somewhere at another zoom: what it passes over, as it was laid out before. */
  was: { k: number; box: WBox } | null;
}

/** Fingers only scale what is laid out, until it is this much smaller or larger than it was laid out at. */
const SMALLER = 0.5;
const LARGER = 2.5;

/**
 * What has to be laid out for a camera that is at `cam` now and will rest at `rest` (null while a finger has it). The
 * very same object while it still serves: a move is drawn from what is there, and only at rest is all of it as sharp
 * as it can be.
 */
export const laidFor = (laid: Laid | null, cam: Cam, rest: Cam | null, frame: Frame): Laid => {
  "worklet";
  const to = rest ?? cam;
  const there = rest === null || sameCam(cam, rest);
  const stretches = laid !== null && to.s > laid.k * SMALLER && to.s < laid.k * LARGER;
  const k = laid !== null && (rest === null ? stretches : sameZoom(laid.k, to.s)) ? laid.k : to.s;
  const seen = there ? viewBox(to, frame) : boxAround(viewBox(cam, frame), viewBox(to, frame));
  const wanted = laidOutBox(to, frame);
  if (laid !== null && laid.k === k) {
    const holds = inside(seen, laid.box);
    // What a long way left behind isn't kept once it is over.
    const spare = rest !== null && (laid.box.w > 2 * wanted.w || laid.box.h > 2 * wanted.h);
    if (there && holds && !spare) return laid.was ? { k, box: laid.box, was: null } : laid;
    if (!there && (holds || (laid.was !== null && inside(seen, laid.was.box)))) return laid;
  }
  if (laid === null || there) return { k, box: wanted, was: null };
  // As it goes, what it passes over is there too.
  if (laid.k === k) return { k, box: boxAround(wanted, seen), was: null };
  return { k, box: wanted, was: { k: laid.k, box: boxAround(laid.box, seen) } };
};

/** A thing on the screen, and how many points a unit of it is laid out at. */
export interface Shown {
  shape: ShapeView;
  k: number;
}

/** The most things laid out at once: from far off, the largest of them say what is there. */
export const MOST_SHOWN = 700;

/** The things laid out, in drawing order: `keep`, those that stay wherever they are (a finger has them). */
export function thingsIn(
  { list, byId }: Pick<CanvasView, "list" | "byId">,
  { k, box, was }: Laid,
  keep: ReadonlySet<string>,
  most = MOST_SHOWN,
): Shown[] {
  const shown: Shown[] = [];
  const side = new Map<string, number>();
  for (const shape of list) {
    if (shape.hidden) continue;
    const at = shapeBounds(shape, byId);
    const held = keep.has(shape.id);
    if (overlaps(at, box) || held) shown.push({ shape, k });
    else if (was && overlaps(at, was.box)) shown.push({ shape, k: was.k });
    else continue;
    side.set(shape.id, held ? Number.POSITIVE_INFINITY : Math.max(at.w, at.h));
  }
  if (shown.length <= most) return shown;
  const largest = [...side].sort(([, a], [, b]) => b - a).slice(0, most);
  const stays = new Set(largest.map(([id]) => id));
  return shown.filter(({ shape }) => stays.has(shape.id));
}

// ── How a thing looks ─────────────────────────────────────────────────────────────────────────────────────────────

/** The theme's colours a canvas draws with. */
export interface BoardInks {
  bg: string;
  ink: string;
  muted: string;
  raised: string;
  sunken: string;
  lineStrong: string;
}

/** A note's paper: a thing of its own, as bright on a dark plane as on a light one. */
export const NOTE_PAPER: Record<NoteColor, string> = {
  yellow: "#ffe99a",
  pink: "#ffd0dc",
  blue: "#cfe3ff",
  green: "#c9efd2",
  purple: "#e2d6ff",
  gray: "#e6e6ea",
};

export const paperOf = (color: string | undefined) => NOTE_PAPER[(color ?? "yellow") as NoteColor] ?? NOTE_PAPER.yellow;

/** The words on a thing with a colour of its own. */
const ON_FILL = ["#1a1a1d", "#ffffff"] as const;
export const inkOn = (fill: string) => readableOn(fill, ON_FILL);

/** A form's own colour, or none: what is behind it shows. */
export const fillOf = ({ type, fill, color }: ShapeView): string | undefined =>
  type === "note" ? paperOf(color) : fill === "none" ? undefined : fill;

/** Colours closer than this can't be told apart. */
const LOST = 2;

/**
 * A line's or a stroke's colour: the one it was given, but the ink people draw with on a light plane is light on a dark
 * one.
 */
export const lineInk = (stroke: string | undefined, { bg, ink }: Pick<BoardInks, "bg" | "ink">): string =>
  !stroke || stroke === "none" || (isInk(stroke) && contrastRatio(stroke, bg) < LOST) ? ink : stroke;

/** A form's border, or none. A form that was only given a fill has it a shade deeper around it. */
export function borderOf(form: ShapeView, inks: BoardInks): { color: string; width: number } | null {
  const { stroke, strokeWidth: width = 2 } = form;
  if (stroke === "none") return null;
  const fill = fillOf(form);
  if (stroke) return { width, color: fill || form.src ? stroke : lineInk(stroke, inks) };
  return { width, color: fill ? blend(fill, inkOn(fill), 0.35) : inks.lineStrong };
}

/** The colour of the words in a form: the one they were given, else whichever reads on it. */
export function formInk(form: ShapeView, { bg, ink }: Pick<BoardInks, "bg" | "ink">): string {
  const ground = fillOf(form) ?? form.gradient?.from;
  const own = form.style?.color;
  if (own) return ground || form.src || contrastRatio(own, bg) >= LOST ? own : ink;
  return ground ? inkOn(ground) : ink;
}

/** A section's ground: a soft one of the page's own, or a touch of its colour. */
export const sectionGround = (fill: string | undefined, { bg, raised }: Pick<BoardInks, "bg" | "raised">): string =>
  fill && fill !== "none" ? blend(bg, fill, isInk(bg) ? 0.24 : 0.6) : raised;

/** The colour of the words of a text that stands on the plane itself: the one it was given, unless it is lost there. */
export function textInk(text: ShapeView, { list }: CanvasView, inks: Pick<BoardInks, "bg" | "ink">): string {
  const color = text.style?.color;
  if (!color) return inks.ink;
  // An agent's screen has a page of its own under its words.
  if (text.src || contrastRatio(color, inks.bg) >= LOST) return color;
  const middle = center(text);
  const holds = (s: ShapeView) => s.type === "image" || (s.type !== "frame" && fillOf(s));
  const under = list.some((s) => s !== text && !s.hidden && holds(s) && containsPoint(s, middle, s.rot ?? 0));
  return under ? color : inks.ink;
}

/** The corners of a thing, in world units: top left, top right, bottom right, bottom left. */
export type Four = readonly [number, number, number, number];

const CUT: Four = [18, 18, 18, 5];
const all = (r: number): Four => [r, r, r, r];

/** A thing's own corners. A note, a picture and a file have the app's cut one; what an agent designed has its own. */
export function cornersOf(shape: Pick<ShapeView, "type" | "w" | "h" | "radius" | "src" | "kind">): Four {
  const { type, w, h, radius, src, kind } = shape;
  const most = Math.max(0, Math.min(w, h) / 2);
  const kept = (four: Four): Four => [
    Math.min(four[0], most),
    Math.min(four[1], most),
    Math.min(four[2], most),
    Math.min(four[3], most),
  ];
  switch (type) {
    case "note":
    case "pending":
    case "html":
    case "file":
      return kept(CUT);
    case "image":
      return kept(radius !== undefined || src ? all(radius ?? 0) : CUT);
    case "frame":
      return kept(all(16));
    case "shape":
      return kind && kind !== "rect" && kind !== "ellipse"
        ? all(0)
        : kept(all(kind === "ellipse" ? most : (radius ?? 8)));
    default:
      return kept(all(4));
  }
}

// ── Its words ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What holds words on a canvas: their size, their lines and the room around them, in world units. The web's own numbers
 * and its own font (`PLAIN`): what fits a note there fits it here, and its lines end at the same words.
 */
export const NOTE_WORDS = { size: 16, line: 1.4, pad: 16 } as const;
export const TEXT_WORDS = { size: 24, line: 1.35, pad: 0 } as const;
export const FORM_WORDS = { size: 18, line: 1.35, pad: 12 } as const;
/** The size of an arrow's words. */
export const LABEL_SIZE = 14;

/** The size a thing's words are drawn at, in world units. */
export const wordsSize = ({ type, style }: Pick<ShapeView, "type" | "style">): number =>
  style?.size ?? (type === "note" ? NOTE_WORDS : type === "text" ? TEXT_WORDS : FORM_WORDS).size;

const PLAIN = {
  font: "body",
  fontRef: "source-sans-3",
  fontFamily: "Source Sans 3",
  category: "sans",
  weight: 400,
  align: "left",
  valign: "top",
  tracking: 0,
  caps: false,
  padding: 0,
} as const;

/** The face words are in where they name none. */
export const PLAIN_FACE = { ref: PLAIN.fontRef, weight: PLAIN.weight, italic: false } as const;

/** How a thing's words look (ADR 0220 §3): its own style over the canvas's. */
export function wordsLook(shape: ShapeView, color: string): TextLook {
  const { type, style } = shape;
  const own = type === "note" ? NOTE_WORDS : type === "text" ? TEXT_WORDS : FORM_WORDS;
  const s: CanvasTextStyle = style ?? {};
  return {
    ...PLAIN,
    size: s.size ?? own.size,
    color,
    ...(type === "shape" ? { align: "center" as const, valign: "middle" as const } : {}),
    lineHeight: s.lineHeight ?? own.line,
    ...(s.font ? { fontRef: s.font } : {}),
    ...(s.align ? { align: s.align } : {}),
    ...(s.valign ? { valign: s.valign } : {}),
    ...(s.weight ? { weight: s.weight } : {}),
    ...(s.tracking ? { tracking: s.tracking } : {}),
    ...(s.caps ? { caps: true } : {}),
  };
}

/** The faces a canvas's words are in, for it to open with them. */
export const canvasFaces = (doc: Y.Doc): NativeFace[] =>
  facesOf(
    readShapes(doc, { text: false }).flatMap((shape): Lettering[] => {
      if (holdsWords(shape)) return [wordsLook(shape, "")];
      return shape.label ? [PLAIN] : [];
    }),
  );

export const padOf = ({ type, style }: Pick<ShapeView, "type" | "style">): number =>
  style?.padding ?? (type === "note" ? NOTE_WORDS : type === "text" ? TEXT_WORDS : FORM_WORDS).pad;

/**
 * What of a thing is in sight as one writes of it, and the size its words have there: all of it for its own words, the
 * corner a section's name begins at (which is as large at any zoom), the middle of an arrow. Null where it isn't drawn.
 */
export function wordsPlace(shape: ShapeView, as: Writes, byId: CanvasView["byId"]): { box: WBox; size: number } | null {
  if (as === "write") return { box: shapeBounds(shape, byId), size: wordsSize(shape) };
  if (as === "name") return { box: { x: shape.x, y: shape.y, w: 0, h: 0 }, size: Number.POSITIVE_INFINITY };
  const line = arrowLine(shape, byId);
  return line && { box: { ...routeOf(line, shape).mid, w: 0, h: 0 }, size: LABEL_SIZE };
}

/** Words smaller than this on the screen (points) say nothing: a faint bar stands for each paragraph. */
export const LEAST_WORDS = 3;

/** A paragraph as a bar, in world units: as wide as its words, as tall as the lines they would take. */
export function wordBars(rich: RichDoc, { size, lineHeight }: Pick<TextLook, "size" | "lineHeight">, room: number) {
  return rich.flatMap(({ runs }) => {
    const letters = runs.reduce((n, run) => n + run.text.length, 0);
    if (!letters) return [];
    const long = letters * size * 0.5;
    const line = size * lineHeight;
    const lines = Math.max(1, Math.ceil(long / Math.max(1, room)));
    return [{ w: Math.min(room, long), h: (lines - 0.4) * line, gap: line * 0.4 }];
  });
}

/** The most pixels a drawing of its own keeps in memory (4 bytes each): a larger one is drawn smaller, and scaled. */
const MOST_PIXELS = 4_000_000;
/** The longest side a part of the screen is laid out at, in points: an iPhone draws no words on a longer one. */
const LONGEST = 4000;

/** A picture is read anew only at these steps of zoom, always with the pixels it needs: half as much again each. */
export const pictureAt = (k: number) => 2 ** (Math.ceil(Math.log2(k) * 2 - 1e-6) / 2);

/** How many points a unit a thing `w` by `h` world units large is laid out at, of `k`: less when it would be too much. */
export function laidAt(w: number, h: number, k: number, { drawn = false, density = 3 } = {}): number {
  const side = LONGEST / Math.max(w, h, 1);
  const pixels = drawn ? Math.sqrt(MOST_PIXELS / Math.max(1, w * h)) / density : Number.POSITIVE_INFINITY;
  return Math.min(k, side, pixels);
}
