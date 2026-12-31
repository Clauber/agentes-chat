import type { PageDim } from "react-native-pdf-light";
import { PAGE_X } from "@/ui/page";
import { readableSide } from "@/ui/readable";
import { type Cam, clearOf, type Frame, type Pt, revealCam, sameCam } from "../../live-files/canvas/camera";
import { MEDIA_PIN_H, MEDIA_PIN_W, type MediaPin, pagePins, pinUnder } from "../../live-files/talk/logic";

/*
 * Where the pages of a PDF stand (ADR 0208, ADR 0339): one under the other on a plane of their own, seen through a
 * camera as a canvas is. The plane counts in parts of a page's width, so the pages stand where they stand whatever
 * shows them: a wider screen only comes closer. Worklets, run on the UI thread by the gestures, and plain functions in
 * the tests.
 */

/** How wide every page is on the plane: about as many points as a phone shows it whole at. */
export const PAGE_W = 360;
/** Between two pages, over the first one and under the last. */
export const PAGE_GAP = 12;

/** A page on the plane: where it begins and how tall it is. */
export interface PdfSheet {
  y: number;
  h: number;
}

export function pdfLayout(sizes: readonly PageDim[]): PdfSheet[] {
  let y = PAGE_GAP;
  return sizes.map(({ width, height }) => {
    const sheet = { y, h: Math.max(1, (PAGE_W * height) / width) };
    y += sheet.h + PAGE_GAP;
    return sheet;
  });
}

/** How far down the plane the pages end. */
export const lengthOf = (sheets: readonly PdfSheet[]) => {
  "worklet";
  const last = sheets[sheets.length - 1];
  return last ? last.y + last.h + PAGE_GAP : 0;
};

/** What shows the pages, in points, and how long they are. */
export interface PdfFrame extends Frame {
  /** What stands over the first page and goes up with it: the title, what one must know of the file. */
  lead: number;
  length: number;
}

/** The zoom at which a page is as wide as there is room for, in whole points (`drawnAt`): the farthest one goes. */
export const wholePage = (width: number) => {
  "worklet";
  return Math.max(1, Math.floor(width - 2 * (PAGE_X + readableSide(width)))) / PAGE_W;
};

/** How many times closer than that one comes: with two fingers at most, and with a double tap. */
const CLOSEST = 4;
const CLOSER = 2.5;
/** This little closer it is as good as whole. */
const NEARLY = 1.08;

/** Where the view may stand at zoom `s`: from the title at its top to the last page over what floats at the foot. */
export const endsAt = (s: number, { width, height, under = 0, lead, length }: PdfFrame): { low: Pt; high: Pt } => {
  "worklet";
  // A page with room beside it stands in the middle. A larger one goes as far as its own sides, the page's beside them.
  const side = Math.max(PAGE_X, (width - PAGE_W * s) / 2);
  const low = { x: -side / s, y: -lead / s };
  const high = { x: PAGE_W - (width - side) / s, y: length - (height - under) / s };
  return { low, high: { x: Math.max(low.x, high.x), y: Math.max(low.y, high.y) } };
};

/** The view within its ends. */
export const kept = (cam: Cam, frame: PdfFrame): Cam => {
  "worklet";
  const { low, high } = endsAt(cam.s, frame);
  const x = Math.min(high.x, Math.max(low.x, cam.x));
  const y = Math.min(high.y, Math.max(low.y, cam.y));
  return { x, y, s: cam.s };
};

/** The zoom changed to `next`, as far as it goes, about the point of the screen `at`. */
export const zoomed = (cam: Cam, next: number, at: Pt, frame: PdfFrame): Cam => {
  "worklet";
  const whole = wholePage(frame.width);
  const s = Math.min(whole * CLOSEST, Math.max(whole, next));
  return kept({ x: cam.x + at.x / cam.s - at.x / s, y: cam.y + at.y / cam.s - at.y / s, s }, frame);
};

