/*
 * The camera over a canvas on the phone (ADR 0196 §2): `x`, `y` the world point at the plane's top left, `s` points
 * per world unit, so a world point `p` is on screen at `(p - (x, y)) * s`, as the agents' screens and the spreadsheet's
 * grid count it (and as `LivePointer` reads a view). The plane is endless: only the zoom is bounded. Worklets, run on
 * the UI thread by the gestures, and plain functions in the tests.
 */

export interface Cam {
  x: number;
  y: number;
  s: number;
}

/** The plane's box on screen, and how much of it is covered: by the page's bar at its top, by what floats at its foot. */
export interface Frame {
  width: number;
  height: number;
  over?: number;
  under?: number;
}

export interface WBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Pt {
  x: number;
  y: number;
}

/**
 * The farthest out and in a canvas zooms. Five times farther out than on a computer: a few of an agent's screens side by
 * side are all in sight on a phone only from there.
 */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 4;
/** Room kept around what a fit shows, in points. */
export const FIT_PAD = 40;

export const clampZoom = (s: number) => {
  "worklet";
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, s));
};

export const toWorld = (p: Pt, cam: Cam): Pt => {
  "worklet";
  return { x: cam.x + p.x / cam.s, y: cam.y + p.y / cam.s };
};

export const toScreen = (p: Pt, cam: Cam): Pt => {
  "worklet";
  return { x: (p.x - cam.x) * cam.s, y: (p.y - cam.y) * cam.s };
};

/** A world box on screen. */
export const boxOnScreen = (b: WBox, cam: Cam): WBox => {
  "worklet";
  return { x: (b.x - cam.x) * cam.s, y: (b.y - cam.y) * cam.s, w: b.w * cam.s, h: b.h * cam.s };
};

/** The part of the plane nothing covers, in points: what is shown on purpose comes there. */
export const clearOf = ({ width, height, over = 0, under = 0 }: Frame): WBox => {
  "worklet";
  // A keyboard over a phone on its side leaves little: never so little that everything would be shown as a speck.
  return { x: 0, y: over, w: Math.max(1, width), h: Math.max(1, height / 4, height - over - under) };
};

/** What nothing covers, in world units. */
export const clearBox = (cam: Cam, frame: Frame): WBox => {
  "worklet";
  const { x, y, w, h } = clearOf(frame);
  return { x: cam.x + x / cam.s, y: cam.y + y / cam.s, w: w / cam.s, h: h / cam.s };
};

/** What the plane shows now, all of it, in world units. */
export const viewBox = (cam: Cam, frame: Frame): WBox => {
  "worklet";
  return { x: cam.x, y: cam.y, w: frame.width / cam.s, h: frame.height / cam.s };
};

/** The zoom changed to `next` (kept in range) with the world point under `focal` (points) staying under it. */
export const zoomAt = (cam: Cam, next: number, focal: Pt): Cam => {
  "worklet";
  const s = clampZoom(next);
  const wx = cam.x + focal.x / cam.s;
  const wy = cam.y + focal.y / cam.s;
  return { x: wx - focal.x / s, y: wy - focal.y / s, s };
};

/** The plane dragged by a finger (`dx`, `dy` in points): the world goes along with it. */
export const panBy = (cam: Cam, dx: number, dy: number): Cam => {
  "worklet";
  return { x: cam.x - dx / cam.s, y: cam.y - dy / cam.s, s: cam.s };
};

/** The camera with a world point in the middle of what nothing covers, at zoom `s`. */
export const centerOn = (p: Pt, frame: Frame, s: number): Cam => {
  "worklet";
  const z = clampZoom(s);
  const { x, y, w, h } = clearOf(frame);
  return { x: p.x - (x + w / 2) / z, y: p.y - (y + h / 2) / z, s: z };
};

