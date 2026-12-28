import type { LiveRoom } from "@agenteschat/client";
import { nextFrame } from "@agenteschat/client";
import {
  type CanvasReader,
  type CanvasView,
  canvasGroupsMapOf,
  canvasReader,
  shapesMapOf,
} from "@agenteschat/live/canvas";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type * as Y from "yjs";

/**
 * A canvas as plain data, kept in step with the document (`canvasReader`: only what a change touched is read again,
 * and each unchanged shape keeps its object, so the shapes drawn from it don't redraw). Redraws wait for the next
 * frame, so a burst of changes (a drag, an agent placing images) draws once a frame.
 */
export interface ShapesSnapshot extends CanvasView {
  version: number;
}

export class CanvasShapes {
  private readonly reader: CanvasReader;
  private readonly shapes: Y.Map<Y.Map<unknown>>;
  private readonly groups: Y.Map<unknown>;
  private snap: ShapesSnapshot;
  private readonly listeners = new Set<() => void>();
  private cancel: (() => void) | null = null;

  private attached = false;

  constructor(doc: Y.Doc) {
    this.shapes = shapesMapOf(doc);
    this.groups = canvasGroupsMapOf(doc);
    this.reader = canvasReader(doc);
    this.snap = { ...this.reader.read(), version: 0 };
    // Made while the screen is drawn, which may come to nothing: it follows the document once attached.
    this.reader.stop();
  }

  private readonly again = () => {
    this.snap = { ...this.reader.read(), version: this.snap.version + 1 };
  };

  /** Starts following the document (reading it again whole, in case it changed meanwhile). */
  attach() {
    if (this.attached) return;
    this.attached = true;
    this.again();
    this.shapes.observeDeep(this.onChange);
    this.groups.observe(this.onChange);
    for (const l of [...this.listeners]) l();
  }

  /** Stops following it (the screen let go of it). */
  detach() {
    if (!this.attached) return;
    this.attached = false;
    this.cancel?.();
    this.cancel = null;
    this.shapes.unobserveDeep(this.onChange);
    this.groups.unobserve(this.onChange);
    this.reader.stop();
  }

  private readonly onChange = () => {
    this.cancel ??= nextFrame(() => {
      this.cancel = null;
      this.again();
      for (const l of [...this.listeners]) l();
    });
  };

  /** The shapes now, as of the last frame. */
  readonly get = (): ShapesSnapshot => this.snap;

  /** The shapes right now, without waiting for the frame (after the person's own edit, to act on it at once). */
  now(): ShapesSnapshot {
    if (this.cancel) {
      this.cancel();
      this.cancel = null;
      this.again();
    }
    return this.snap;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

/** The canvas's shapes for the room's document, redrawn once a frame when they change. */
export function useCanvasShapes(room: LiveRoom): { store: CanvasShapes; snapshot: ShapesSnapshot } {
  const store = useMemo(() => new CanvasShapes(room.doc), [room.doc]);
  useEffect(() => {
    store.attach();
    return () => store.detach();
  }, [store]);
  const snapshot = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { store, snapshot };
}
