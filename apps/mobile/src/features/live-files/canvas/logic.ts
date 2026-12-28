import type { Peer } from "@agenteschat/live/awareness";
import {
  ancestorsOf,
  type Box,
  frameAt,
  placeBoxes,
  pointsBounds,
  readShapes,
  type ShapeType,
  type ShapeView,
  shapeIndex,
} from "@agenteschat/live/canvas";
import type * as Y from "yjs";

/**
 * A canvas on the phone (ADR 0196 §2, 0197): what may be done to a thing, where something new goes, what a picture
 * being made says, what others have chosen and the pen. Pure: the screen draws it and the tests read it.
 */

/** Whether the corner handle can stretch a shape: one at a time, not an arrow (its ends move it), not locked. */
export const stretchable = (s: Pick<ShapeView, "type" | "locked"> | undefined) =>
  !!s && !s.locked && s.type !== "arrow";

/** Pictures (and pictures being made) keep their proportions when stretched. */
export const keepsRatio = (s: Pick<ShapeView, "type">) => s.type === "image" || s.type === "pending";

/** Shapes whose words the phone edits. */
export const holdsWords = (s: Pick<ShapeView, "type">) => s.type === "note" || s.type === "text" || s.type === "shape";

/** The file of the Drive that a thing stands for: a page or a file's card. */
export const fileOf = ({ type, artifact }: Pick<ShapeView, "type" | "artifact">) =>
  type === "html" || type === "file" ? artifact : undefined;

// ── New things ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The longest side a picture takes when it lands (as `addShape` does with a natural size). */
export const PICTURE_SIDE = 640;

/** A picture's size on the canvas from its pixels: as it is, its longest side at most `PICTURE_SIDE`. */
export function pictureSize(width: number | null, height: number | null): { w: number; h: number } {
  const w = width && width > 0 ? width : PICTURE_SIDE;
  const h = height && height > 0 ? height : PICTURE_SIDE;
  const k = Math.min(1, PICTURE_SIDE / Math.max(w, h));
  return { w: w * k, h: h * k };
}

/**
 * Where new things go: free room nearest the middle of what the person looks at, one box each, never overlapping. In a
 * section they look at, that is room inside it.
 */
export function placeNear(
  doc: Y.Doc,
  near: { x: number; y: number },
  sizes: readonly { w: number; h: number }[],
): Box[] {
  if (sizes.length === 0) return [];
  // Each one placed before the next looks for room, so several land side by side.
  const w = Math.max(...sizes.map((b) => b.w));
  const h = Math.max(...sizes.map((b) => b.h));
  const section = frameAt(doc, near.x, near.y);
  const over = section ? [section, ...ancestorsOf(section, shapeIndex(readShapes(doc, { text: false })))] : [];
  const placed = placeBoxes(doc, { count: sizes.length, w, h, near, gap: 32, over });
  return sizes.map((size, i) => {
    const slot = placed.boxes[i] ?? { x: near.x - size.w / 2, y: near.y - size.h / 2, w, h };
    return { x: slot.x + (w - size.w) / 2, y: slot.y + (h - size.h) / 2, w: size.w, h: size.h };
  });
}

// ── Pictures being made (ADR 0197) ───────────────────────────────────────────────────────────────────────────────

/** What a placeholder says, as a key: waiting, being made, or why it failed (`live.images.*`). */
export function pendingWords(s: Pick<ShapeView, "status" | "error">): string {
  if (s.status === "queued") return "live.images.queued";
  if (s.status === "running") return "live.images.making";
  return `live.images.failed.${failureKey(s.error)}`;
}

/** A failure's code ("no_key") as its words' key ("noKey"); "other" for a code this build doesn't know. */
export function failureKey(code: string | undefined): string {
  switch (code) {
    case "no_key":
      return "noKey";
    case "too_many":
      return "tooMany";
    case "budget":
    case "limit":
    case "blocked":
    case "provider":
      return code;
    default:
      return "other";
  }
}

/** Whether "Tentar de novo" can bring a failed placeholder back (its request is known, and it is the person's turn). */
export const retryable = (s: Pick<ShapeView, "type" | "status" | "request">) =>
  s.type === "pending" && s.status === "failed" && !!s.request;

// ── Presence ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Everyone else's chosen shapes (that still exist), with who: their outline on the plane. */
export function peerPicks<P extends Pick<Peer, "self" | "state" | "clientId">>(
  peers: readonly P[],
  byId: ReadonlyMap<string, ShapeView>,
): { peer: P; ids: string[] }[] {
  return peers.flatMap((p) => {
    if (p.self) return [];
    const ids = (p.state.sel?.canvas ?? []).filter((id) => byId.has(id));
    return ids.length ? [{ peer: p, ids }] : [];
  });
}

/** Everyone else's pointer on the plane (world units), with who. */
export function peerPointers<P extends Pick<Peer, "self" | "state" | "clientId">>(peers: readonly P[]) {
  return peers.flatMap((p) => {
    const c = p.state.cursor;
    return !p.self && c && c.space === "canvas" ? [{ peer: p, at: { x: c.x, y: c.y } }] : [];
  });
}