/** The camera that shows `box` whole in the middle of what nothing covers, `pad` around it, at most at `maxZoom`. */
export const fitCam = (box: WBox, frame: Frame, padding?: number, maxZoom = 1): Cam => {
  "worklet";
  // A default naming a constant is set in the body: on the UI thread a default is read before the worklet's captured
  // values, where the constant doesn't exist.
  const pad = padding ?? FIT_PAD;
  const clear = clearOf(frame);
  const across = Math.max(1, clear.w - 2 * pad) / Math.max(box.w, 1);
  const down = Math.max(1, clear.h - 2 * pad) / Math.max(box.h, 1);
  return centerOn({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, frame, Math.min(maxZoom, across, down));
};

/** The world point in the middle of what nothing covers. */
export const viewCenter = (cam: Cam, frame: Frame): Pt => {
  "worklet";
  const { x, y, w, h } = clearBox(cam, frame);
  return { x: x + w / 2, y: y + h / 2 };
};

/** Room kept around what is brought into view, in points. */
const REVEAL_PAD = 24;

/** The camera moved as little as it takes to show `box` whole at this zoom; farther out only when it doesn't fit. */
export const revealCam = (box: WBox, cam: Cam, frame: Frame, padding?: number): Cam => {
  "worklet";
  const pad = padding ?? REVEAL_PAD;
  const clear = clearOf(frame);
  const at = boxOnScreen(box, cam);
  if (at.w > clear.w - 2 * pad + 1 || at.h > clear.h - 2 * pad + 1) return fitCam(box, frame, pad, cam.s);
  const off = (from: number, size: number, low: number, room: number) =>
    from < low + pad ? from - low - pad : Math.max(0, from + size - (low + room - pad));
  return panBy(cam, -off(at.x, at.w, clear.x, clear.w), -off(at.y, at.h, clear.y, clear.h));
};

/** The size words are written at, in points: smaller on the plane, it comes closer as one writes. */
const WRITES = 16;

/** The camera to write in a thing with: all of it in sight, its words (`size` world units) large enough to read. */
export const writesCam = (box: WBox, size: number, cam: Cam, frame: Frame): Cam => {
  "worklet";
  const fit = fitCam(box, frame, 24, Math.max(cam.s, WRITES / Math.max(size, 1)));
  // About its own middle, then no farther than it takes.
  const about = toScreen({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, cam);
  return revealCam(box, zoomAt(cam, fit.s, about), frame);
};

/**
 * What someone sees, as their presence says it (`PeerState.view`, the web's `PeerView`): the world box their plane
 * shows and their zoom.
 */
export interface PeerView {
  x: number;
  y: number;
  w: number;
  h: number;
  zoom: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** This phone's view, for its presence: what nothing covers of it. */
export function peerViewOf(cam: Cam, frame: Frame): PeerView {
  const box = clearBox(cam, frame);
  const zoom = Math.round(cam.s * 1000) / 1000;
  return { x: round2(box.x), y: round2(box.y), w: round2(box.w), h: round2(box.h), zoom };
}

/** The camera that shows what someone else sees: their world box fitted into this plane. */
export const followCam = (view: PeerView, frame: Frame): Cam => {
  "worklet";
  if (!(view.w > 0 && view.h > 0)) return centerOn({ x: view.x, y: view.y }, frame, view.zoom > 0 ? view.zoom : 1);
  return fitCam({ x: view.x, y: view.y, w: view.w, h: view.h }, frame, 0, MAX_ZOOM);
};

/**
 * A step of the way between two cameras (`t` 0..1): one even zoom about the one point of the screen that stays where it
 * is, so everything on it goes straight to its place.
 */
export const betweenCams = (a: Cam, b: Cam, t: number): Cam => {
  "worklet";
  const grows = Math.log(b.s / a.s);
  const went = Math.abs(grows) < 1e-6 ? t : (1 - Math.exp(-grows * t)) / (1 - Math.exp(-grows));
  return { x: a.x + (b.x - a.x) * went, y: a.y + (b.y - a.y) * went, s: a.s * Math.exp(grows * t) };
};

/** Whether two zooms are one, as far as anyone sees. */
export const sameZoom = (a: number, b: number) => {
  "worklet";
  return Math.abs(a / b - 1) < 1e-4;
};

/** Whether two cameras show the same. */
export const sameCam = (a: Cam, b: Cam) => {
  "worklet";
  return a.x === b.x && a.y === b.y && a.s === b.s;
};

// ── The dotted plane ──────────────────────────────────────────────────────────────────────────────────────────────

/** World units between two dots. */
export const DOT_STEP = 24;

/** The dots' spacing on screen at this zoom, doubling while they would crowd (the web's `dotSpacing`). */
export const dotSpacing = (s: number) => {
  "worklet";
  let step = DOT_STEP * s;
  while (step < 12) step *= 2;
  return step;
};

/** Where the first dot is on screen, on each axis (0..spacing): dots sit on whole multiples of the world's step. */
export const dotOffset = (cam: Cam, spacing: number): Pt => {
  "worklet";
  const mod = (a: number, b: number) => a - b * Math.floor(a / b);
  return { x: mod(-cam.x * cam.s, spacing), y: mod(-cam.y * cam.s, spacing) };
};

/** How strong the dots are: whole at 40% and closer, fading out to a quarter as the plane zooms far out. */
export const dotAlpha = (s: number) => {
  "worklet";
  return s >= 0.4 ? 1 : Math.max(0.25, s / 0.4);
};

// ── What is laid out ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The world box things are laid out in: what the plane shows and one more screen's width and height around it, so a
 * finger that moves it finds them already there.
 */
export const laidOutBox = (cam: Cam, frame: Frame, margin = 1): WBox => {
  "worklet";
  const v = viewBox(cam, frame);
  return { x: v.x - v.w * margin, y: v.y - v.h * margin, w: v.w * (1 + 2 * margin), h: v.h * (1 + 2 * margin) };
};

/** Whether `inner` is wholly inside `outer`. */
export const inside = (inner: WBox, outer: WBox) => {
  "worklet";
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
};

/** The box around two. */
export const boxAround = (a: WBox, b: WBox): WBox => {
  "worklet";
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Whether two boxes overlap (touching counts). */
export const overlaps = (a: WBox, b: WBox) => {
  "worklet";
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
};

// ── Touch ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The smallest a shape gets from the handle, in points on screen (and never under 8 world units). */
export const MIN_SIDE = 24;

/** A direction turned by `deg` degrees. */
const turned = (x: number, y: number, deg: number): Pt => {
  const a = (deg * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
};

/** The bottom-right corner of a box turned by `rot` degrees about its middle, where the handle stands. */
export function cornerOf({ x, y, w, h }: WBox, rot = 0): Pt {
  const to = turned(w / 2, h / 2, rot);
  return { x: x + w / 2 + to.x, y: y + h / 2 + to.y };
}

/** A box turned by `rot` degrees about its middle, at another size: its first corner stays where it is. */
export function sizedAs(box: WBox, rot: number, w: number, h: number): WBox {
  const grown = turned((w - box.w) / 2, (h - box.h) / 2, rot);
  return { x: box.x + box.w / 2 + grown.x - w / 2, y: box.y + box.h / 2 + grown.y - h / 2, w, h };
}

/** Such a box stretched by the finger on its corner handle (`by`, world units): it goes along its own sides. */
export function stretched(box: WBox, rot: number, by: Pt, keepRatio: boolean, s: number): WBox {
  const along = turned(by.x, by.y, -rot);
  const { w, h } = stretchBox(box, along.x, along.y, keepRatio, s);
  return sizedAs(box, rot, w, h);
}

/**
 * A box stretched from its bottom-right corner by (`dx`, `dy`) world units: a picture keeps its proportions (by the
 * longer pull), anything else follows the finger; never smaller than `MIN_SIDE` points.
 */
export const stretchBox = (box: WBox, dx: number, dy: number, keepRatio: boolean, s: number): WBox => {
  "worklet";
  const min = Math.max(8, MIN_SIDE / Math.max(s, 1e-6));
  let w = Math.max(min, box.w + dx);
  let h = Math.max(min, box.h + dy);
  if (keepRatio && box.w > 0 && box.h > 0) {
    const ratio = box.w / box.h;
    if (Math.abs(dx) * box.h >= Math.abs(dy) * box.w) h = w / ratio;
    else w = h * ratio;
    if (w < min) {
      w = min;
      h = w / ratio;
    }
    if (h < min) {
      h = min;
      w = h * ratio;
    }
  }
  return { x: box.x, y: box.y, w, h };
};
