/**
 * A crew of agents as SVG markup, for a page that paints no canvas: the one a proxy serves while the server is away
 * (apps/web/public/unavailable.html, drawn by scripts/unavailable-page.ts). It takes the engines' own cells (the body's
 * dither, the eyes, the accessories, a computer's portrait) on one grid where a body is 16 cells wide, so every pixel
 * meets.
 *
 * The body is drawn once and each agent colors it with its five tones as CSS variables. What moves is the page's to
 * say, by class: `.blink` (open eyes) and an agent's own (`is`).
 */
import {
  COMPUTER_ART,
  COMPUTER_ROWS,
  type ComputerKind,
  type ComputerState,
  drawComputer,
} from "../computer/portrait.js";
import {
  ACCESSORIES,
  ACCESSORY_CHECK,
  ACCESSORY_PALETTE,
  type AgentColorName,
  bodyPath,
  bodyTones,
  type EyeStyle,
  eyeShapes,
  mixHex,
  type Pose,
  toneAt,
} from "./engine.js";

const SIDE = 16;
/** The scene's cells: width, height. An agent on its ground has its feet at 62 to 66. */
const [WIDTH, HEIGHT] = [88, 72];
/** An accessory's inks that turn lighter on a dark ground (`accessoryInk`): CSS variables, so the page's theme picks. */
const THEMED = "HJKkG";

const n = (v: number) => Number(v.toFixed(2)).toString();

/** Cells of one color as a stroke a cell thick: a move and a line a run, a third of the size of a rectangle each. */
function cells(at: Iterable<readonly [x: number, y: number]>): string {
  const rows = new Map<number, number[]>();
  for (const [x, y] of at) rows.set(y, [...(rows.get(y) ?? []), x]);
  let d = "";
  for (const [y, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
    const row = new Set(xs);
    let end: number | undefined;
    for (const x of [...row].sort((a, b) => a - b)) {
      if (row.has(x - 1)) continue;
      let run = 1;
      while (row.has(x + run)) run++;
      d += end === undefined ? `M${x} ${y + 0.5}h${run}` : `m${x - end} 0h${run}`;
      end = x + run;
    }
  }
  return d;
}

/** Rows of letters as one path a color (`ink`), their first cell at (x, y). */
function drawing(
  rows: readonly string[],
  x: number,
  y: number,
  ink: (letter: string, gx: number, gy: number) => string,
) {
  const byInk = new Map<string, [number, number][]>();
  rows.forEach((row, j) => {
    [...row].forEach((letter, i) => {
      if (letter === " " || letter === "0") return;
      const color = ink(letter, x + i, y + j);
      byInk.set(color, [...(byInk.get(color) ?? []), [x + i, y + j]]);
    });
  });
  return [...byInk].map(([color, at]) => `<path stroke="${color}" d="${cells(at)}"/>`).join("");
}

/** The body every agent of the crew uses: its outline, clipped cells and the tones 0..4 as `--t0`..`--t4`. */
function crewBody(): string {
  const tones: [number, number][][] = [[], [], [], [], []];
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) tones[toneAt(x, y, SIDE)]?.push([x, y]);
  const paths = tones.map((at, i) => (i === 2 ? "" : `<path stroke="var(--t${i})" d="${cells(at)}"/>`)).join("");
  return (
    `<defs><path id="o" d="${bodyPath(0, 0, SIDE)}"/><clipPath id="c"><use href="#o"/></clipPath>` +
    `<g id="b" clip-path="url(#c)"><use href="#o" fill="var(--t2)"/>${paths}</g></defs>`
  );
}

/** The eyes of `eyeShapes` as the engine's `drawEyes` paints them, for the kinds a crew makes. */
function eyes(style: EyeStyle | undefined, pose: Pose): string {
  const line = SIDE * 0.055;
  const all = eyeShapes(style, pose);
  const shapes = all.map((e) => {
    const [x, y, w, h] = [e.x * SIDE, e.y * SIDE, e.w * SIDE, e.h * SIDE];
    const arc = (from: number, sweep: 0 | 1) => {
      const r = w / 2 - line / 2;
      return `<path class="arc" d="M${n(x + line / 2)} ${n(from)}a${n(r)} ${n(h)} 0 0 ${sweep} ${n(2 * r)} 0"/>`;
    };
    if (e.kind === "arc") return arc(y + h, 1);
    if (e.kind === "cup") return arc(y, 0);
    if (e.kind === "lid") return `<path d="M${n(x)} ${n(y)}a${n(w / 2)} ${n(h)} 0 0 0 ${n(w)} 0z"/>`;
    if (e.kind === "ring")
      return `<ellipse class="arc" cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2 - line / 2)}" ry="${n(h / 2 - line / 2)}"/>`;
    if (e.kind !== "pill") throw new Error(`No ${e.kind} eyes in a crew`);
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(w, h) / 2)}"/>`;
  });
  return `<g class="eyes${all[0]?.kind === "pill" ? " blink" : ""}" fill="#fff">${shapes.join("")}</g>`;
}

export interface CrewAgent {
  /** Its body's left edge and its feet, in the scene's cells. */
  x: number;
  y: number;
  color: AgentColorName;
  eyes?: EyeStyle;
  accessory?: string;
  pose?: Pose;
  /** A class of its own, for the page to move it. */
  is?: string;
}

