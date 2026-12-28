import type { DocBlock } from "@agenteschat/live/document";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import type { HostInstance } from "react-native";
import { GestureStateManager, type PanGestureConfig, usePanGesture } from "react-native-gesture-handler";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import type Animated from "react-native-reanimated";
import {
  type AnimatedRef,
  type FrameInfo,
  type SharedValue,
  scrollTo,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptics } from "@/ui";
import { isGliding, useListGlide } from "@/ui/list-glide";
import { useLatest } from "../../shared/parts";
import { type Choice, choosable, type Side, wholeOf } from "./choice";
import type { Choosing } from "./choosing";
import { blockUnder, goesBy, intoSight, LEAVES, wordAt } from "./page";
import { boxIn, type Places } from "./places";

/**
 * The fingers that choose in a document (ADR 0339). One that rests on a block chooses it and, kept down, every block it
 * goes over; one that has a round handle takes that end of the choice along, word by word. Near an end of what is in
 * sight either takes the page with it. The UI thread follows the finger and moves the page; what it is on is found here,
 * once a frame, by where the blocks were drawn (`Places`).
 */

type By = "hold" | Side;

/** How long a finger rests to choose. */
const HOLD_MS = 400;
/** A frame that came late doesn't throw the page. */
const LATE_MS = 64;
/** Past any line's end. */
const FAR = 1e6;

/** A finger as the UI thread has it, and how far the page is scrolled, which it says ahead of the system. */
interface Finger {
  /** Whose gesture has it, where it landed in the window, and how far the page was scrolled then. */
  landed: SharedValue<{ by: By; x: number; y: number; page: number } | null>;
  at: SharedValue<{ x: number; y: number }>;
  page: SharedValue<number>;
}

function lands({ landed, at, page }: Finger, by: By, x: number, y: number, scrolled: number) {
  "worklet";
  landed.set({ by, x, y, page: scrolled });
  at.set({ x, y });
  page.set(scrolled);
}

/** How far it went over the page since it landed, which went under it too. */
function wentOver({ landed, at, page }: Finger) {
  "worklet";
  const from = landed.get();
  const { x, y } = at.get();
  return from ? { x: x - from.x, y: y - from.y + page.get() - from.page } : { x: 0, y: 0 };
}

/** What the page says of itself, each as the UI thread has it. */
export interface Sight {
  list: AnimatedRef<Animated.ScrollView>;
  /** How far it is scrolled, and how tall it is: what it shows, and all it holds. */
  y: SharedValue<number>;
  screen: SharedValue<number>;
  tall: SharedValue<number>;
  /** Where it starts in the window, how much of its top the bar takes, and of its foot the glass. */
  top: SharedValue<number>;
  bar: number;
  foot: SharedValue<number>;
  /** How far down it the blocks start. */
  head: RefObject<number>;
}

/** A block a finger can be on: one that was drawn, with the room over it. */
export interface Reached {
  id: string;
  block: DocBlock;
  room: number;
}

