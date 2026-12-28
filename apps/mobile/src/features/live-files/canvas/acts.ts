import { outermostGroup } from "@agenteschat/live";
import {
  type CanvasView,
  NOTE_COLORS,
  type NoteColor,
  type ShapePatch,
  type ShapeView,
  SOFT_FILLS,
} from "@agenteschat/live/canvas";
import { richText } from "@agenteschat/live/rich";
import type { IconName } from "@/ui";
import { actGroups } from "../logic";
import type { ChosenWords } from "../shared/ChosenGlass";
import { canvasSelection, fileOf, holdsWords, isInk, PEN_INKS, pendingWords, retryable } from "./logic";

/*
 * What may be done to what is on a canvas and to the canvas itself, on the phone (ADR 0196 §9, ADR 0339): in the groups
 * their menus show, and what the glass says of what is chosen. Pure: the screens draw it and the tests read it.
 */

type T = (key: string, options?: Record<string, unknown>) => string;

export type ThingAct =
  | "ask"
  | "variations"
  | "write"
  | "name"
  | "label"
  | "copy"
  | "open"
  | "crop"
  | "retry"
  | "duplicate"
  | "several"
  | "front"
  | "back"
  | "unlock"
  | "delete";

export type PlaneAct = "note" | "text" | "comment" | "fit";

interface Hands {
  /** This person may change the file. */
  edits: boolean;
  /** There is an agent they may ask about it. */
  asks: boolean;
}

/** The things with these ids that are still there. */
export const shapesOf = (ids: readonly string[], byId: CanvasView["byId"]): ShapeView[] =>
  ids.flatMap((id) => byId.get(id) ?? []);

const wordsOf = ({ text }: ShapeView) => richText(text ?? []).trim();

/** What one writes of a thing: its words, a section's name or an arrow's label. */
export type Writes = "write" | "name" | "label";
export const writesOf = (shape: ShapeView): Writes | null =>
  holdsWords(shape) ? "write" : shape.type === "frame" ? "name" : shape.type === "arrow" ? "label" : null;

/** Whether part of a picture may be cut out: one that stands straight, and isn't locked. */
export const crops = ({ type, asset, locked, rot }: ShapeView) => type === "image" && !!asset && !locked && !rot;

/** At most eight, as a menu at the finger holds. `several`: the person is choosing one thing after another already. */
export function thingActs(
  shapes: readonly ShapeView[],
  { count, several, edits, asks }: Hands & { count: number; several: boolean },
): ThingAct[][] {
  const only = shapes.length === 1 ? shapes[0] : undefined;
  const others = count > shapes.length;
  const locked = shapes.length > 0 && shapes.every((one) => one.locked);
  const picture = shapes.some(({ type, asset }) => type === "image" && asset);
  return actGroups<ThingAct>([
    [asks && "ask", asks && edits && picture && "variations"],
    [
      (edits && only && writesOf(only)) || false,
      only !== undefined && wordsOf(only) !== "" && "copy",
      only !== undefined && !!fileOf(only) && "open",
      edits && only !== undefined && crops(only) && "crop",
      edits && only !== undefined && retryable(only) && "retry",
      edits && !shapes.some(({ type }) => type === "pending") && "duplicate",
      others && !several && (edits || asks) && "several",
    ],
    [edits && others && !locked && "front", edits && others && !locked && "back"],
    [edits && locked && "unlock", edits && "delete"],
  ]);
}

export const planeActs = ({ edits, empty }: Pick<Hands, "edits"> & { empty: boolean }): PlaneAct[][] =>
  actGroups<PlaneAct>([
    [edits && "note", edits && "text"],
    ["comment", !empty && "fit"],
  ]);

export const THING_ICONS = {
  variations: "sparkle",
  write: "pen",
  name: "pen",
  label: "pen",
  copy: "copy",
  open: "file",
  crop: "crop",
  retry: "replay",
  duplicate: "duplicate",
  several: "checkc",
  front: "up",
  back: "down",
  unlock: "lock",
  delete: "trash",
} as const satisfies Record<Exclude<ThingAct, "ask">, IconName>;

export const PLANE_ICONS = {
  note: "note",
  text: "textTool",
  comment: "comment",
  fit: "expand",
} as const satisfies Record<PlaneAct, IconName>;

// ── What the glass says of it ─────────────────────────────────────────────────────────────────────────────────────

/** What a thing is: "Note", "Star", "Line". */
export function kindOf(t: T, { type, kind, heads }: ShapeView): string {
  if (type === "shape") return t(`live.canvas.shapeKinds.${kind ?? "rect"}`);
  if (type === "pending") return t("live.canvas.kinds.image");
  if (type === "arrow" && heads?.end === "none" && heads.start !== "arrow") return t("live.canvas.kinds.line");
  return t(`live.canvas.kinds.${type}`);
}

