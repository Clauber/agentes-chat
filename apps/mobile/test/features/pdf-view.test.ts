import { describe, expect, test } from "bun:test";
import {
  drawnAt,
  endsAt,
  kept,
  laidFor,
  lengthOf,
  madeWhole,
  PAGE_GAP,
  PAGE_W,
  type PdfFrame,
  type PdfLaid,
  pageCam,
  pagesOf,
  pdfLayout,
  pinAt,
  readPage,
  resized,
  seesSpot,
  sheetAt,
  spotOn,
  turned,
  wholePage,
  zoomed,
} from "../../src/features/files/viewer/pdf-view";
import { type Cam, type Pt, toScreen, toWorld } from "../../src/features/live-files/canvas/camera";
import type { MediaPin } from "../../src/features/live-files/talk/logic";

const A4 = { width: 600, height: 850 };
/** A page as wide as a phone's, a slide lying on its side, and one more page. */
const sheets = pdfLayout([A4, { width: 1200, height: 600 }, A4]);
const [first, slide, last] = sheets as [(typeof sheets)[0], (typeof sheets)[0], (typeof sheets)[0]];
/** A phone on which a page is as wide as it is on the plane, its bar over the pages and its glass at the foot. */
const phone: PdfFrame = { width: 400, height: 800, over: 100, under: 80, lead: 160, length: lengthOf(sheets) };
const start: Cam = { x: -20, y: -160, s: 1 };
const end = kept({ x: 0, y: 1e6, s: 1 }, phone);
const middle: Pt = { x: 200, y: 400 };
const round = ({ x, y }: Pt) => ({ x: Math.round(x), y: Math.round(y) });

describe("the pages of a PDF", () => {
  test("each is as wide as the next, one under the other, and as tall as its own shape", () => {
    expect(sheets.map(({ h }) => h)).toEqual([510, 180, 510]);
    expect(slide.y - (first.y + first.h)).toBe(PAGE_GAP);
    expect(last.y - (slide.y + slide.h)).toBe(PAGE_GAP);
    expect(wholePage(400)).toBe(1);
  });

  test("one goes from the title over the first page to the last page over the glass, and to a page's sides", () => {
    expect(kept({ x: 500, y: -9000, s: 1 }, phone)).toEqual(start);
    expect(toScreen({ x: 0, y: last.y + last.h }, end).y).toBe(800 - 80 - PAGE_GAP);
    // Closer, its left and its right side each come in as far from the screen's as when it is whole.
    const close = zoomed({ x: 100, y: 200, s: 1 }, 3, middle, phone);
    const { low, high } = endsAt(3, phone);
    expect(toScreen({ x: 0, y: 0 }, { ...close, x: low.x }).x).toBe(20);
    expect(toScreen({ x: PAGE_W, y: 0 }, { ...close, x: high.x }).x).toBeCloseTo(400 - 20);
    // Pages shorter than the screen stay where they start.
    const short = pdfLayout([{ width: 600, height: 100 }]);
    expect(kept({ x: 0, y: 900, s: 1 }, { ...phone, length: lengthOf(short) }).y).toBe(-160);
  });

  test("two fingers bring closer what is under them, no farther than the whole page nor closer than one can use", () => {
    const from = kept({ x: 0, y: 300, s: 1 }, phone);
    const under = toWorld(middle, from);
    expect(round(toScreen(under, zoomed(from, 2, middle, phone)))).toEqual(middle);
    expect(zoomed(from, 100, middle, phone).s).toBe(4);
    expect(zoomed(from, 0.2, middle, phone)).toEqual(from);
    // They let go of a page that is all but whole: it is whole. One that is closer stays.
    expect(madeWhole({ ...from, s: 1.05 }, phone)?.s).toBe(1);
    expect(madeWhole({ ...from, s: 1.4 }, phone)).toBeNull();
  });

  test("two taps come closer where they are, and take one back to the whole page", () => {
    const from = kept({ x: 0, y: 300, s: 1 }, phone);
    const at = { x: 120, y: 500 };
    const close = turned(from, at, phone);
    expect(close.s).toBe(2.5);
    expect(round(toScreen(toWorld(at, from), close))).toEqual(at);
    expect(turned(close, at, phone).s).toBe(1);
  });

  test("on a phone turned or unfolded, the same line stays under the bar, and at the top the title stays in sight", () => {
    const wide = { ...phone, width: 800, height: 400, lead: 130 };
    const from = kept({ x: 0, y: 300, s: 1 }, phone);
    const now = resized(from, phone, wide);
    expect(now.s).toBeCloseTo(wholePage(800));
    expect(toWorld({ x: 0, y: 100 }, now).y).toBeCloseTo(toWorld({ x: 0, y: 100 }, from).y);
    const top = resized(start, phone, wide);
    expect(top.y * top.s).toBeCloseTo(-130);
  });
});

