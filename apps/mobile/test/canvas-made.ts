/** A canvas made for a test, whose things go by names, as the phone reads it. */
import { initLiveDoc, SYSTEM } from "@agenteschat/live";
import {
  type ArrowEnd,
  addShape,
  type CanvasView,
  canvasReader,
  groupShapes,
  type NewShape,
  type ShapeView,
} from "@agenteschat/live/canvas";
import * as Y from "yjs";

/** What is on it, by name: an arrow's ends and a thing's section are the names of others put there before it. */
export type Things = Record<string, NewShape>;

/** `groups`: what holds together, by the group's own name. */
export function canvasOf(things: Things, groups: Record<string, string[]> = {}) {
  const doc = new Y.Doc();
  initLiveDoc(doc, "canvas");
  const ids = new Map<string, string>();
  const idOf = (name: string): string => {
    const id = ids.get(name);
    if (!id) throw new Error(`nothing here is called ${name}`);
    return id;
  };
  const end = (at: ArrowEnd) => ("shape" in at ? { shape: idOf(at.shape) } : at);
  for (const [name, { from, to, parent, ...rest }] of Object.entries(things)) {
    const made = {
      ...rest,
      ...(from ? { from: end(from) } : {}),
      ...(to ? { to: end(to) } : {}),
      ...(parent ? { parent: idOf(parent) } : {}),
    };
    ids.set(name, addShape(doc, made, SYSTEM));
  }
  for (const [name, members] of Object.entries(groups)) groupShapes(doc, members.map(idOf), { name }, SYSTEM);
  const reader = canvasReader(doc);
  const view: CanvasView = reader.read();
  const names = new Map([...ids].map(([name, id]) => [id, name]));
  return {
    doc,
    view,
    /** What is on it by now. */
    now: (): CanvasView => reader.read(),
    idOf,
    /** The names of those ids, in alphabetical order. */
    names: (of: Iterable<string>) => [...of].map((id) => names.get(id) ?? id).sort(),
    thing: (name: string) => view.byId.get(idOf(name)) as ShapeView,
  };
}
