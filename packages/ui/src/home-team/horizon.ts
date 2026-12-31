import { mix, pixelOf } from "../sky/math";
import { CLOUDS, cellHash } from "../sky/workspace";
import { fineBayer } from "../usage/city";

/*
 * The team over the horizon, on a phone's Home Screen (ADR 0307, addendum of 2026-12-30): under the sky of the hour
 * there, each agent looks over the widget's lower edge, high while it works, low and asleep while it doesn't. The sky is
 * in whole pixels of `cell` points, for a widget of any size, with two lines of words at its top left.
 */

export type HorizonLight = "dawn" | "day" | "dusk" | "night";

export interface HorizonAgent {
  id: string;
  /** How far what it wears reaches over its head, in the cells its body is drawn in. */
  hat?: number;
}

export interface HorizonPicture {
  /** A pixel's side, in points. */
  cell: number;
  cols: number;
  rows: number;
  /** One per pixel, as `ImageData` reads them. */
  cells: Uint32Array;
  /** An agent's side, in points, and where each one's top left is: it goes on under the widget's edge. */
  side: number;
  /** The last ones are drawn over the others. */
  faces: { id: string; x: number; y: number; asleep: boolean }[];
  /** The words' ink, and how wide they may be from `MARGIN` on, in points. */
  ink: string;
  room: number;
}

/** An agent's body, in cells. */
export const FACE = 16;
/** Where the words start, in points from the left edge. */
export const MARGIN = 16;

interface Tones {
  /**
   * The sky, from the top to the horizon, how fast it goes from one to the other, and the last of its tones that words
   * are read on: it goes no further behind them.
   */
  sky: string[];
  ease: number;
  read: number;
  stars: number;
}

const TONES: Record<HorizonLight, Tones> = {
  night: {
    sky: ["#060a18", "#080e23", "#0b1535", "#10204d", "#162c68", "#1d3a86", "#274ea6", "#376bc9"],
    ease: 1.25,
    read: 5,
    stars: 0.015,
  },
  dusk: {
    sky: ["#231d57", "#33276e", "#4b3286", "#6d3f98", "#9a4f9f", "#c9659a", "#ee8687", "#ffb478"],
    ease: 1.35,
    read: 3,
    stars: 0.004,
  },
  dawn: {
    sky: ["#26336f", "#2f3f86", "#3d4f9a", "#5666b2", "#7e83c9", "#a99fd9", "#d3b6df", "#f3c9d3", "#ffe0c6"],
    ease: 1.5,
    read: 2,
    stars: 0.003,
  },
  day: {
    sky: ["#8fc2ff", "#9fcbff", "#b0d4ff", "#c1ddff", "#d2e7ff", "#e1efff", "#edf6ff"],
    ease: 1,
    read: 6,
    stars: 0,
  },
};

/** How many stand side by side: at most, and at least where there are as many. */
const SEATS = { most: 5, least: 3 };
/** The points left at the two sides of a full row, and between two of them, in cells of a body. */
const SIDES = 14;
const STEP = FACE + 1;
/** A body's cell, in points: this much of the widget's height, and no larger where more of them would fit. */
const UNIT = { of: 1 / 42.5, fair: 3.5 };
/** How much of its body shows, in cells: the one in the middle, the next ones, the last; and one asleep. */
const UP = [14, 13, 13];
const LOW = 6;
/** With nobody up they come this high, with their closed eyes in sight. */
const RESTING = 10;
/** An agent's eyes end here, in cells from the top of its head: with less of it in sight it has no face. */
export const EYES = 11;
/** Where the words end, in points: a title, and one line under it or two. A star nearer than `AIR` reads as a full stop. */
const WORDS = { 1: 56, 2: 76 };
const AIR = 16;

const MOON = [
  "...###....",
  "..##......",
  ".##.......",
  "###.......",
  "###.......",
  "###.......",
  "####....#.",
  ".########.",
  "..######..",
  "....##....",
];
/** The moon's place, in pixels, from the right edge and the top, and the least it leaves for the words, in points. */
const MOON_AT = { right: 26, top: 10, words: 200 };

function planOf(width: number, height: number) {
  // Bigger widgets (a tablet's, one stretched on Android) get bigger pixels.
  const cell = Math.max(2, Math.round(Math.min(height / 85, width / 78)));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const high = height * UNIT.of;
  const step = Math.min(high, UNIT.fair);
  const seats = Math.min(SEATS.most, Math.max(SEATS.least, Math.floor((width - SIDES + step) / (step * STEP))));
  // Whole pixels on a phone with three to the point.
  const unit = Math.floor(Math.min(high, (width - SIDES) / (seats * STEP - 1)) * 3) / 3;
  // Where the moon leaves the words little, it isn't there.
  const beside = (cols - MOON_AT.right) * cell - 8 - MARGIN;
  const wide = beside >= MOON_AT.words;
  return { cell, cols, rows, seats, unit, wide, words: wide ? beside : width - 14 - MARGIN };
}

/** How much of `agent` may show in a widget this high, in cells, clear of the words. */
const headroom = (height: number, unit: number, lines: 1 | 2, agent?: HorizonAgent) =>
  Math.floor((height - WORDS[lines]) / unit) - (agent?.hat ?? 0);

/**
 * How wide the words over a sky of this size (in points) may be, how many agents it has room for, and how many lines go
 * under the title with `up` awake: two where every face still shows whole under them.
 */