const HINTS: Record<Writes, string> = {
  write: "live.canvas.placeholders.note",
  name: "live.canvas.renameFrame",
  label: "live.canvas.placeholders.label",
};
/** What stands in a thing's words while it has none. */
export const hintOf = (shape: ShapeView): string => {
  const writes = writesOf(shape);
  return shape.type === "text" || !writes ? "live.canvas.placeholders.text" : HINTS[writes];
};

/** The place one writes in, for a screen reader: whose words they are. */
export const fieldOf = ({ type }: Pick<ShapeView, "type">, as: Writes): string => {
  if (as === "name") return "live.canvas.renameFrame";
  if (as === "label") return "live.canvas.arrowLabel";
  return `live.canvas.textBox.${type === "note" || type === "text" ? type : "label"}`;
};

/** What one thing says for itself. */
export function saysOf(t: T, shape: ShapeView): string {
  if (shape.type === "frame") return shape.name?.trim() ?? "";
  if (shape.type === "arrow") return shape.label?.trim() ?? "";
  if (shape.type === "image") return (shape.alt ?? shape.gen?.prompt ?? "").trim();
  if (shape.type === "pending") return t(pendingWords(shape));
  return wordsOf(shape);
}

/** In one line of the glass. `edits`: who may change it is told what to write where nothing is said yet. */
export function chosenSays(
  t: T,
  shapes: readonly ShapeView[],
  { groups }: Pick<CanvasView, "groups">,
  edits: boolean,
): ChosenWords | null {
  const [first] = shapes;
  if (!first) return null;
  const one = (shown: string): ChosenWords => ({ over: null, shown, empty: false });
  if (shapes.length > 1) {
    const many = canvasSelection(t, shapes)?.label ?? "";
    // What holds together goes by the name it was given: an agent's screen.
    const whole = first.group && outermostGroup(groups, first.group);
    const same = whole && shapes.every(({ group }) => group && outermostGroup(groups, group) === whole);
    const name = same ? groups.find(({ id }) => id === whole)?.name : undefined;
    return name ? { over: many, shown: name, empty: false } : one(many);
  }
  const kind = kindOf(t, first);
  const said = saysOf(t, first).replace(/\s+/g, " ");
  if (said) return { over: kind, shown: said, empty: false };
  return edits && writesOf(first) ? { over: kind, shown: t(hintOf(first)), empty: true } : one(kind);
}

// ── Its colour ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What of a thing takes a colour from the glass: a note's paper, a form's or a section's fill, a line. */
export type Paints = "note" | "fill" | "line";
const PAINTED: Partial<Record<ShapeView["type"], Paints>> = {
  note: "note",
  shape: "fill",
  frame: "fill",
  arrow: "line",
  draw: "line",
};

/** What all of them have to paint, null when they have nothing in common. */
export function paintOf(shapes: readonly ShapeView[]): Paints | null {
  const [first] = shapes;
  const paint = first && PAINTED[first.type];
  return paint && shapes.every(({ type }) => PAINTED[type] === paint) ? paint : null;
}

/** The colour a thing has: null, the one it comes with, which is black for a line. */
export function toneOf({ type, color, fill, stroke }: ShapeView): string | null {
  if (type === "note") return color ?? "yellow";
  if (PAINTED[type] === "fill") return fill?.toLowerCase() ?? null;
  return stroke && !isInk(stroke) ? stroke.toLowerCase() : null;
}

/** A colour the glass offers. */
export interface Tone {
  tone: string | null;
  /** The key of its name, and of those it is one of, where a soft and a strong one go by the same name. */
  name: string;
  among?: string;
}

const named = (color: NoteColor, tone: string): Tone => ({ tone, name: `live.canvas.colors.${color}` });
const inkOf = ({ key, color }: (typeof PEN_INKS)[number]): Tone => ({ tone: color, name: `live.canvas.inks.${key}` });
const NOTES = NOTE_COLORS.map((color) => named(color, color));
const LINES = PEN_INKS.map((ink) => ({ ...inkOf(ink), tone: isInk(ink.color) ? null : ink.color }));
const NONE: Tone = { tone: "none", name: "live.canvas.bar.noFill" };
const FILLS: readonly Tone[] = [
  { tone: null, name: "live.canvas.bar.auto" },
  NONE,
  ...NOTE_COLORS.map((color) => ({ ...named(color, SOFT_FILLS[color]), among: "live.canvas.bar.soft" })),
  ...PEN_INKS.map((ink) => ({ ...inkOf(ink), among: "live.canvas.bar.strong" })),
];

/** The colours these things may take. A section always has a ground of its own. */
export function tonesFor(shapes: readonly ShapeView[]): readonly Tone[] {
  const paint = paintOf(shapes);
  if (paint === "note") return NOTES;
  if (paint === "line") return LINES;
  if (paint !== "fill") return [];
  return shapes.some(({ type }) => type === "frame") ? FILLS.filter((fill) => fill !== NONE) : FILLS;
}

/** What gives a thing that colour. */
export const painted = ({ type }: Pick<ShapeView, "type">, tone: string | null): ShapePatch =>
  type === "note" ? { color: tone as NoteColor | null } : PAINTED[type] === "fill" ? { fill: tone } : { stroke: tone };
