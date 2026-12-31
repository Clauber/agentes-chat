/**
 * The list holds its place where the browser doesn't.
 *
 * Rows off screen are drawn late (`content-visibility: auto`), so one above what the person reads can change height
 * after they scrolled past where it will be. Browsers with scroll anchoring move the list by as much, so nothing on
 * screen shifts. Safari has none: there the list is moved by hand, by what `anchorShift` says.
 */

/** Each list's jump under way: one of its own even to the same item, so an earlier jump's end is never a later one's. */
const centering = new WeakMap<HTMLElement, AbortController>();
/** Frames a jump is looked after for: the rows it brings on screen have their heights by then, on a slow computer too. */
const LOOKS = 12;

/**
 * Rows outside the viewport can still have estimated heights. Lay out the list before the jump so
 * Chromium can anchor it, then center again as the frames after it draw the surrounding rows.
 * A smooth scroll across skipped rows can stop at the old position, leaving the choices offscreen.
 * Only glide to a target already overlapping the viewport. A newer jump wins on the same list.
 */
export function centerChatItem(list: HTMLElement, item: HTMLElement, smooth = false) {
  void list.scrollHeight;
  centering.delete(list);
  if (smooth) {
    const view = list.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    if (box.bottom > view.top && box.top < view.bottom) {
      item.scrollIntoView?.({ block: "center", behavior: "smooth" });
      return;
    }
  }
  landChatItem(list, item, "center");
}

/** Takes the list to `item` at once, and keeps it there while the rows around it take their heights. */
export function landChatItem(list: HTMLElement, item: HTMLElement, block: "center" | "start") {
  item.scrollIntoView?.({ block });
  // Layout follows the frame callbacks. Wait for a task after the frame, as the card can grow then. The rows above can
  // take their heights frames later still, and the browser lets go of the place when the list itself is resized in that
  // frame (the bar that led here leaves): look a while longer, and go back only for a list that changed. A person who
  // moves it meanwhile keeps it where they take it.
  const over = new AbortController();
  centering.set(list, over);
  for (const gesture of ["wheel", "touchstart", "pointerdown", "keydown"])
    list.addEventListener(gesture, () => over.abort(), { passive: true, signal: over.signal });
  let size = "";
  const look = (left: number) =>
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (centering.get(list) !== over) return over.abort();
        if (!left || over.signal.aborted || !list.contains(item)) {
          over.abort();
          return void centering.delete(list);
        }
        const now = `${list.scrollHeight} ${list.clientHeight}`;
        if (now !== size) item.scrollIntoView?.({ block });
        size = now;
        look(left - 1);
      }, 0),
    );
  look(LOOKS);
}

/** A row whose height changed: its top now, in the list's content (0 = the content's top), and its height before and now. */
export interface RowResize {
  top: number;
  before: number;
  after: number;
}

/**
 * How far to scroll so what is on screen stays where it was: the growth of every row that ended above the list's
 * top edge before it changed. A row crossing that edge, or below it, is what the person looks at: it grows in place.
 * `rows` in any order, each `top` as laid out after all of them changed.
 */
export function anchorShift(rows: readonly RowResize[], scrollTop: number): number {
  let shift = 0;
  for (const row of [...rows].sort((a, b) => a.top - b.top)) {
    // Where it ended before any of this: its top now, less what the rows above it grew by.
    const endedAt = row.top - shift + row.before;
    if (endedAt <= scrollTop) shift += row.after - row.before;
  }
  return shift;
}

/** The browser keeps the list's place itself (scroll anchoring). */
export const anchorsScroll = () =>
  typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("overflow-anchor", "auto");

const newest = new WeakMap<HTMLElement, Element[]>();

/**
 * The newest three messages keep their real heights even before scrolling to them (layout.css).
 * Counting from the end in CSS made a single append invalidate every older row. Walk back only
 * to the third message, skipping dividers and other controls, and write only the changed edges.
 */
export function markNewest(list: HTMLElement) {
  const next: Element[] = [];
  for (let row = list.lastElementChild; row && next.length < 3; row = row.previousElementSibling) {
    if (row.classList.contains("ac-msg")) next.push(row);
  }
  const before = newest.get(list) ?? [];
  for (const row of before) if (!next.includes(row)) row.removeAttribute("data-newest");
  for (const row of next) if (!before.includes(row)) row.setAttribute("data-newest", "");
  newest.set(list, next);
}

