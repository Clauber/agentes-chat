import * as Y from "yjs";
import { compareStack } from "../fractional";
import type { LiveGroup } from "../groups";
import { canvasGroupsMapOf, readCanvasGroups, readShape, shapesMapOf } from "./store";
import type { ShapeView } from "./types";

/** A canvas as plain data. */
export interface CanvasView {
  /** Every shape in drawing order: frames first, then the rest, each by stacking key. */
  list: readonly ShapeView[];
  byId: ReadonlyMap<string, ShapeView>;
  groups: readonly LiveGroup[];
}

export interface CanvasReader {
  /** The canvas now. `at`: the version of the document it is asked for, which a memo around the read must depend on. */
  read: (at?: number) => CanvasView;
  stop: () => void;
}

/** Frames sit under what is in them. */
export const byDrawing = (a: ShapeView, b: ShapeView): number =>
  Number(b.type === "frame") - Number(a.type === "frame") || compareStack(a, b);

/**
 * A canvas as plain data for drawing, read again only where it changed (ADR 0196 §2): it holds up to 5,000 shapes, and
 * each one nobody touched keeps its object, so it isn't drawn again while an agent places another one. It follows the
 * document from its first read, until `stop`.
 */
export function canvasReader(doc: Y.Doc): CanvasReader {
  const shapes = shapesMapOf(doc);
  const groupsMap = canvasGroupsMapOf(doc);
  const kept = new Map<string, ShapeView>();
  let touched = new Set<string>();
  let list: readonly ShapeView[] | null = null;
  let groups: LiveGroup[] | null = null;
  let last: CanvasView | null = null;
  let follows = false;

  const changed = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const event of events) {
      // On the shapes' own map its keys are the shapes put in or taken out. Inside a shape, its id starts the path.
      const ids = event.target === shapes ? (event as Y.YMapEvent<unknown>).keysChanged : [event.path[0]];
      for (const id of ids) if (typeof id === "string") touched.add(id);
    }
    if (touched.size) last = list = null;
  };
  const regrouped = () => {
    last = groups = null;
  };

  return {
    read: () => {
      if (!follows) {
        follows = true;
        kept.clear();
        touched = new Set(shapes.keys());
        last = list = groups = null;
        shapes.observeDeep(changed);
        groupsMap.observe(regrouped);
      }
      if (last) return last;
      for (const id of touched) {
        const map: unknown = shapes.get(id);
        const view = map instanceof Y.Map ? readShape(id, map as Y.Map<unknown>) : null;
        if (view) kept.set(id, view);
        else kept.delete(id);
      }
      touched.clear();
      list ??= [...kept.values()].sort(byDrawing);
      groups ??= readCanvasGroups(doc);
      last = { list, byId: new Map(list.map((shape) => [shape.id, shape])), groups };
      return last;
    },
    stop: () => {
      if (!follows) return;
      follows = false;
      shapes.unobserveDeep(changed);
      groupsMap.unobserve(regrouped);
    },
  };
}
