import type { CanvasView } from "@agenteschat/live/canvas";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { useLatest } from "../../shared/parts";
import { cornerOf, type Pt, stretched, type WBox } from "./camera";
import { carriedBy, NOTHING, ringsOf, withBox } from "./hand";
import { keepsRatio, stretchable } from "./logic";
import type { Lift, Travel } from "./Placed";
import { holds, type PlaneTouch } from "./plane-touch";

const NOWHERE: Pt = { x: 0, y: 0 };
/** A finger that comes back to within this far of where it took something (points) leaves it where it was. */
const NOWHERE_NEW = 0.5;

interface HandProps {
  touch: PlaneTouch;
  travel: Pick<SharedValue<Travel>, "get">;
  view: CanvasView;
  chosen: readonly string[];
  /** Whether a finger moves and stretches it. */
  free: boolean;
  /** Writes in the file that it was let go of, `by` that many world units from where it was. Answers whether it did. */
  onDrop: (ids: readonly string[], by: Pt) => boolean;
  onStretch: (id: string, box: WBox) => void;
}

/**
 * What is chosen on a canvas while a finger moves it or pulls its handle (ADR 0339). Moving it is the UI thread's
 * alone: the file hears where it was let go of, and what of the finger's way the file holds is counted off that way in
 * the same drawing as the thing's new place, so that nothing on the screen moves as it lands. A thing that is stretched
 * is laid out again as it goes, its words with it.
 */
export function useHand({ touch, travel, view, chosen, free, onDrop, onStretch }: HandProps) {
  const key = chosen.join(" ");
  const [so, setSo] = useState({ key, of: 1, dropped: NOWHERE });
  if (so.key !== key) setSo({ key, of: so.of + 1, dropped: NOWHERE });
  const { of, dropped } = so;
  const lift = useMemo<Lift>(() => ({ travel, of, dropped }), [travel, of, dropped]);

  const [stretch, setStretch] = useState<{ id: string; box: WBox } | null>(null);
  const shown = useMemo(() => (stretch ? withBox(view, stretch.id, stretch.box) : view), [view, stretch]);
  const carried = useMemo(() => (free ? carriedBy(chosen, shown) : NOTHING), [free, chosen, shown]);
  const rings = useMemo(() => ringsOf(chosen, shown, carried), [chosen, shown, carried]);
  const only = chosen.length === 1 ? view.byId.get(chosen[0] ?? "") : undefined;
  const pulls = free && stretchable(only) ? only : undefined;

  useLayoutEffect(() => {
    scheduleOnUI(holds, touch, {
      of,
      dropped,
      places: rings.filter(({ way }) => way !== "still").map(({ at }) => at),
      corner: pulls ? cornerOf(pulls, pulls.rot) : null,
      side: pulls ? Math.min(pulls.w, pulls.h) : 0,
      goes: carried.ids.length > 0,
      bent: carried.bent.map(({ arrow: { route, heads, strokeWidth }, ...ends }) => ({
        ...ends,
        ...(route ? { route } : {}),
        ...(heads ? { heads } : {}),
        ...(strokeWidth ? { strokeWidth } : {}),
      })),
    });
  }, [touch, of, dropped, rings, pulls, carried]);

  const drops = useLatest((to: Travel, zoom: number) => {
    // Another choice by now: what a finger did to the last one is over.
    if (to.of !== of) return;
    const by = { x: to.x - dropped.x, y: to.y - dropped.y };
    if (Math.hypot(by.x, by.y) * zoom >= NOWHERE_NEW && onDrop(carried.ids, by))
      setSo({ key, of, dropped: { x: to.x, y: to.y } });
    else touch.gone.set({ of, ...dropped });
  });

  const start = useRef<WBox | null>(null);
  const next = useRef<{ id: string; box: WBox } | null>(null);
  const drawn = useRef<number | null>(null);
  const pulled = useLatest((by: Pt, zoom: number) => {
    if (!pulls) return;
    const { id, x, y, w, h, rot = 0 } = pulls;
    start.current ??= { x, y, w, h };
    next.current = { id, box: stretched(start.current, rot, by, keepsRatio(pulls), zoom) };
    // However often the finger is heard of, it is drawn once a frame.
    drawn.current ??= requestAnimationFrame(() => {
      drawn.current = null;
      setStretch(next.current);
    });
  });
  const stretches = useLatest(() => {
    const last = next.current;
    if (drawn.current !== null) cancelAnimationFrame(drawn.current);
    start.current = next.current = drawn.current = null;
    setStretch(null);
    if (last) onStretch(last.id, last.box);
  });

  return { view: shown, lift, carried, rings, pulls: pulls !== undefined, drops, pulled, stretches };
}