/**
 * Scroll anchoring keeps the first row on screen where it is. A row the browser never drew stands at its placeholder's
 * height (layout.css) and, once drawn, grows down from its top: as the anchor, it pushes what the person reads down by
 * as much. A list moved by hand brings such rows on screen: an older page landing at its very top, where Chromium
 * doesn't anchor. Marks each row once drawn (`data-sized`), and the list (`data-anchor-drawn`) never anchors on a row
 * skipped and not drawn since; a browser that never says which rows it drew, on any row. Returns the cleanup.
 */
export function markDrawn(list: HTMLElement) {
  if (typeof ContentVisibilityAutoStateChangeEvent === "undefined") return undefined;
  const drawn = (e: Event) => {
    if ((e as ContentVisibilityAutoStateChangeEvent).skipped) return;
    const row = e.target as HTMLElement;
    // A row can cross the viewport many times. Rewriting the same attribute still invalidates styles in WebKit.
    if (row.dataset.sized === undefined) row.dataset.sized = "";
  };
  list.dataset.anchorDrawn = "";
  // Captured: the event doesn't bubble.
  list.addEventListener("contentvisibilityautostatechange", drawn, true);
  return () => list.removeEventListener("contentvisibilityautostatechange", drawn, true);
}

/**
 * Whether the browser has a row on screen to keep the list's place by: one it may anchor to (`overflow-anchor`,
 * layout.css). Rows that just came on screen aren't marked drawn yet (`markDrawn`): rows landing above them then push
 * what is read down, the browser holding nothing. Read after the landing's layout.
 */
export function anchorOnScreen(list: HTMLElement) {
  const box = list.getBoundingClientRect();
  for (const row of list.children) {
    const r = row.getBoundingClientRect();
    if (r.bottom <= box.top) continue;
    if (r.top >= box.bottom) break;
    if (getComputedStyle(row).overflowAnchor !== "none") return true;
  }
  return false;
}

/** Where `row` stands in `list`'s content (0 = its top): what scrolling never changes, nor a held shift. */
export const topInList = (list: HTMLElement, row: HTMLElement) =>
  row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop + (movers.get(list)?.held ?? 0);

/** How long after the last scroll event a touch scroll's momentum, or a bounce, is taken to be over. */
export const SCROLL_QUIET_MS = 100;

/** A page busy drawing rows can be this far behind the scroll the person sees: a trackpad's may still run. */
export const SCROLL_BEHIND_MS = 400;

/** So many frames in a row on time, and the page has heard of every scroll there was. */
export const FRAMES_CAUGHT_UP = 4;
const ON_TIME_MS = 34;

/** Going on as fast, the list is at its end so soon: what is held can't wait for the scroll to be over. */
const NEAR_END_MS = 300;

/** A move smaller than this isn't told from the person's own scroll. */
const TAKEN_BACK_MIN = 100;

export interface ListMover {
  /** Scrolls the list by `dy` (down when positive), now or once the scroll under way lets it. */
  by(dy: number): void;
  /**
   * Whether going elsewhere in the list has to wait for a bounce or a held shift: `go` then runs once that is over (the
   * last one asked for), else it is the caller's to go now.
   */
  waits(go: () => void): boolean;
  /** Hands over at once what is held, and goes nowhere after: the list leaves the screen, or goes to its end. */
  leave(): void;
  /** What `by` still holds back: the list reads as scrolled this much further than its `scrollTop`. */
  readonly held: number;
}

interface MoverEnv {
  now(): number;
  later(run: () => void, ms: number): unknown;
  frame(run: () => void): unknown;
  anchorsScroll(): boolean;
}

const browserEnv: MoverEnv = {
  now: () => performance.now(),
  later: (run, ms) => setTimeout(run, ms),
  frame: (run) => requestAnimationFrame(run),
  anchorsScroll,
};
const movers = new WeakMap<HTMLElement, ListMover>();

