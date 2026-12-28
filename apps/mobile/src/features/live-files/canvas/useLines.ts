import { type ArrowEnd, type CanvasView, isBoxEnd, resolveEnd } from "@agenteschat/live/canvas";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSharedValue } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { haptics } from "@/ui";
import { useLatest } from "../../shared/parts";
import type { Aimed } from "./Ink";
import { type Drawing, driesUp, type PlaneTouch } from "./plane-touch";
import { arrowEnds } from "./press";

/** The things an arrow under the finger is tied to. */
interface Tied {
  from: string | null;
  to: string | null;
}
const LOOSE: Tied = { from: null, to: null };

/** A line the canvas doesn't bring back within this goes from under the finger all the same (ms). */
const AT_MOST = 400;

interface LinesProps {
  touch: PlaneTouch;
  view: CanvasView;
  /** Writes a line in the file, drawn at that zoom. Answers the thing it is there, null for none. */
  onStroke: (points: readonly number[], zoom: number) => string | null;
  onArrow: (from: ArrowEnd, to: ArrowEnd) => string | null;
}

/**
 * The lines a finger draws on a canvas (ADR 0339): what an arrow is tied to as it goes, and its way into the file. A
 * line stays as the finger drew it until the canvas draws the thing the file has of it.
 */
export function useLines({ touch, view, onStroke, onArrow }: LinesProps) {
  const aimed = useSharedValue<Aimed>({ of: 0, from: null, to: null });
  const [tied, setTied] = useState(LOOSE);
  /** The same, as the next step of the finger finds it. */
  const now = useRef(LOOSE);
  const waits = useRef<{ of: number; id: string } | null>(null);

  const ties = (next: Tied) => {
    now.current = next;
    setTied(next);
  };
  const lets = useLatest(() => {
    if (now.current !== LOOSE) ties(LOOSE);
  });
  const dries = (of: number) => scheduleOnUI(driesUp, touch, of);
  const given = (of: number, id: string | null) => {
    if (!id) {
      dries(of);
      return;
    }
    waits.current = { of, id };
    setTimeout(() => dries(of), AT_MOST);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the canvas is drawn with it.
  useLayoutEffect(() => {
    const line = waits.current;
    if (!line || !view.byId.has(line.id)) return;
    waits.current = null;
    // It is part of this very drawing, which is on the screen by then.
    requestAnimationFrame(() => requestAnimationFrame(() => dries(line.of)));
  }, [view]);

  const drew = useLatest((line: Drawing, zoom: number) => given(line.of, onStroke(line.points, zoom)));
  const aims = useLatest(({ of, points }: Drawing, zoom: number) => {
    const ends = arrowEnds(points, zoom, view);
    const thing = (end: ArrowEnd | undefined) => (end && "shape" in end ? end.shape : null);
    const next = { from: thing(ends?.from), to: thing(ends?.to) };
    const was = now.current;
    if (next.from === was.from && next.to === was.to) return;
    if ((next.from && next.from !== was.from) || (next.to && next.to !== was.to)) haptics.selection();
    const boxOf = (id: string | null) => {
      const on = id && resolveEnd({ shape: id }, view.byId);
      return on && isBoxEnd(on) ? on : null;
    };
    aimed.set({ of, from: boxOf(next.from), to: boxOf(next.to) });
    ties(next);
  });
  const drawn = useLatest(({ of, points }: Drawing, zoom: number) => {
    lets();
    const ends = arrowEnds(points, zoom, view);
    given(of, ends && onArrow(ends.from, ends.to));
  });

  /** The things it is tied to, to be ringed. */
  const on = useMemo(() => [...new Set([tied.from, tied.to])].filter((id) => id !== null), [tied]);
  return { aimed, on, lets, drew, aims, tied: drawn };
}
