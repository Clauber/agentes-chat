import { describe, expect, test } from "bun:test";
import {
  anchorShift,
  FRAMES_CAUGHT_UP,
  listMover,
  markDrawn,
  SCROLL_BEHIND_MS,
  SCROLL_QUIET_MS,
  topInList,
} from "@/chat/anchor";

describe("the list holds its place without scroll anchoring", () => {
  test("a row above the top edge that grows from its placeholder moves the list by as much", () => {
    // Ended at 400 + 56 = 456, above scrollTop 1000: drawn at 320, everything under it went down 264.
    expect(anchorShift([{ top: 400, before: 56, after: 320 }], 1000)).toBe(264);
  });

  test("a row that shrinks above the edge pulls the list back", () => {
    expect(anchorShift([{ top: 400, before: 320, after: 56 }], 1000)).toBe(-264);
  });

  test("a row crossing the top edge, or under it, grows in place", () => {
    expect(anchorShift([{ top: 980, before: 56, after: 320 }], 1000)).toBe(0);
    expect(anchorShift([{ top: 1200, before: 56, after: 320 }], 1000)).toBe(0);
  });

  test("a row ending exactly at the edge counts as above it", () => {
    expect(anchorShift([{ top: 944, before: 56, after: 100 }], 1000)).toBe(44);
  });

  test("several at once, in any order: each is placed where it was before the rows above it grew", () => {
    // Before: A at 100 (56 tall), B at 900 (56 tall, ending at 956). A grew by 200, so B now sits at 1100.
    const rows = [
      { top: 1100, before: 56, after: 156 },
      { top: 100, before: 56, after: 256 },
    ];
    expect(anchorShift(rows, 1000)).toBe(300);
    // A third one that was under the edge stays out of it, even though it now reads as further down.
    expect(anchorShift([...rows, { top: 1400, before: 56, after: 500 }], 1000)).toBe(300);
  });
});

describe("where a row stands in its list", () => {
  test("its place in the content, whatever the list is scrolled to", () => {
    const box = (top: number) => ({ getBoundingClientRect: () => ({ top }) }) as unknown as HTMLElement;
    const list = Object.assign(box(100), { scrollTop: 900 });
    // On screen 40 px under the list's top edge, scrolled 900 down: 940 into its content.
    expect(topInList(list, box(140))).toBe(940);
  });
});