/** A double tap at that point: closer there, or as far as one goes from anywhere closer. */
export const turned = (cam: Cam, at: Pt, frame: PdfFrame): Cam => {
  "worklet";
  const whole = wholePage(frame.width);
  return zoomed(cam, cam.s > whole * NEARLY ? whole : whole * CLOSER, at, frame);
};

/** Two fingers that left it all but whole meant the whole of it. Null: it stays as they left it. */
export const madeWhole = (cam: Cam, frame: PdfFrame): Cam | null => {
  "worklet";
  const whole = wholePage(frame.width);
  if (cam.s <= whole || cam.s >= whole * NEARLY) return null;
  const { x, y, w, h } = clearOf(frame);
  return zoomed(cam, whole, { x: x + w / 2, y: y + h / 2 }, frame);
};

/** The view in a box of another size (a fold, a split): as much of a page across, and the same line under the bar. */
export const resized = (cam: Cam, was: PdfFrame, now: PdfFrame): Cam => {
  "worklet";
  const s = (cam.s * wholePage(now.width)) / wholePage(was.width);
  const over = now.over ?? 0;
  // With the title in sight it stays there.
  const atTop = cam.y * cam.s < 1 - was.lead;
  const y = atTop ? -now.lead / s : cam.y + over / cam.s - over / s;
  return kept({ x: cam.x + was.width / 2 / cam.s - now.width / 2 / s, y, s }, now);
};

/** The page at a height of the plane, half of the gap on either side of it its own. */
const pageFrom = (sheets: readonly PdfSheet[], y: number): number => {
  "worklet";
  let first = 0;
  let last = sheets.length - 1;
  while (first < last) {
    const i = Math.ceil((first + last) / 2);
    if (sheets[i].y - PAGE_GAP / 2 <= y) first = i;
    else last = i - 1;
  }
  return first;
};

/** The page one reads: the one in the middle of what nothing covers, or the first or the last where the pages end. */
export const readPage = (sheets: readonly PdfSheet[], cam: Cam, frame: PdfFrame): number => {
  "worklet";
  const { low, high } = endsAt(cam.s, frame);
  if (cam.y * cam.s < low.y * cam.s + 1) return 0;
  if (cam.y * cam.s > high.y * cam.s - 1) return sheets.length - 1;
  const { y, h } = clearOf(frame);
  return pageFrom(sheets, cam.y + (y + h / 2) / cam.s);
};

/** A point of a page, given in fractions of it, on the plane. */
export const spotOn = ({ y, h }: PdfSheet, at: Pt): Pt => {
  "worklet";
  return { x: at.x * PAGE_W, y: y + at.y * h };
};

/** The page under a point of the plane, and where on it that is, in fractions of the page: past 0 and 1 beside it. */
export function sheetAt(sheets: readonly PdfSheet[], at: Pt): { index: number; at: Pt } {
  const index = pageFrom(sheets, at.y);
  const { y, h } = sheets[index];
  return { index, at: { x: at.x / PAGE_W, y: (at.y - y) / h } };
}

/**
 * The view with a page in it: from its top, right under the bar, or a short one in the middle of what nothing covers,
 * or, with a point of it (`spot`, on the plane), that point there. The first page has the title over it.
 */
export const pageCam = (
  sheets: readonly PdfSheet[],
  index: number,
  cam: Cam,
  frame: PdfFrame,
  spot: Pt | null,
): Cam => {
  "worklet";
  const { y, h } = sheets[index];
  const { s } = cam;
  const clear = clearOf(frame);
  const middle = { x: (clear.x + clear.w / 2) / s, y: (clear.y + clear.h / 2) / s };
  if (spot) return kept({ x: spot.x - middle.x, y: spot.y - middle.y, s }, frame);
  if (index === 0) return kept({ x: cam.x, y: -frame.lead / s, s }, frame);
  const short = (h + 2 * PAGE_GAP) * s < clear.h;
  return kept({ x: cam.x, y: short ? y + h / 2 - middle.y : y - PAGE_GAP - clear.y / s, s }, frame);
};

