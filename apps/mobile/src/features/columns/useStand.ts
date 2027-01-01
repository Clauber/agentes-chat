import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Easing, type SharedValue, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/ui/theme";
import type { ColumnsShape } from "./logic";
import { columns } from "./store";

/** How the list and the page come to stand another way: in the time and on the curve of a page's slide. */
export const MOVES = { duration: 380, easing: Easing.bezier(0.32, 0.72, 0, 1) } as const;
/** The list as the page leaves it, by the system's own slide, which starts before the app hears of it: soon under it. */
const OPENS = { ...MOVES, duration: 240 } as const;
const AT_ONCE = { duration: 0 } as const;

/** The window the two stand in, whether one thing is shown whole in it, and whether a page is open, and stays. */
interface Seen {
  shape: ColumnsShape;
  width: number;
  whole: boolean;
  open: boolean;
}
const inOneWindow = (a: Seen, b: Seen) => a.shape === b.shape && a.width === b.width && a.whole === b.whole;
const isSame = (a: Seen, b: Seen) => inOneWindow(a, b) && a.open === b.open;

/** Where the list and the page stand in the window, on the UI thread, and who takes them where. */
export interface Stand {
  /** The divider's line. */
  edge: SharedValue<number>;
  /** Where the list ends, and where the page starts. */
  end: SharedValue<number>;
  at: SharedValue<number>;
  /**
   * Where the page is laid out from. One that gets narrower keeps its width until it is there, and one that gets wider
   * has it at once: what it holds is laid out again one time, and never on the way.
   */
  laid: number;
  /** The least the list is wide until it is there: what the system's bar holds has to fit in it all the way. */
  tight: number;
  /** The divider is under a finger: the list is a column, whatever it was. */
  dragged: boolean;
  takes: () => void;
  /** It was let go of: the list stands that wide from now on, or away (0), or the page goes (null). */
  lands: (to: number | null) => void;
  /** And they are there. */
  there: () => void;
  /** Gone with a finger on it. */
  drops: () => void;
}

export function useStand({
  shape,
  width,
  start,
  list,
  open,
  whole,
  taken,
  still,
}: {
  shape: ColumnsShape;
  width: number;
  /** Where the page starts at rest, and how wide the list is. */
  start: number;
  list: number;
  open: boolean;
  whole: boolean;
  /** The divider is taking the page away: it says itself where they go. */
  taken: boolean;
  /** What is open came in place, with no slide. */
  still: boolean;
}): Stand {
  const reduced = useReducedMotion();
  const edge = useSharedValue(start);
  const end = useSharedValue(list);
  const at = useSharedValue(start);
  // Where each is, or is on its way to, whoever sent it there; under a finger, nowhere yet.
  const goes = useRef<Partial<Record<"at" | "end", number>>>({ at: start, end: list });
  const now: Seen = { shape, width, whole, open };
  const was = useRef(now);
  const [dragged, setDragged] = useState(false);
  /**
   * How the two come from where they were. Another window, or one thing shown whole in it, is there at once, and so is a
   * page opened in place. The page is seen to move while it is open. The list goes with it, but under the page, out of
   * sight, where it has its new width before the page leaves it or once it is covered.
   */
  const way = (before: Seen, from: number | undefined): { page: boolean; list: "at once" | "covered" | "glides" } => {
    const inPlace = reduced || !inOneWindow(before, now) || (still && open && !before.open);
    if (inPlace) return { page: false, list: "at once" };
    return { page: open, list: start === 0 ? "covered" : from === 0 ? "at once" : "glides" };
  };

  // Where the two last came to rest, or the least they were sent to since (one sent back on its way was never there),
  // known as they are drawn: told after that, a page on its way was drawn for a moment as it would be there. From a
  // finger's first move until they are there again, `held`, it is as it was.
  const [rest, setRest] = useState({ ...now, at: start, end: list, held: false });
  if (!taken && !(rest.held && isSame(rest, now))) {
    const comes = way(rest, rest.at);
    const at = comes.page ? Math.min(rest.at, start) : start;
    const end = comes.list === "at once" ? list : Math.min(rest.end, list);
    if (at !== rest.at || end !== rest.end || !isSame(rest, now)) setRest({ ...now, at, end, held: false });
  }
  const there = useCallback(() => {
    const { at, end } = goes.current;
    if (at === undefined || end === undefined) return;
    setRest((r) => (r.at === at && r.end === end && !r.held ? r : { ...r, at, end, held: false }));
  }, []);

  useLayoutEffect(() => {
    const before = was.current;
    was.current = now;
    const from = goes.current;
    if (dragged || taken || (from.at === start && from.end === list)) return;
    goes.current = { at: start, end: list };
    const comes = way(before, from.at);
    // One sent elsewhere on its way never gets there: who sent it says where it ends.
    const arrives = (done: boolean | undefined) => {
      "worklet";
      if (done) scheduleOnRN(there);
    };
    if (from.at !== start) {
      edge.set(comes.page ? withTiming(start, MOVES) : start);
      at.set(comes.page ? withTiming(start, MOVES, arrives) : start);
    }
    if (from.end !== list) {
      if (comes.list === "covered") end.set(withDelay(MOVES.duration, withTiming(list, AT_ONCE, arrives)));
      else end.set(comes.list === "glides" ? withTiming(list, open ? MOVES : OPENS, arrives) : list);
    }
    if (!comes.page && comes.list === "at once") there();
  });

  const least = shape.kind === "one" ? list : shape.least;
  const takes = useCallback(() => {
    goes.current = {};
    setDragged(true);
    setRest((r) => ({ ...r, end: least, held: true }));
  }, [least]);
  const drops = useCallback(() => setDragged(false), []);
  const lands = useCallback(
    (to: number | null) => {
      setDragged(false);
      const back = shape.kind === "parts" ? width : Math.min(list, width);
      if (to === null) {
        goes.current = { at: width, end: back };
        columns.takesAway();
        return;
      }
      goes.current = { at: to, end: to === 0 ? back : to };
      // Back where it stood, the person made nothing of it.
      if (to !== start) columns.keep(to === 0 ? { away: true } : { size: to, away: false });
    },
    [shape, width, start, list],
  );
  return {
    edge,
    end,
    at,
    laid: Math.min(rest.at, start),
    tight: Math.min(rest.end, list),
    dragged,
    takes,
    lands,
    there,
    drops,
  };
}