describe("a shift waits for the scroll under way (WebKit fights a scrollTop write, or takes it back)", () => {
  const FRAME = 16;
  // Safari unless told otherwise: the test DOM's `CSS.supports` says yes to everything.
  const setup = (anchors = false) => {
    // Open for a while.
    let now = 10_000;
    const timers: { at: number; run: () => void }[] = [];
    const on = new Map<string, (e: Event) => void>();
    const vars = new Map<string, string>();
    const list = {
      scrollTop: 1000,
      clientHeight: 500,
      scrollHeight: 20_000,
      dataset: {} as DOMStringMap,
      style: { setProperty: (k: string, v: string) => vars.set(k, v), removeProperty: (k: string) => vars.delete(k) },
      addEventListener: (type: string, run: (e: Event) => void) => on.set(type, run),
      getBoundingClientRect: () => ({ top: 100 }),
    };
    const el = list as unknown as HTMLElement;
    const move = listMover(el, {
      now: () => now,
      later: (run, ms) => timers.push({ at: now + ms, run }),
      frame: (run) => timers.push({ at: now + FRAME, run }),
      anchorsScroll: () => anchors,
    });
    const fire = (type: string, touches = 0, deltaY = 0) =>
      on.get(type)?.({ touches: { length: touches }, deltaY } as unknown as Event);
    const wait = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        now = Math.max(now, next.at);
        next.run();
      }
      now = end;
    };
    // The page draws for so long: what was due meanwhile comes late.
    const busy = (ms: number) => {
      now += ms;
    };
    // What the person's scroll does to the list, a frame later.
    const scroll = (dy: number, late = 0) => {
      wait(FRAME);
      busy(late);
      fire("wheel", 0, dy);
      list.scrollTop += dy;
      fire("scroll");
    };
    return { list, el, move, fire, wait, busy, scroll, vars };
  };

  test("with the list still it scrolls at once", () => {
    const { list, move, wait } = setup();
    move.by(264);
    expect(list.scrollTop).toBe(1264);
    move.by(-64);
    expect(list.scrollTop).toBe(1200);
    wait(500);
    expect(list.scrollTop).toBe(1200);
  });

  test("during a drag and its momentum it is held on the rows, then handed to scrollTop once quiet", () => {
    const { list, el, move, fire, wait, vars } = setup();
    fire("touchstart", 1);
    move.by(200);
    move.by(64);
    expect(list.scrollTop).toBe(1000);
    expect(move.held).toBe(264);
    expect(list.dataset.anchorHeld).toBe("");
    expect(vars.get("--anchor-held")).toBe("-264px");
    // A held shift counts where rows stand: a row 40px under the list's top edge.
    const row = { getBoundingClientRect: () => ({ top: 140 }) } as unknown as HTMLElement;
    expect(topInList(el, row)).toBe(1000 + 40 + 264);

    fire("scroll");
    fire("touchend");
    // Momentum: scroll events keep coming after the finger lifts.
    for (let i = 0; i < 10; i++) {
      wait(16);
      fire("scroll");
    }
    wait(SCROLL_QUIET_MS - 1);
    expect(list.scrollTop).toBe(1000);
    wait(1);
    expect(list.scrollTop).toBe(1264);
    expect(move.held).toBe(0);
    expect(list.dataset.anchorHeld).toBeUndefined();
    expect(vars.has("--anchor-held")).toBe(false);
    // Still for a while: back to moving at once.
    wait(SCROLL_BEHIND_MS);
    move.by(10);
    expect(list.scrollTop).toBe(1274);
  });

  test("a finger held still keeps holding, however long", () => {
    const { list, move, fire, wait } = setup();
    fire("touchstart", 1);
    move.by(50);
    wait(2000);
    expect(list.scrollTop).toBe(1000);
    // Two fingers, one lifted: still a finger down.
    fire("touchend", 1);
    wait(2000);
    expect(list.scrollTop).toBe(1000);
    fire("touchend");
    wait(SCROLL_QUIET_MS);
    expect(list.scrollTop).toBe(1050);
  });

  test("a new touch during the wait holds on until it too goes quiet", () => {
    const { list, move, fire, wait } = setup();
    fire("touchstart", 1);
    move.by(30);
    fire("touchend");
    wait(50);
    fire("touchstart", 1);
    move.by(20);
    wait(SCROLL_QUIET_MS);
    expect(list.scrollTop).toBe(1000);
    fire("touchcancel");
    wait(SCROLL_QUIET_MS);
    expect(list.scrollTop).toBe(1050);
  });

  test("the translate comes off before scrollTop takes the shift: scrollTop is clamped to the untranslated rows", () => {
    const { list, move, fire, wait } = setup();
    let top = list.scrollTop;
    const heldAtWrite: (string | undefined)[] = [];
    Object.defineProperty(list, "scrollTop", {
      get: () => top,
      set: (v: number) => {
        heldAtWrite.push(list.dataset.anchorHeld);
        top = v;
      },
    });
    fire("touchstart", 1);
    move.by(300);
    fire("touchend");
    wait(SCROLL_QUIET_MS);
    expect(top).toBe(1300);
    expect(heldAtWrite).toEqual([undefined]);
  });

  test("a trackpad fling bouncing at the top: the page that lands is held, and handed over once the bounce is done", () => {
    const { list, move, fire, wait, vars } = setup();
    const at = (top: number) => {
      wait(16);
      list.scrollTop = top;
      fire("scroll");
    };
    for (const top of [-20, -37, -31]) at(top);
    move.by(6332);
    expect(list.scrollTop).toBe(-31);
    expect(vars.get("--anchor-held")).toBe("-6332px");
    // Another page while the first still waits goes with it, wherever the list stands.
    for (const top of [-12, 0]) at(top);
    move.by(100);
    expect(list.scrollTop).toBe(0);
    wait(SCROLL_QUIET_MS - 1);
    expect(move.held).toBe(6432);
    wait(FRAME);
    expect(list.scrollTop).toBe(6432);
    expect(move.held).toBe(0);
    // Still for a while, away from the top: back to moving at once.
    wait(SCROLL_BEHIND_MS);
    move.by(10);
    expect(list.scrollTop).toBe(6442);
  });

  test("a page busy drawing hears of the bounce late: past the top, or about to reach it, is one already", () => {
    const { list, move, fire, wait } = setup();
    list.scrollTop = -60;
    fire("scroll");
    wait(300);
    move.by(500);
    expect(list.scrollTop).toBe(-60);
    // Two fingers resting on the trackpad keep it stretched, with no scroll to tell: held for as long.
    wait(2000);
    expect(list.scrollTop).toBe(-60);
    list.scrollTop = 0;
    wait(SCROLL_QUIET_MS);
    expect(list.scrollTop).toBe(500);

    // 300px in 16ms, 400px from the top: what the person sees is there before this page's rows are.
    const fast = setup();
    for (const top of [1000, 700, 400]) {
      fast.wait(16);
      fast.list.scrollTop = top;
      fast.fire("scroll");
    }
    fast.move.by(6332);
    expect(fast.list.scrollTop).toBe(400);
    expect(fast.move.held).toBe(6332);
  });

  test("back from the bounce, what the fling still sends moves nothing: handed over without waiting for its end", () => {
    const { list, move, fire, wait } = setup();
    for (const top of [-20, -9, 0]) {
      wait(16);
      fire("wheel", 0, -300);
      list.scrollTop = top;
      fire("scroll");
    }
    move.by(6332);
    for (let i = 0; i < 5; i++) {
      wait(16);
      fire("wheel", 0, -200);
    }
    expect(move.held).toBe(6332);
    for (let i = 0; i < 3; i++) {
      wait(16);
      fire("wheel", 0, -150);
    }
    expect(move.held).toBe(0);
    expect(list.scrollTop).toBe(6332);
  });

  test("going elsewhere mid bounce waits for its end, after what is held is handed over", () => {
    const { list, move, fire, wait } = setup();
    const went: [string, number][] = [];
    const go = (name: string) => () => went.push([name, list.scrollTop]);
    expect(move.waits(go("still"))).toBe(false);
    list.scrollTop = -20;
    fire("scroll");
    // Nothing held yet: a place written now is lost all the same.
    expect(move.waits(go("first"))).toBe(true);
    move.by(500);
    expect(move.waits(go("last"))).toBe(true);
    list.scrollTop = 0;
    fire("scroll");
    wait(SCROLL_QUIET_MS - 1);
    expect(went).toEqual([]);
    wait(SCROLL_QUIET_MS);
    expect(went).toEqual([["last", 500]]);
    // At the top with the bounce over: at once.
    list.scrollTop = 0;
    expect(move.waits(go("still"))).toBe(false);
  });

  test("leaving the screen mid bounce hands over what is held at once, and goes nowhere after", () => {
    const { list, move, fire, wait } = setup();
    let went = 0;
    list.scrollTop = 0;
    fire("scroll");
    move.by(500);
    move.waits(() => went++);
    move.leave();
    expect(list.scrollTop).toBe(500);
    expect(list.dataset.anchorHeld).toBeUndefined();
    wait(SCROLL_QUIET_MS);
    expect(list.scrollTop).toBe(500);
    expect(went).toBe(0);
  });

  test("a trackpad scroll under way: held on the rows for as long as it runs, then handed over", () => {
    const { list, move, wait, scroll, vars } = setup();
    list.scrollTop = 3000;
    scroll(-25);
    move.by(264);
    for (let i = 0; i < 60; i++) scroll(-25);
    expect(list.scrollTop).toBe(3000 - 61 * 25);
    expect(vars.get("--anchor-held")).toBe("-264px");
    wait(SCROLL_QUIET_MS - 1);
    expect(move.held).toBe(264);
    wait(FRAME);
    expect(move.held).toBe(0);
    expect(list.dataset.anchorHeld).toBeUndefined();
    expect(list.scrollTop).toBe(3000 - 61 * 25 + 264);
  });

  test("less than a screen from an end of what it can scroll: handed over in a few frames, the scroll running on", () => {
    for (const [top, dy, held] of [
      [600, -25, 6000],
      // Down to the last row, drawn 6000px above where the list ends.
      [13_100, 25, 6000],
    ] as const) {
      const { list, move, scroll } = setup();
      list.scrollTop = top;
      for (let i = 0; i < 6; i++) scroll(dy);
      move.by(held);
      for (let i = 1; i < FRAMES_CAUGHT_UP; i++) scroll(dy);
      expect(move.held).toBe(held);
      scroll(dy);
      expect(move.held).toBe(0);
      expect(list.scrollTop).toBe(top + (6 + FRAMES_CAUGHT_UP) * dy + held);
    }
  });

  test("a wheel is a scroll about to start", () => {
    const { list, move, fire, wait } = setup();
    fire("wheel");
    move.by(264);
    expect(list.scrollTop).toBe(1000);
    expect(move.held).toBe(264);
    wait(SCROLL_QUIET_MS + FRAME);
    expect(list.scrollTop).toBe(1264);
  });

  test("going elsewhere with a shift held waits for the page to keep up, not for the scroll to end", () => {
    const { list, move, scroll } = setup();
    list.scrollTop = 3000;
    scroll(-25);
    move.by(264);
    const went: number[] = [];
    expect(move.waits(() => went.push(list.scrollTop))).toBe(true);
    for (let i = 1; i < FRAMES_CAUGHT_UP; i++) scroll(-25);
    expect(went).toEqual([]);
    scroll(-25);
    expect(went).toHaveLength(1);
    expect(move.held).toBe(0);
  });

  test("a page still busy drawing hears of a scroll late: a frame that comes late counts the frames again", () => {
    const { list, move, wait, busy, scroll } = setup();
    scroll(-25);
    move.by(264);
    wait((FRAMES_CAUGHT_UP - 1) * FRAME);
    busy(80);
    wait(0);
    // More rows in the meantime do as well.
    wait((FRAMES_CAUGHT_UP - 1) * FRAME);
    move.by(36);
    wait((FRAMES_CAUGHT_UP - 1) * FRAME);
    expect(list.scrollTop).toBe(975);
    expect(move.held).toBe(300);
    wait(FRAME);
    expect(list.scrollTop).toBe(1275);
    expect(move.held).toBe(0);
  });

  test("a page that never draws on time hands over too, once a while and a few frames brought no scroll", () => {
    const { list, move, wait, busy, scroll } = setup();
    const LATE = 60;
    const slowFrame = () => {
      busy(LATE);
      wait(0);
    };
    for (let i = 0; i < 10; i++) scroll(-20, LATE);
    move.by(264);
    // The scroll runs on: nothing is handed over, however long.
    for (let i = 0; i < 10; i++) scroll(-20, LATE);
    expect(move.held).toBe(264);
    for (let ms = LATE; ms < SCROLL_BEHIND_MS; ms += LATE) slowFrame();
    expect(move.held).toBe(264);
    slowFrame();
    expect(move.held).toBe(0);
    expect(list.scrollTop).toBe(1000 - 20 * 20 + 264);
  });

  test("wheels the list doesn't move for, over a box of their own: handed over while they go on", () => {
    const { list, move, fire, wait, scroll } = setup();
    scroll(-25);
    const wheel = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        wait(FRAME);
        fire("wheel", 0, -60);
      }
    };
    wheel(1);
    move.by(264);
    // They may still be on their way to the list.
    wheel(Math.floor(SCROLL_BEHIND_MS / FRAME) - 1);
    expect(move.held).toBe(264);
    wheel(2);
    expect(move.held).toBe(0);
    expect(list.scrollTop).toBe(1239);
    // A while later they are new ones, which can start a scroll.
    wait(1000);
    wheel(1);
    move.by(10);
    wheel(FRAMES_CAUGHT_UP + 1);
    expect(move.held).toBe(10);
  });

  test("the last scroll a while ago: the page has heard of it all, and moves at once", () => {
    const { list, move, wait, scroll } = setup();
    scroll(-25);
    wait(SCROLL_BEHIND_MS - 1);
    move.by(100);
    expect(list.scrollTop).toBe(975);
    wait(FRAMES_CAUGHT_UP * FRAME);
    expect(list.scrollTop).toBe(1075);
    move.by(100);
    expect(list.scrollTop).toBe(1175);
  });

  test("a move the scroll takes back is made again, before the page reads where the list is", () => {
    const { list, move, fire, wait, scroll } = setup();
    list.scrollTop = 3000;
    for (let i = 0; i < 4; i++) scroll(-25);
    move.by(6000);
    wait(SCROLL_QUIET_MS + FRAME);
    expect(list.scrollTop).toBe(8900);
    // The next swipe began as it was made: told where the list was, then where it is.
    for (const top of [2880, 2860]) {
      wait(FRAME);
      fire("wheel", 0, -20);
      list.scrollTop = top;
      fire("scroll");
      expect(list.scrollTop).toBe(top + 6000);
    }
    // Rows gone above, the same the other way.
    wait(SCROLL_BEHIND_MS);
    move.by(-2000);
    expect(list.scrollTop).toBe(6860);
    fire("wheel", 0, -10);
    list.scrollTop = 8850;
    fire("scroll");
    expect(list.scrollTop).toBe(6850);
  });

  test("a page far behind tells a move taken back from a fast scroll by what the wheel sent", () => {
    const { list, move, busy, fire, scroll } = setup();
    list.scrollTop = 3000;
    move.by(2400);
    // Taken back once, 230px into the swipe.
    fire("wheel", 0, -230);
    list.scrollTop = 2770;
    fire("scroll");
    expect(list.scrollTop).toBe(5170);
    // Then the real place, a little further down than the page thought, and nothing for 100ms: 1500px at once.
    list.scrollTop = 5310;
    fire("scroll");
    scroll(-1500, 100);
    expect(list.scrollTop).toBe(3810);
    // As far as that and taken back too: it was at the top without the move.
    busy(100);
    fire("wheel", 0, -1700);
    list.scrollTop = 0;
    fire("scroll");
    expect(list.scrollTop).toBe(2400);
  });

  test("a scroll bar dragged as far as the last move goes where it is taken", () => {
    const { list, move, fire } = setup();
    move.by(2400);
    list.scrollTop = 1000;
    fire("scroll");
    expect(list.scrollTop).toBe(1000);
  });

  test("what the person scrolls after a move is theirs, and so is going elsewhere", () => {
    const { list, move, scroll, wait } = setup();
    list.scrollTop = 3000;
    move.by(700);
    // Fast, and faster: 1050px in three frames.
    for (const dy of [-250, -350, -450]) scroll(dy);
    expect(list.scrollTop).toBe(2650);
    wait(SCROLL_BEHIND_MS);
    move.by(700);
    expect(move.waits(() => {})).toBe(false);
    scroll(-700);
    expect(list.scrollTop).toBe(2650);
    // Long after it, nothing is still on its way.
    move.by(700);
    wait(SCROLL_QUIET_MS + SCROLL_BEHIND_MS + 100);
    const top = list.scrollTop;
    scroll(-700);
    expect(list.scrollTop).toBe(top - 700);
  });

  test("where the browser anchors scroll itself, a list at its top moves at once", () => {
    const { list, move } = setup(true);
    list.scrollTop = 0;
    move.by(264);
    expect(list.scrollTop).toBe(264);
  });

  test("where the browser anchors scroll itself, a touch holds nothing back", () => {
    const { list, move, fire } = setup(true);
    fire("touchstart", 1);
    move.by(120);
    expect(list.scrollTop).toBe(1120);
    expect(move.held).toBe(0);
  });

  test("one mover per list", () => {
    const { el, move } = setup();
    expect(listMover(el)).toBe(move);
  });
});

