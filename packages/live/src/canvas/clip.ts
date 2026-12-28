import type * as Y from "yjs";
import type { PeerUser } from "../awareness";
import { cleanScreen, type LiveGroup, usedGroups } from "../groups";
import { newId } from "../ids";
import type { Point } from "./geometry";
import { addShape, putShapeGroups, setScreen } from "./ops";
import { frameAt } from "./place";
import { ancestorsOf, arrowLine, descendantsOf, readCanvasGroups, readShapes, shapeIndex } from "./store";
import type { ArrowEnd, NewShape, ShapeView } from "./types";

/**
 * Copying shapes within a canvas and between canvases (ADR 0196 §2): the shapes as plain data, with what they need to
 * come back whole somewhere else (what's inside a copied frame, the arrows between copied shapes, where an arrow's
 * ends were in case what they were tied to stays behind, the groups they hold together in).
 */

export interface ClipShape extends ShapeView {
  /** An arrow's ends where they were, for an end whose shape wasn't copied. */
  ends?: { from: Point; to: Point };
}

export interface CanvasClip {
  v: 1;
  /** The canvas they came from (its pictures are its own). */
  file: string;
  shapes: ClipShape[];
  /** The groups the shapes are in, and those they sit in. A screen (ADR 0276) only when all of it was copied. */
  groups?: LiveGroup[];
}

/** The groups copied shapes hold together in; a screen some piece of which stayed behind is a plain group. */
function groupsOf(shapes: readonly ShapeView[], groups: readonly LiveGroup[], copied: ReadonlySet<string>) {
  const named = (of: readonly ShapeView[]) =>
    usedGroups(
      groups,
      of.flatMap((s) => (s.group ? [s.group] : [])),
    );
  const come = named(shapes.filter((s) => copied.has(s.id)));
  const torn = named(shapes.filter((s) => !copied.has(s.id)));
  return groups
    .filter((g) => come.has(g.id))
    .map(({ screen, ...g }) => (screen && !torn.has(g.id) ? { ...g, screen } : g));
}

/**
 * The shapes to copy for a selection: the chosen ones, everything inside chosen frames, and the arrows whose two ends
 * are among them; never a placeholder (it belongs to its request). In drawing order.
 */
export function copyShapes(doc: Y.Doc, fileId: string, ids: readonly string[]): CanvasClip | null {
  const shapes = readShapes(doc);
  const byId = shapeIndex(shapes);
  const chosen = new Set(ids.filter((id) => byId.has(id)));
  for (const id of descendantsOf(chosen, shapes)) chosen.add(id);
  for (const s of shapes) {
    if (s.type !== "arrow" || chosen.has(s.id)) continue;
    const tied = (end: ArrowEnd | undefined) => !!end && "shape" in end && chosen.has(end.shape);
    if (tied(s.from) && tied(s.to)) chosen.add(s.id);
  }
  const out: ClipShape[] = [];
  for (const s of shapes) {
    if (!chosen.has(s.id) || s.type === "pending") continue;
    const clip: ClipShape = { ...s };
    if (s.type === "arrow") {
      const line = arrowLine(s, byId);
      if (line) clip.ends = { from: { x: line.x1, y: line.y1 }, to: { x: line.x2, y: line.y2 } };
    }
    out.push(clip);
  }
  if (!out.length) return null;
  const groups = groupsOf(shapes, readCanvasGroups(doc), new Set(out.map((s) => s.id)));
  return { v: 1, file: fileId, shapes: out, ...(groups.length ? { groups } : {}) };
}

const DROPPED_KEYS = ["id", "z", "ends", "parent", "group", "text", "type"] as const;

/**
 * Puts a clip's shapes on the canvas, moved by (`dx`, `dy`), as new shapes with new ids: frames before what's inside
 * them, arrows last and tied to the new copies of their shapes (an end whose shape didn't come stays where it was).
 * What held together holds together, in groups of its own. A shape whose frame didn't come goes into the frame under
 * it, if any. One transaction, so one undo step. Returns the new ids of the top-level shapes (what to select): not the
 * arrows tied at both ends to pasted shapes, which go wherever those go. `by`: who pastes, whom the copies say made
 * them (the apps' own edits carry no author).
 */
export function pasteClip(
  doc: Y.Doc,
  clip: CanvasClip,
  dx: number,
  dy: number,
  origin: unknown,
  by?: PeerUser,
): string[] {
  const byOld = new Map(clip.shapes.map((s) => [s.id, s]));
  const depth = (s: ClipShape) => ancestorsOf(s.id, byOld).length;
  const ordered = [
    ...clip.shapes.filter((s) => s.type === "frame").sort((a, b) => depth(a) - depth(b)),
    ...clip.shapes.filter((s) => s.type !== "frame" && s.type !== "arrow"),
    ...clip.shapes.filter((s) => s.type === "arrow"),
  ];
  const made = new Map<string, string>();
  const groups = new Map((clip.groups ?? []).map((g) => [g.id, newId()]));
  const top: string[] = [];
  doc.transact(() => {
    let missing = false;
    try {
      const copies = (clip.groups ?? []).map(({ id, name, parent }) => {
        const outer = parent && groups.get(parent);
        return { id: groups.get(id) as string, ...(name ? { name } : {}), ...(outer ? { parent: outer } : {}) };
      });
      putShapeGroups(doc, copies, origin);
    } catch {
      // Past the canvas's limits: the shapes come on their own.
      groups.clear();
    }
    for (const s of ordered) {
      if (s.type === "pending") continue;
      const rest: Record<string, unknown> = { ...s };
      for (const key of DROPPED_KEYS) delete rest[key];
      const shape = { type: s.type, ...rest } as NewShape;
      if (s.text) shape.text = s.text;
      if (by) shape.by = by;
      const group = s.group && groups.get(s.group);
      if (group) shape.group = group;
      const parent = s.parent ? made.get(s.parent) : undefined;
      let follows = false;
      if (s.type === "arrow") {
        const end = (e: ArrowEnd | undefined, fallback: Point | undefined): ArrowEnd | null => {
          if (e && "shape" in e && made.has(e.shape)) return { shape: made.get(e.shape) as string };
          const p = e && !("shape" in e) ? e : fallback;
          return p ? { x: p.x + dx, y: p.y + dy } : null;
        };
        const from = end(s.from, s.ends?.from);
        const to = end(s.to, s.ends?.to);
        if (!from || !to) continue;
        follows = "shape" in from && "shape" in to;
        shape.from = from;
        shape.to = to;
        delete shape.x;
        delete shape.y;
        delete shape.w;
        delete shape.h;
      } else {
        shape.x = s.x + dx;
        shape.y = s.y + dy;
        if (parent) shape.parent = parent;
        else {
          const under = frameAt(doc, s.x + dx + s.w / 2, s.y + dy + s.h / 2);
          if (under) shape.parent = under;
        }
      }
      try {
        const id = addShape(doc, shape, origin);
        made.set(s.id, id);
        if (!parent && !follows) top.push(id);
      } catch {
        // A shape this canvas can't hold (past its limits): the rest still come.
        missing = true;
      }
    }
    if (missing) return;
    for (const { id, screen: laid } of clip.groups ?? []) {
      const copy = groups.get(id);
      const screen = cleanScreen(laid);
      if (copy && screen) setScreen(doc, copy, { ...screen, x: screen.x + dx, y: screen.y + dy }, origin);
    }
  }, origin);
  return top;
}
