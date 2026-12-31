import type { PeerUser } from "@agenteschat/live/awareness";
import { arrowLine, type CanvasView, type ShapeView } from "@agenteschat/live/canvas";
import type { ImageSource } from "expo-image";
import { memo, useEffect, useMemo, useRef } from "react";
import type { SharedValue } from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui";
import { Arrow, LONG_LINE } from "./BoardLines";
import { type Laid, textInk, thingsIn } from "./board";
import { type Carried, NOTHING } from "./hand";
import type { Lift } from "./Placed";
import { Thing } from "./Things";

/** Past this many at once (an agent laying out a screen, a paste) they are just there. */
const MOST_FRESH = 12;
const NONE: ReadonlySet<string> = new Set();

/** What someone else puts in while the canvas is open, in the drawing it first shows in: it comes in softly. */
function useFresh({ list }: CanvasView, me: PeerUser | null): ReadonlySet<string> {
  const reduced = useReducedMotion();
  const before = useRef(list);
  useEffect(() => {
    before.current = list;
  }, [list]);
  return useMemo(() => {
    if (reduced || list === before.current) return NONE;
    const had = new Set(before.current.map(({ id }) => id));
    const mine = ({ by }: ShapeView) => by && by.kind === me?.kind && by.id === me.id;
    const came = list.filter((shape) => !had.has(shape.id) && !mine(shape));
    return came.length > MOST_FRESH ? NONE : new Set(came.map(({ id }) => id));
  }, [reduced, list, me]);
}

/**
 * The things of a canvas where they stand, one over the other (ADR 0196 §2): each drawn anew only as it changes, or as
 * the plane rests at another zoom. What is in the person's hands goes with the finger by itself (`Placed`).
 */
export const BoardThings = memo(function BoardThings({
  view,
  laid,
  carried = NOTHING,
  lift = null,
  veil = null,
  picture,
  me = null,
}: {
  view: CanvasView;
  laid: Laid;
  /** What a finger takes along, and how it goes (`lift`). */
  carried?: Carried;
  lift?: Lift | null;
  /** How much shows of the arrows that bend after it, which are drawn apart meanwhile. */
  veil?: Pick<SharedValue<number>, "get"> | null;
  picture: (asset: string) => ImageSource;
  me?: PeerUser | null;
}) {
  const { colors } = useTheme();
  const { along, bent } = carried;
  const bends = useMemo(() => new Set(bent.map(({ arrow }) => arrow.id)), [bent]);
  const shown = useMemo(() => thingsIn(view, laid, new Set([...along, ...bends])), [view, laid, along, bends]);
  const fresh = useFresh(view, me);
  return shown.map(({ shape, k }) => {
    const { id, type, w, h } = shape;
    const goes = along.has(id) ? lift : null;
    const line = type === "arrow" ? arrowLine(shape, view.byId) : null;
    // A long line draws what of it is near the screen alone.
    const long = line ? Math.hypot(line.x2 - line.x1, line.y2 - line.y1) : type === "draw" ? Math.hypot(w, h) : 0;
    const seen = long * k > LONG_LINE ? laid.box : undefined;
    const each = { k, lift: goes, seen, fresh: fresh.has(id) };
    if (type !== "arrow")
      return (
        <Thing
          key={id}
          shape={shape}
          picture={picture}
          ink={type === "text" ? textInk(shape, view, colors) : undefined}
          {...each}
        />
      );
    return line ? <Arrow key={id} arrow={shape} line={line} veil={bends.has(id) ? veil : null} {...each} /> : null;
  });
});