describe("only rows the browser has drawn keep the place", () => {
  const browser = globalThis as { ContentVisibilityAutoStateChangeEvent?: unknown };
  const fakeList = () => {
    const on = new Map<string, (e: Event) => void>();
    const list = {
      dataset: {} as DOMStringMap,
      addEventListener: (type: string, run: (e: Event) => void) => on.set(type, run),
      removeEventListener: (type: string) => on.delete(type),
    };
    return { list, on, el: list as unknown as HTMLElement };
  };

  test("a row is marked once drawn, never while skipped, and the list anchors on those alone", () => {
    browser.ContentVisibilityAutoStateChangeEvent = class {};
    try {
      const { list, on, el } = fakeList();
      const stop = markDrawn(el);
      expect(list.dataset.anchorDrawn).toBe("");
      let writes = 0;
      let sized: string | undefined;
      const row = {
        dataset: {
          get sized() {
            return sized;
          },
          set sized(value: string | undefined) {
            writes++;
            sized = value;
          },
        },
      };
      const change = (skipped: boolean) =>
        on.get("contentvisibilityautostatechange")?.({ skipped, target: row } as unknown as Event);
      change(true);
      expect(row.dataset.sized).toBeUndefined();
      change(false);
      expect(row.dataset.sized).toBe("");
      change(true);
      change(false);
      expect(writes).toBe(1);
      stop?.();
      expect(on.size).toBe(0);
    } finally {
      delete browser.ContentVisibilityAutoStateChangeEvent;
    }
  });

  test("a browser that never says which rows it drew anchors on any row", () => {
    const { list, on, el } = fakeList();
    expect(markDrawn(el)).toBeUndefined();
    expect(list.dataset.anchorDrawn).toBeUndefined();
    expect(on.size).toBe(0);
  });
});