/**
 * Moves a list by hand without stopping the person's scroll, nor losing the move to it. Meanwhile the shift is held as
 * a `translate` on the list's rows (`--anchor-held` under `data-anchor-held`, layout.css), which moves what is on screen
 * just as far, and handed to `scrollTop` when it can be:
 *
 * - On iOS, writing `scrollTop` while a finger drags the list or its momentum runs stops it dead: the list stutters.
 *   Held until no finger is down and no scroll came for `SCROLL_QUIET_MS`.
 * - In Safari and the desktop app on macOS, a trackpad or a wheel scrolls the list outside the page, which hears of it
 *   a little later: a place it was at before, still on its way, takes back the `scrollTop` just written. For a frame or
 *   more, and the list goes blank: its rows are drawn for that other place. For good when it is the gesture's last, and
 *   what the person read is gone, the list at the top of what had just come above. Held until the scroll is quiet and
 *   the page keeps up (`FRAMES_CAUGHT_UP`), or only the latter near an end of the list, which would stop the scroll. A
 *   move taken back all the same is made again before the next frame is drawn.
 * - There too, a list bouncing at its top takes any `scrollTop` back, or stays blank, drawn at one place and standing at
 *   another. Held until the bounce is over.
 *
 * Moved at once with no such scroll, and always where the browser anchors scroll itself. One per list: its listeners go
 * on with the first call, so call it as the list mounts.
 */