export function horizonRoom(
  width: number,
  height: number,
  up: readonly HorizonAgent[] = [],
): { words: number; seats: number; lines: 1 | 2 } {
  const { seats, unit, words } = planOf(width, height);
  const whole = up.slice(0, seats).every((agent) => headroom(height, unit, 2, agent) >= EYES);
  return { words, seats, lines: whole && headroom(height, unit, 2) >= RESTING ? 2 : 1 };
}

export function horizonPicture(o: {
  width: number;
  height: number;
  light: HorizonLight;
  /** Who is at work, the ones the eye should find first at the front: the first is in the middle. */
  up: readonly HorizonAgent[];
  /** Who isn't, for the places left at the sides. */
  low: readonly HorizonAgent[];
  /** The words over it: how wide they are, in points, and how many lines go under the title. */
  words: { width: number; lines: 1 | 2 };
}): HorizonPicture {
  const { width, height, light, words } = o;
  const { cell, cols, rows, seats, unit, wide, words: room } = planOf(width, height);
  const t = TONES[light];
  const day = light === "day";
  const cells = new Uint32Array(cols * rows);
  const put = (x: number, y: number, color: string) => {
    if (x >= 0 && y >= 0 && x < cols && y < rows) cells[y * cols + x] = pixelOf(color);
  };

  // The first in the middle, then one at each side.
  const up = o.up.slice(0, seats);
  const row = [...up, ...o.low.slice(0, seats - up.length)]
    .map((agent, i) => ({
      agent,
      awake: i < up.length,
      away: Math.ceil(i / 2),
      at: Math.ceil(i / 2) * (i % 2 ? -1 : 1),
    }))
    .sort((a, b) => a.at - b.at);
  const side = FACE * unit;
  const left = Math.round((width - row.length * STEP * unit + unit) / 2);
  const standing = row
    .map(({ agent, awake, away }, i) => {
      const most = awake ? (UP[away] ?? LOW) : up.length ? LOW : RESTING;
      const shows = Math.max(1, Math.min(most, headroom(height, unit, words.lines, agent)));
      return { agent, asleep: !awake, x: left + i * STEP * unit, y: height - shows * unit };
    })
    .sort((a, b) => Number(b.asleep) - Number(a.asleep));

  const foot = Math.ceil(WORDS[words.lines] / cell) + 1;
  const base = rows * 1.035;
  const tones = t.sky.map(pixelOf);
  const last = tones.length - 1;
  const ease = Math.max(t.ease, Math.log(t.read / last) / Math.log(Math.min(0.95, foot / base)));
  const moon = wide && light === "night" ? { x: cols - MOON_AT.right, y: MOON_AT.top } : null;
  /** Whether a pixel is behind the words, where nothing shines. */
  const said = (x: number, y: number) => x * cell < MARGIN + words.width + AIR && y * cell > 8 && y <= foot;
  /** Whether somebody is before a pixel: over glass (a clear Home Screen) what shines behind them shows through. */
  const hidden = (x: number, y: number) =>
    standing.some(
      (s) =>
        (x + 1) * cell > s.x - unit &&
        x * cell < s.x + side + unit &&
        (y + 1) * cell > s.y - ((s.agent.hat ?? 0) + 1) * unit,
    );

  for (let y = 0; y < rows; y++) {
    const v = Math.min(1, y / base) ** ease;
    for (let x = 0; x < cols; x++) {
      const k = Math.min(last, Math.max(0, v * last + 0.22 * Math.sin((x / cols) * 5 + 0.6) * v));
      const i = Math.floor(k);
      cells[y * cols + x] = tones[Math.min(last, k - i > fineBayer(x, y) ? i + 1 : i)] ?? 0;
      if (y > base * 0.62 || cellHash(x + 3, y + 11) <= 1 - t.stars) continue;
      if (said(x, y) || hidden(x, y) || (moon && Math.hypot(x - moon.x - 5, y - moon.y - 5) < 9)) continue;
      put(x, y, cellHash(x + 7, y + 3) > 0.5 ? "#ffffff" : mix(t.sky[3] ?? "#fff", "#ffffff", 0.45));
    }
  }
  if (moon)
    MOON.forEach((line, j) => {
      for (let i = 0; i < line.length; i++)
        if (line[i] === "#") put(moon.x + i, moon.y + j, i + j < 7 ? "#fff9e6" : "#e6dfc9");
    });
  const cloud = (kind: number, x: number, y: number) => {
    const { rows: runs = [], lit = 0 } = CLOUDS[kind] ?? {};
    if (runs.some(([a, b], j) => said(x + a, y + j) || said(x + b, y + j))) return;
    runs.forEach(([a, b], j) => {
      for (let i = a; i < b; i++) put(x + i, y + j, j < lit ? "#ffffff" : "#ecf5ff");
    });
  };
  if (day) {
    if (wide) cloud(0, cols - 62, 12);
    if (wide) cloud(2, cols - 24, 24);
    // Between the words and the heads.
    cloud(1, wide ? 12 : cols - 14, foot + 5);
  }

  return {
    cell,
    cols,
    rows,
    cells,
    side,
    faces: standing.map(({ agent, x, y, asleep }) => ({ id: agent.id, x, y, asleep })),
    ink: day ? "#0b1a33" : "#ffffff",
    room,
  };
}