/** One agent standing at (x, y), turned as its pose says (the engine's block with depth), its shadow under it. */
export function crewAgent({ x, y, color, eyes: style, accessory, pose = {}, is }: CrewAgent): string {
  const tones = bodyTones(color) as [string, string, string, string, string];
  const [tx, ty] = pose.turn ?? [0, 0];
  const [ax, ay] = [tx * 0.62, ty * 0.42];
  const depth = SIDE * 0.3;
  const [w, h] = [Math.cos(ax), Math.cos(ay)];
  const [backX, backY] = [-Math.sin(ax) * depth, -Math.sin(ay) * depth];
  const [fx, fy] = [(SIDE * (1 - w) - backX) / 2, (SIDE * (1 - h) - backY) / 2];
  const box = (dx: number, dy: number) => {
    const scale = w === 1 && h === 1 ? "" : ` scale(${Number(w.toFixed(3))} ${Number(h.toFixed(3))})`;
    return dx || dy || scale ? ` transform="translate(${n(dx)} ${n(dy)})${scale}"` : "";
  };
  const slices = Math.hypot(backX, backY) > 0.2 ? Math.max(2, Math.round(Math.hypot(backX, backY) * 1.5)) : 0;
  let back = "";
  for (let k = slices; k >= 1; k--) {
    const fill = k === 1 ? tones[1] : k % 2 && slices > 3 ? tones[0] : mixHex(tones[0], tones[1], 0.35);
    back += `<use href="#o" fill="${fill}"${box(fx + (backX * k) / slices, fy + (backY * k) / slices)}/>`;
  }
  const worn = accessory ? ACCESSORIES[accessory as keyof typeof ACCESSORIES] : undefined;
  const wears = worn
    ? drawing(worn.rows, worn.ox, worn.oy, (letter, gx, gy) => {
        const pair = ACCESSORY_CHECK[letter];
        const ch = pair ? (pair[(gx + gy) & 1] ?? letter) : letter;
        const color = ch === "A" ? "#ff6b5e" : (ACCESSORY_PALETTE[ch] ?? "#000000");
        return THEMED.includes(ch) ? `var(--${ch},${color})` : color;
      })
    : "";
  const vars = tones.map((tone, i) => `--t${i}:${tone}`).join(";");
  return (
    `<g transform="translate(${x} ${y - SIDE})"><path stroke="#000" opacity=".14" d="M1 16.5h14"/>` +
    `<g${is ? ` class="${is}"` : ""} style="${vars}">${back}<g${box(fx, fy)}><use href="#b"/>${eyes(style, pose)}${wears}</g></g></g>`
  );
}

/** A pixel prop (rows of "1" and "0") in one color, its first cell at (x, y). */
export const crewProp = (rows: readonly string[], x: number, y: number, color: string, is: string) =>
  `<g class="${is}">${drawing(rows, x, y, () => color)}</g>`;

/** A computer's portrait (`drawComputer`; "linux" is the server's tower), its first column at x and its foot at y. */
export function crewComputer(kind: ComputerKind, x: number, y: number, state: ComputerState): string {
  const [first] = COMPUTER_ART[kind];
  const [top, count] = COMPUTER_ROWS[kind];
  // What is painted see-through over a cell stays a layer of its own over it.
  const [grid, over] = [new Map<string, string>(), new Map<string, string>()];
  const each = (x0: number, y0: number, w: number, h: number, set: (key: string) => void) => {
    for (let j = y0; j < y0 + h; j++) for (let i = x0; i < x0 + w; i++) set(`${i},${j}`);
  };
  const ctx = {
    fillStyle: "" as unknown,
    fillRect: (a: number, b: number, w: number, h: number) =>
      each(a, b, w, h, (key) => {
        const color = String(ctx.fillStyle);
        if (color.startsWith("rgba") && grid.has(key)) over.set(key, color);
        else if (grid.set(key, color)) over.delete(key);
      }),
    clearRect: (a: number, b: number, w: number, h: number) => each(a, b, w, h, (key) => void grid.delete(key)),
  };
  drawComputer(ctx, kind, state, { t: 0 });
  return [grid, over]
    .map((layer) => {
      const byColor = new Map<string, [number, number][]>();
      for (const [key, color] of layer) {
        const [i = 0, j = 0] = key.split(",").map(Number);
        byColor.set(color, [...(byColor.get(color) ?? []), [i - first + x, j - top - count + y]]);
      }
      return [...byColor].map(([color, at]) => `<path stroke="${color}" d="${cells(at)}"/>`).join("");
    })
    .join("");
}

/** The whole drawing, its pieces from the back to the front. Decorative: the page's words say what happened. */
export const crewScene = (...pieces: string[]) =>
  `<svg class="crew" viewBox="0 0 ${WIDTH} ${HEIGHT}" fill="none" aria-hidden="true">${crewBody()}${pieces.join("")}</svg>`;

/** The crew of the page shown while the server is away: at work round its tower. */
export const serverAwayCrew = () =>
  crewScene(
    crewComputer("linux", 32, 62, "paused"),
    crewAgent({
      x: 36,
      y: 20,
      color: "rose",
      eyes: "dots",
      accessory: "flower",
      pose: { turn: [0, 0.6], look: [0, 0.06] },
    }),
    crewAgent({ x: 7, y: 62, color: "indigo", accessory: "cap", pose: { writing: true, turn: [0.5, 0] }, is: "work" }),
    crewAgent({
      x: 66,
      y: 62,
      color: "amber",
      accessory: "antenna",
      pose: { turn: [-0.5, -0.5], look: [-0.06, -0.05] },
    }),
    crewAgent({ x: 23, y: 66, color: "sky", accessory: "headset", pose: { turn: [0.4, -0.4], look: [0.05, -0.05] } }),
    crewAgent({ x: 49, y: 66, color: "teal", accessory: "bow" }),
  );