/** The view moved as little as it takes for a point of the plane to be in sight, with its pin over it. */
export const seesSpot = (cam: Cam, spot: Pt, frame: PdfFrame): Cam => {
  "worklet";
  const w = MEDIA_PIN_W / cam.s;
  const h = MEDIA_PIN_H / cam.s;
  const to = kept(revealCam({ x: spot.x, y: spot.y - h, w, h }, cam, frame), frame);
  return sameCam(to, cam) ? cam : to;
};

/** The comment whose pin a tap on the plane is on. One at the top of a page stands over the end of the page before. */
export function pinAt(sheets: readonly PdfSheet[], pins: readonly MediaPin[], at: Pt, s: number): MediaPin | null {
  const index = pageFrom(sheets, at.y);
  for (const i of [index + 1, index]) {
    const sheet = sheets[i];
    if (!sheet) continue;
    const { y, h } = sheet;
    const tap = { x: at.x / PAGE_W, y: (at.y - y) / h, width: PAGE_W * s, height: h * s };
    const pin = pinUnder(pagePins(pins, i + 1), tap);
    if (pin) return pin;
  }
  return null;
}

// ── What is drawn ────────────────────────────────────────────────────────────────────────────────────────────────

/** Which pages are drawn, and how large. */
export interface PdfLaid {
  /** Those about the view, `first` to `last`: a finger that moves it finds them there. */
  first: number;
  last: number;
  /** Those it shows where it rests, or is on its way to, and how many times larger than whole they are drawn. */
  from: number;
  to: number;
  times: number;
}

/** How far past the view pages are drawn, in views. */
const AHEAD = 1;
/** The largest a page is drawn, and how much closer one is before it is drawn larger. */
const MOST_TIMES = 3;
const STILL_SHARP = 0.1;

/** What is to be drawn now: the very same (`was`) while nothing of it changes, and only so large as it is looked at. */
export const laidFor = (
  was: PdfLaid | null,
  sheets: readonly PdfSheet[],
  cam: Cam,
  rest: Cam | null,
  frame: PdfFrame,
): PdfLaid => {
  "worklet";
  const view = frame.height / cam.s;
  const first = pageFrom(sheets, cam.y - view * AHEAD);
  const last = pageFrom(sheets, cam.y + view * (1 + AHEAD));
  // Under the fingers a page stays as it is drawn, and is drawn anew once they leave it.
  const from = rest ? pageFrom(sheets, rest.y) : was ? was.from : first;
  const to = rest ? pageFrom(sheets, rest.y + frame.height / rest.s) : was ? was.to : last;
  const closer = rest ? Math.ceil(rest.s / wholePage(frame.width) - STILL_SHARP) : was ? was.times : 1;
  const times = Math.min(MOST_TIMES, Math.max(1, closer));
  const same =
    was !== null &&
    was.first === first &&
    was.last === last &&
    was.from === from &&
    was.to === to &&
    was.times === times;
  return same ? was : { first, last, from, to, times };
};

/** Those pages, in their order. */
export function pagesOf({ first, last, from, to }: PdfLaid, count: number): number[] {
  const pages: number[] = [];
  for (let i = Math.max(0, Math.min(first, from)); i <= Math.min(count - 1, Math.max(last, to)); i++)
    if ((i >= first && i <= last) || (i >= from && i <= to)) pages.push(i);
  return pages;
}

/** The most dots a page is drawn with along its longer side: a phone's screen takes 8192. */
const MOST_ALONG = 8000;

/**
 * How many points a unit of a page `h` tall is drawn at, `times` as large as whole, on a screen of `px` dots a point
 * and with no more than `most` dots in all. The page is a whole number of points across: a picture that ends within a
 * dot has a dark line there on an iPhone.
 */
export function drawnAt(h: number, whole: number, times: number, px: number, most: number): number {
  const k = whole * times;
  const [across, down] = [PAGE_W * k * px, h * k * px];
  const share = Math.min(Math.sqrt(most / (across * down)), MOST_ALONG / Math.max(across, down));
  return share < 1 ? Math.max(1, Math.floor(PAGE_W * k * share)) / PAGE_W : k;
}