// ── Drawing with a finger (ADR 0196 §2) ──────────────────────────────────────────────────────────────────────────

/** The most numbers (x, y, x, y…) one pen stroke keeps: the canvas's limit. */
export const STROKE_MAX = 4000;

/**
 * A finger's stroke (world x, y pairs, as the screen heard it) as few points as draw it: a point closer than `min` to
 * the last one kept goes (the last always stays, so the line ends where the finger lifted); while it is still over
 * `max` numbers, the spacing doubles.
 */
export function thinPoints(points: readonly number[], min: number, max = STROKE_MAX): number[] {
  const n = Math.floor(points.length / 2) * 2;
  if (n === 0) return [];
  let step = Math.max(0, min);
  for (let round = 0; round < 24; round++) {
    const kept: number[] = [points[0] as number, points[1] as number];
    for (let i = 2; i < n; i += 2) {
      const x = points[i] as number;
      const y = points[i + 1] as number;
      const lx = kept[kept.length - 2] as number;
      const ly = kept[kept.length - 1] as number;
      const last = i === n - 2;
      if (Math.hypot(x - lx, y - ly) >= step) kept.push(x, y);
      else if (last && (x !== lx || y !== ly)) {
        // The finger's last place replaces the last one kept (too close to keep both).
        if (kept.length > 2) kept.splice(kept.length - 2, 2, x, y);
        else kept.push(x, y);
      }
    }
    if (kept.length <= max) return kept;
    step = Math.max(step * 2, 1);
  }
  return points.slice(0, Math.min(max, n));
}

/** A stroke as a pen shape: its box (world units) and its points from the box's top-left corner; null for none. */
export function strokeShape(
  points: readonly number[],
): { x: number; y: number; w: number; h: number; points: number[] } | null {
  const box = pointsBounds(points);
  if (!box) return null;
  const rel: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    rel.push(round2((points[i] as number) - box.x), round2((points[i + 1] as number) - box.y));
  }
  return { x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h), points: rel };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Kinds as a selection's words count them (`live.canvas.count.*`): a picture on its way counts as a picture. */
const COUNTED: Record<ShapeType, string> = {
  image: "image",
  pending: "image",
  note: "note",
  text: "text",
  frame: "frame",
  shape: "shape",
  arrow: "arrow",
  draw: "draw",
  html: "html",
  file: "file",
};

/**
 * What a person has chosen on a canvas, in words for the conversation's quote and the agent (ADR 0199): "1 imagem",
 * "2 notas", "3 elementos" for a mix, with the shapes' ids; null for nothing chosen.
 */
export function canvasSelection(
  t: (key: string, options?: Record<string, unknown>) => string,
  shapes: readonly Pick<ShapeView, "id" | "type">[],
): { label: string; shapes: string[] } | null {
  if (shapes.length === 0) return null;
  const kinds = new Set(shapes.map((s) => COUNTED[s.type]));
  const count = shapes.length;
  const [only] = kinds;
  const label =
    kinds.size === 1 && only ? t(`live.canvas.count.${only}`, { count }) : t("live.canvas.count.items", { count });
  return { label, shapes: shapes.map((s) => s.id) };
}

// ── The pen's bar (ADR 0196 §2, the web's own choices) ───────────────────────────────────────────────────────────

/** The colors people draw with, in the pen bar's order. */
export const PEN_INKS = [
  { key: "red", color: "#e5484d" },
  { key: "ink", color: "#151514" },
  { key: "blue", color: "#0063d1" },
  { key: "green", color: "#2f9e44" },
  { key: "orange", color: "#f2a33a" },
] as const;

export type PenSize = "s" | "m" | "l";
export const PEN_SIZES: readonly PenSize[] = ["s", "m", "l"];

/** Each size's width in world units: the pen's lines, the highlighter's wide bands. */
export const PEN_WIDTHS: Record<"pen" | "marker", Record<PenSize, number>> = {
  pen: { s: 2, m: 4, l: 8 },
  marker: { s: 8, m: 16, l: 24 },
};

/** The pen as the person set it: pen or highlighter, a color, a size. */
export interface PenStyle {
  tool: "pen" | "marker";
  color: string;
  size: PenSize;
}

export const DEFAULT_PEN: PenStyle = { tool: "pen", color: "#151514", size: "m" };

/** What a stroke stores for a pen: its color, its width, and the highlighter (the pen is the default tool). */
export const strokeOf = (pen: PenStyle) => ({
  stroke: pen.color,
  strokeWidth: PEN_WIDTHS[pen.tool][pen.size],
  ...(pen.tool === "marker" ? { tool: "marker" as const } : {}),
});

/** Whether a color is near black (the ink people draw with), which the dark theme draws light. */
export function isInk(color: string): boolean {
  const hex = color.replace("#", "");
  const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join("") : hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return false;
  const n = Number.parseInt(full, 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 48;
}
