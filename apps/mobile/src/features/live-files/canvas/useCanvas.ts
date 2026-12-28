import { type LiveRoom, nextFrame, useLiveDocVersion } from "@agenteschat/client";
import { type CanvasView, canvasReader } from "@agenteschat/live/canvas";
import { useEffect, useMemo } from "react";
import * as Y from "yjs";

/** What the screen reads until the file is here: a canvas with nothing on it. */
const NOWHERE = new Y.Doc();

/**
 * A canvas as plain data (ADR 0196 §2), read again where it changed (`canvasReader`) and once a frame at most: whatever
 * anyone (an agent laying out a screen) does in a burst redraws it once a frame, and only the things it touched.
 */
export function useCanvas(room: LiveRoom | null): CanvasView {
  const doc = room?.doc ?? NOWHERE;
  const reader = useMemo(() => canvasReader(doc), [doc]);
  useEffect(() => reader.stop, [reader]);
  const version = useLiveDocVersion(room, nextFrame);
  return useMemo(() => reader.read(version), [reader, version]);
}
