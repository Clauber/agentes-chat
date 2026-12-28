import type { LiveRoom } from "@agenteschat/client";
import { useIsFocused } from "expo-router";
import { useEffect } from "react";
import { useLatest } from "../../shared/parts";
import { type Pt, peerViewOf } from "./camera";
import type { PlaneCamera } from "./plane-camera";
import { useRested } from "./useRested";

/** The most things one says one has in hand. */
const MOST = 200;

/**
 * What everyone else on a canvas sees of this person (ADR 0196 §5): what they chose and whether they change it, what
 * they look at once the plane rests, and, told by what this gives back, where their finger last did something.
 */
export function useCanvasPresence({
  room,
  camera,
  chosen,
  changes,
}: {
  room: LiveRoom | null;
  camera: PlaneCamera;
  chosen: readonly string[];
  changes: boolean;
}): (at: Pt) => void {
  const there = useIsFocused() ? room : null;
  useEffect(() => {
    there?.setLocal({
      mode: changes ? "editing" : "viewing",
      sel: chosen.length > 0 ? { canvas: chosen.slice(0, MOST) } : undefined,
    });
  }, [there, chosen, changes]);
  useRested(camera, (at, frame) => there?.setLocal({ view: peerViewOf(at, frame) }));
  return useLatest(({ x, y }: Pt) => {
    there?.setLocal({ cursor: { x: Math.round(x), y: Math.round(y), space: "canvas" } });
  });
}