export function useChoosing({
  choosing,
  sight: { list, y, screen, tall, top, bar, foot, head },
  area,
  places,
  blocks,
  ended,
  taken,
  on,
  onLifts,
}: {
  choosing: Choosing;
  sight: Sight;
  /** What the blocks stand in: every place here is in its points. */
  area: RefObject<HostInstance | null>;
  places: Places;
  blocks: readonly Reached[];
  /** The last of them is the document's. */
  ended: boolean;
  /** The block written in. */
  taken: string | null;
  /** Off, no finger chooses: with a screen reader each block has it among its own actions. */
  on: boolean;
  /** The finger that held a block lifted. */
  onLifts: () => void;
}) {
  // ── What a finger is on ────────────────────────────────────────────────────────────────────────────────────────
  const blockAt = (at: number): Reached | undefined =>
    blocks[
      blockUnder(at, blocks.length, (i) => {
        const block = blocks[i];
        const box = block && boxIn(places.get(block.id)?.row.current, area.current);
        return box ? box.y + block.room / 2 : 0;
      })
    ];
  const wordUnder = (x: number, at: number): Choice | null => {
    const over = blockAt(at);
    const place = over && places.get(over.id);
    const box = boxIn(place?.spot.current, area.current);
    const words = over ? choosable(over.block) : null;
    if (!over || !place || !box || words === null) return wholeOf(over?.block);
    // Over the first line of all it is at the very start, under the last at the very end.
    const before = at < box.y && over === blocks[0];
    const after = at > box.y + box.height && ended && over === blocks.at(-1);
    const { start, end } = wordAt(words, place.lines.current, before ? -FAR : after ? FAR : x - box.x, at - box.y);
    return { from: { block: over.id, at: start }, to: { block: over.id, at: end } };
  };

  // ── Following it ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Where the finger on each handle is as it takes it: on the end it has, wherever it touched the handle. */
  const grips = useRef<Record<Side, { x: number; y: number } | null>>({ from: null, to: null });
  const going = useRef<{ by: By; x: number; y: number } | null>(null);
  const went = useRef({ x: 0, y: 0 });
  const later = useRef<number | null>(null);
  const forget = () => {
    if (later.current !== null) cancelAnimationFrame(later.current);
    later.current = null;
  };
  const catchUp = () => {
    forget();
    const from = going.current;
    if (!from) return;
    const at = { x: from.x + went.current.x, y: from.y + went.current.y };
    const over = from.by === "hold" ? blockAt(at.y) : null;
    if (from.by === "hold" ? over && choosing.over(over.id) : choosing.stretch(wordUnder(at.x, at.y)))
      haptics.selection();
  };
  const follow = useLatest(catchUp);
  // Several places may come between two frames, and only the last is worth finding.
  const moves = useLatest((x: number, at: number) => {
    went.current = { x, y: at };
    later.current ??= requestAnimationFrame(follow);
  });
  const starts = useLatest((by: By, x: number, at: number) => {
    went.current = { x: 0, y: 0 };
    if (by === "hold") {
      const over = blockAt(at);
      const box = boxIn(places.get(over?.id ?? "")?.row.current, area.current);
      // Under everything there is nothing to choose, and what is being written in is its field's.
      if (!over || !box || over.id === taken || (over === blocks.at(-1) && at > box.y + box.height)) return;
      haptics.medium();
      choosing.hold(over.id);
      going.current = { by, x, y: at };
    } else {
      const grip = grips.current[by];
      if (!grip) return;
      choosing.grab(by);
      going.current = { by, ...grip };
    }
    frames.setActive(true);
  });
  /** The end the finger that lifted had, until the page has it in sight. */
  const left = useRef<{ side: Side; went: boolean } | null>(null);
  const shows = useLatest(() => {
    const end = left.current;
    const grip = end && grips.current[end.side];
    if (!grip) return;
    left.current = null;
    const from = y.get();
    const by = intoSight(head.current + grip.y - from, end.side, end.went, bar, screen.get() - foot.get());
    const most = Math.max(from, tall.get() - screen.get());
    if (by) list.current?.scrollTo({ y: Math.max(0, Math.min(most, from + by)), animated: true });
  });
  const leaves = useLatest(() => {
    catchUp();
    const from = going.current;
    going.current = null;
    frames.setActive(false);
    if (!from) return;
    const { y: down } = went.current;
    left.current = { side: from.by === "hold" ? (down < 0 ? "from" : "to") : from.by, went: Math.abs(down) > LEAVES };
    // The handles come once it lifted, and say so (`shows`). One of them that it had is there already.
    if (from.by === "hold") onLifts();
    else requestAnimationFrame(shows);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the page goes, whichever frame it waits for.
  useEffect(() => forget, []);

  // ── The page, along with it ────────────────────────────────────────────────────────────────────────────────────
  const landed = useSharedValue<{ by: By; x: number; y: number; page: number } | null>(null);
  const at = useSharedValue({ x: 0, y: 0 });
  const page = useSharedValue(0);
  const finger = useMemo<Finger>(() => ({ landed, at, page }), [landed, at, page]);
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  const tick = useCallback(
    ({ timeSincePreviousFrame }: FrameInfo) => {
      "worklet";
      const from = finger.landed.get();
      if (!from) return;
      const start = top.get();
      const speed = goesBy(finger.at.get().y - start, from.y - start, bar, screen.get() - foot.get());
      if (speed === 0) return;
      const was = finger.page.get();
      const most = Math.max(0, tall.get() - keyboard.get() - screen.get());
      const next = was + (speed * Math.min(timeSincePreviousFrame ?? 0, LATE_MS)) / 1000;
      const to = Math.max(0, Math.min(most, next));
      if (to === was) return;
      finger.page.set(to);
      scrollTo(list, 0, to, false);
      const over = wentOver(finger);
      scheduleOnRN(moves, over.x, over.y);
    },
    [finger, list, screen, tall, top, bar, foot, keyboard, moves],
  );
  const frames = useFrameCallback(tick, false);

  // ── The gestures ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Where the block written in stands: a finger that rests there is its field's. */
  const own = useSharedValue<{ top: number; bottom: number } | null>(null);
  const writesAt = useCallback(
    (row: HostInstance | null) => {
      const box = boxIn(row, area.current);
      own.set(box && { top: box.y, bottom: box.y + box.height });
    },
    [own, area],
  );
  const writes = taken !== null;
  useEffect(() => {
    if (!writes) own.set(null);
  }, [writes, own]);
  const glide = useListGlide(list);
  const takes = useCallback(
    (by: By): PanGestureConfig => ({
      enabled: on,
      maxPointers: 1,
      ...(by === "hold" ? { activateAfterLongPress: HOLD_MS } : { minDistance: 0 }),
      onBegin: (e) => {
        "worklet";
        const field = own.get();
        // One finger at a time chooses, and one that lands on a page going by only stops it.
        const others = by === "hold" && (isGliding(glide) || (field && e.y >= field.top && e.y < field.bottom));
        if (finger.landed.get() || others) return GestureStateManager.fail(e.handlerTag);
        if (by !== "hold") lands(finger, by, e.absoluteX, e.absoluteY, y.get());
      },
      onActivate: (e) => {
        "worklet";
        if (by === "hold" && !finger.landed.get()) lands(finger, by, e.absoluteX, e.absoluteY, y.get());
        if (finger.landed.get()?.by === by) scheduleOnRN(starts, by, e.x, e.y);
      },
      onUpdate: (e) => {
        "worklet";
        if (finger.landed.get()?.by !== by) return;
        finger.at.set({ x: e.absoluteX, y: e.absoluteY });
        const over = wentOver(finger);
        scheduleOnRN(moves, over.x, over.y);
      },
      onFinalize: () => {
        "worklet";
        if (finger.landed.get()?.by !== by) return;
        finger.landed.set(null);
        scheduleOnRN(leaves);
      },
    }),
    [on, finger, own, glide, y, starts, moves, leaves],
  );
  // One config each for as long as nothing of it changes: a new one is sent to the system's side again.
  const hold = usePanGesture(useMemo(() => takes("hold"), [takes]));
  const first = usePanGesture(useMemo(() => takes("from"), [takes]));
  const last = usePanGesture(useMemo(() => takes("to"), [takes]));
  return { hold, handles: { from: first, to: last }, grips, shows, writesAt };
}