describe("the page one is on", () => {
  test("is the one in the middle, the first at the top and the last at the end, however short it is", () => {
    const at = (page: number) => readPage(sheets, pageCam(sheets, page, start, phone, null), phone);
    expect([0, 1, 2].map(at)).toEqual([0, 1, 2]);
    const slides = pdfLayout(Array(9).fill({ width: 600, height: 100 }));
    const frame = { ...phone, length: lengthOf(slides) };
    expect(readPage(slides, start, frame)).toBe(0);
    expect(readPage(slides, kept({ x: 0, y: 1e6, s: 1 }, frame), frame)).toBe(8);
  });

  test("asked for, it starts right under the bar, a short one in the middle, the first with its title", () => {
    const top = (page: number) =>
      toScreen({ x: 0, y: sheets[page]?.y ?? 0 }, pageCam(sheets, page, end, phone, null)).y;
    expect(pageCam(sheets, 0, end, phone, null)).toEqual(start);
    expect(top(1) + slide.h / 2).toBe(100 + (800 - 100 - 80) / 2);
    const tall = pdfLayout([A4, { width: 600, height: 3000 }, A4]);
    const frame = { ...phone, length: lengthOf(tall) };
    expect(toScreen({ x: 0, y: tall[1]?.y ?? 0 }, pageCam(tall, 1, start, frame, null)).y).toBe(100 + PAGE_GAP);
  });

  test("a comment's spot is brought to the middle of what nothing covers, closer or not", () => {
    const spot = spotOn(slide, { x: 0.5, y: 0.5 });
    for (const s of [1, 3]) {
      const cam = pageCam(sheets, 1, zoomed(start, s, middle, phone), phone, spot);
      expect(round(toScreen(spot, cam))).toEqual({ x: 200, y: 410 });
    }
  });

  test("the spot one writes about stays over the keyboard with its pin, and nothing moves when it is in sight", () => {
    const keys = { ...phone, under: 420 };
    const spot = spotOn(first, { x: 0.5, y: 0.9 });
    const { y } = toScreen(spot, seesSpot(start, spot, keys));
    expect(y).toBeLessThan(800 - 420);
    expect(y).toBeGreaterThan(100);
    const near = spotOn(first, { x: 0.5, y: 0.2 });
    expect(seesSpot(start, near, keys)).toBe(start);
  });
});

describe("a touch on a page", () => {
  const pin = (messageId: string, page: number, mark: Pt) =>
    ({ messageId, n: 1, resolved: null, old: false, selection: { page, mark } }) as unknown as MediaPin;

  test("is told by the page and where on it, past its sides too", () => {
    expect(sheetAt(sheets, spotOn(last, { x: 0.25, y: 0.5 }))).toEqual({ index: 2, at: { x: 0.25, y: 0.5 } });
    expect(sheetAt(sheets, { x: -10, y: slide.y + 5 })).toMatchObject({ index: 1, at: { x: -10 / PAGE_W } });
  });

  test("on a comment's pin opens it, also where a pin at a page's top stands over the page before", () => {
    const pins = [pin("top", 2, { x: 0.5, y: 0 }), pin("middle", 2, { x: 0.5, y: 0.5 })];
    const over = spotOn(slide, { x: 0.5, y: 0 });
    expect(pinAt(sheets, pins, { x: over.x + 10, y: over.y - 20 }, 1)?.messageId).toBe("top");
    const on = spotOn(slide, { x: 0.5, y: 0.5 });
    expect(pinAt(sheets, pins, { x: on.x + 10, y: on.y - 10 }, 1)?.messageId).toBe("middle");
    // A pin is as large on the screen however close the page is: closer, the same spot of the page is beside it.
    expect(pinAt(sheets, pins, { x: on.x + 30, y: on.y - 10 }, 1)?.messageId).toBe("middle");
    expect(pinAt(sheets, pins, { x: on.x + 30, y: on.y - 10 }, 4)).toBeNull();
    expect(pinAt(sheets, pins, spotOn(first, { x: 0.5, y: 0.5 }), 1)).toBeNull();
  });
});

describe("what is drawn", () => {
  const many = pdfLayout(Array(100).fill(A4));
  const frame = { ...phone, length: lengthOf(many) };
  const at = (page: number, s = 1) => pageCam(many, page, { ...start, s }, frame, null);

  test("the pages about the one read, never all of them", () => {
    const laid = laidFor(null, many, at(50), at(50), frame);
    const pages = pagesOf(laid, many.length);
    expect(pages).toContain(49);
    expect(pages).toContain(52);
    expect(pages.length).toBeLessThan(8);
    // On the way to a page far from here, it is drawn before it comes in.
    const goes = pagesOf(laidFor(laid, many, at(50), at(90), frame), many.length);
    expect(goes).toContain(50);
    expect(goes).toContain(90);
    expect(goes).not.toContain(70);
  });

  test("larger once the fingers leave it closer, never under them, and the same while nothing of it changes", () => {
    const laid = laidFor(null, many, at(50), at(50), frame);
    const close = at(50, 2.4);
    const under = laidFor(laid, many, close, null, frame);
    expect(under.times).toBe(1);
    const left = laidFor(under, many, close, close, frame);
    expect(left).toMatchObject({ to: 50, times: 3 } satisfies Partial<PdfLaid>);
    expect(laidFor(left, many, { ...close, y: close.y + 1 }, close, frame)).toBe(left);
  });

  test("with no more dots than the phone holds", () => {
    const dots = (h: number, times: number, most: number) => {
      const k = drawnAt(h, 1, times, 3, most);
      return { all: PAGE_W * h * (k * 3) ** 2, along: h * k * 3 };
    };
    expect(drawnAt(510, 1, 1, 3, 12e6)).toBe(1);
    expect(dots(510, 3, 8e6).all).toBeLessThanOrEqual(8e6);
    expect(dots(510, 3, 8e6).all).toBeGreaterThan(7.9e6);
    // A till receipt, very long and narrow.
    expect(dots(20_000, 1, 12e6).along).toBeLessThan(8192);
  });

  test("a whole number of points across, or an iPhone leaves a dark line at its side", () => {
    // Phones, one half of a phone that folds, a tablet's window.
    for (const width of [375, 402, 411.43, 512.6667, 1013.5])
      for (const times of [1, 2, 3]) {
        const across = PAGE_W * drawnAt(510, wholePage(width), times, 3, 12e6);
        // As the layout keeps it.
        expect([width, times, Number.isInteger(Math.fround(across))]).toEqual([width, times, true]);
      }
  });
});