export function listMover(list: HTMLElement, env: MoverEnv = browserEnv): ListMover {
  const known = movers.get(list);
  if (known) return known;
  // A finger is down, or the scroll it started still runs.
  let touchScroll = false;
  let fingers = false;
  let lastMove = Number.NEGATIVE_INFINITY;
  let lastTop = 0;
  let lastWheel = Number.NEGATIVE_INFINITY;
  // The first of the wheels that came one after another since the list last moved.
  let firstWheel = Number.NEGATIVE_INFINITY;
  // Pixels a millisecond at the last scroll event, down when positive.
  let speed = 0;
  // What the wheel sent since then.
  let wheeled = 0;
  // The last move made in `scrollTop`: a scroll event soon after can take it back.
  let moved: { by: number; until: number } | null = null;
  let waiting = false;
  let watching = false;
  let lastFrame = 0;
  let onTime = 0;
  // Frames since the last scroll the page heard of.
  let framesStill = 0;
  let held = 0;
  // Where the person asked to go meanwhile (`waits`).
  let next: (() => void) | null = null;
  const paint = () => {
    if (held === 0) {
      delete list.dataset.anchorHeld;
      list.style.removeProperty("--anchor-held");
    } else {
      list.dataset.anchorHeld = "";
      list.style.setProperty("--anchor-held", `${-held}px`);
    }
  };
  const write = (dy: number) => {
    list.scrollTop += dy;
    lastTop = list.scrollTop;
    moved = Math.abs(dy) < TAKEN_BACK_MIN ? null : { by: dy, until: env.now() + SCROLL_BEHIND_MS };
  };
  // Whether the list is where it would be without that move, and not where the wheel has taken it since. Only a wheel's
  // scroll does it, not a scroll bar's or a key's.
  const takenBack = (by: number) => {
    if (env.now() - lastWheel >= SCROLL_BEHIND_MS) return false;
    const here = Math.max(0, lastTop + wheeled);
    const there = Math.max(0, lastTop + wheeled - by);
    const off = Math.abs(list.scrollTop - there);
    return off < Math.abs(by) / 2 && off < Math.abs(list.scrollTop - here);
  };
  const handOver = () => {
    if (held === 0) return;
    // In one go with the translate, which goes first: scrollTop is clamped to the extent the rows span untranslated.
    const dy = held;
    held = 0;
    paint();
    write(dy);
  };
  const finish = () => {
    handOver();
    const go = next;
    next = null;
    go?.();
  };
  // A wheel comes before the scroll it starts. The ones the list still hasn't moved for go elsewhere: to a box of their
  // own in a row, or sideways.
  const wheels = () => env.now() - lastWheel < SCROLL_QUIET_MS && env.now() - firstWheel < SCROLL_BEHIND_MS;
  // Stopped at the top, what a fling still sends moves nothing.
  const quiet = () => env.now() - lastMove >= SCROLL_QUIET_MS && (list.scrollTop === 0 || !wheels());
  // A page that never draws on time (a slow computer) has caught up when a while and as many frames brought no scroll.
  const caughtUp = () =>
    onTime >= FRAMES_CAUGHT_UP ||
    (framesStill >= FRAMES_CAUGHT_UP && env.now() - lastMove >= SCROLL_BEHIND_MS && quiet());
  // At its top or past it, or there before a scroll this fast could stop. Past it with nothing moving: two fingers
  // resting on the trackpad hold the bounce there.
  const bounces = () =>
    list.scrollTop < 0 ||
    (!quiet() && list.scrollTop <= Math.max(0, -speed) * (env.now() - lastMove + SCROLL_QUIET_MS));
  // Down, the end is where the rows shown end: past it there is nothing.
  const nearAnEnd = () =>
    speed < 0
      ? list.scrollTop < -speed * NEAR_END_MS
      : list.scrollHeight - list.clientHeight - list.scrollTop - held < speed * NEAR_END_MS;
  const settle = () => {
    waiting = false;
    if (fingers) return;
    const wait = lastMove + SCROLL_QUIET_MS - env.now();
    if (wait > 0) {
      waiting = true;
      env.later(settle, wait);
      return;
    }
    touchScroll = false;
    finish();
    moved = null;
  };
  const watch = () => {
    // A touch took over: `settle` ends it.
    if (touchScroll || (held === 0 && !next)) {
      watching = false;
      return;
    }
    const now = env.now();
    onTime = now - lastFrame <= ON_TIME_MS ? onTime + 1 : 0;
    lastFrame = now;
    framesStill++;
    if (!caughtUp() || bounces() || !(next || quiet() || nearAnEnd())) {
      env.frame(watch);
      return;
    }
    watching = false;
    finish();
  };
  const finishSoon = () => {
    if (touchScroll) {
      if (waiting) return;
      waiting = true;
      env.later(settle, SCROLL_QUIET_MS);
      return;
    }
    onTime = 0;
    framesStill = 0;
    lastFrame = env.now();
    if (watching) return;
    watching = true;
    env.frame(watch);
  };
  const lift = (e: Event) => {
    fingers = ((e as TouchEvent).touches?.length ?? 0) > 0;
    lastMove = env.now();
    if (!fingers) finishSoon();
  };
  // With scroll anchoring (Chromium, Firefox) a write doesn't stop a fling, and a translate changing on the rows would
  // suppress the browser's own adjustment in that frame: moved at once there, as ever.
  const byHand = !env.anchorsScroll();
  if (byHand) {
    list.addEventListener(
      "touchstart",
      () => {
        fingers = true;
        touchScroll = true;
      },
      { passive: true },
    );
    list.addEventListener("touchend", lift, { passive: true });
    list.addEventListener("touchcancel", lift, { passive: true });
    list.addEventListener(
      "scroll",
      () => {
        const now = env.now();
        if (moved && now < moved.until && takenBack(moved.by)) list.scrollTop += moved.by;
        else speed = (list.scrollTop - lastTop) / Math.max(1, now - lastMove);
        wheeled = 0;
        framesStill = 0;
        lastTop = list.scrollTop;
        lastMove = now;
      },
      // Before the page's own listener reads where the list is.
      { passive: true, capture: true },
    );
    list.addEventListener(
      "wheel",
      (e) => {
        const now = env.now();
        if (lastWheel <= lastMove || now - lastWheel >= SCROLL_QUIET_MS) firstWheel = now;
        lastWheel = now;
        wheeled += e.deltaY;
      },
      { passive: true },
    );
  }
  const mover: ListMover = {
    by(dy) {
      if (dy === 0) return;
      const scrolls = touchScroll || list.scrollTop < 0 || env.now() - Math.max(lastMove, lastWheel) < SCROLL_BEHIND_MS;
      if (!byHand) {
        list.scrollTop += dy;
        return;
      }
      if (held === 0 && !scrolls) {
        write(dy);
        return;
      }
      held += dy;
      paint();
      // A finger down: `lift` ends it.
      if (!touchScroll) finishSoon();
    },
    waits(go) {
      moved = null;
      if (held === 0 && (!byHand || touchScroll || !bounces())) return false;
      next = go;
      finishSoon();
      return true;
    },
    leave() {
      next = null;
      handOver();
      moved = null;
    },
    get held() {
      return held;
    },
  };
  movers.set(list, mover);
  return mover;
}
