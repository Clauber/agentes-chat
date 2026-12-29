import { clean, rendered, roots, SECRET } from "./dom";
import { elementAt, type Point } from "./drag";
import { filledIn, type Grid, gridOf, type Pixels, papersOf } from "./grid";

/**
 * What a page draws on a canvas has no controls: nothing but its pixels says what is there. Where they show a grid, each
 * cell has a name all the same, its column and row, and those that hold something are known (ADR 0341 §7).
 */

/** What was seen of one, the last time it was looked at. A cell is told as `5,3`. */
type Seen<By> = {
  at: number;
  took: number;
  size: string;
  grid?: Grid;
  papers: ReturnType<typeof papersOf>;
  filled: Set<string>;
  /** Those that should hold something and showed nothing, since when. */
  doubts: Map<string, number>;
  /** It was seen before, and nothing about it is in doubt. */
  sure: boolean;
  /** Who used each cell last, when, and whether it holds something since. `kept`: from which call of somebody else's. */
  used: Map<string, { by: By; at: number; full: boolean; kept?: string }>;
};
export type Drawing<By> = Seen<By> & { grid: Grid; el: HTMLCanvasElement; name: string; box: DOMRect };

const LEAST = { width: 120, height: 60, all: 8_000_000 };
/** Canvases that lie one over the other are one drawing. */
const NEAR = 3;
/** It is looked at again after this long, or after so many times what that takes. */
const LOOKS_MS = 400;
const LOOKS_SHARE = 20;
const FRESH_MS = 50;
/** What sounds or was just hit is drawn as an empty cell for a moment. After this long it is one. */
export const FLASH_MS = 150;

const CELL = /^\(?(\d{1,3})\s*,\s*(\d{1,3})\)?$/;
/** `5,3`: the fifth column from the left, and the third row from the top. */
export const cellIn = (words = ""): string | undefined => CELL.exec(words.trim())?.slice(1).map(Number).join(",");

const same = (a: DOMRect, b: DOMRect) =>
  [a.left - b.left, a.top - b.top, a.width - b.width, a.height - b.height].every((n) => Math.abs(n) <= NEAR);

/** Each drawing of the page: its canvases, the lowest first. */
function drawn(): HTMLCanvasElement[][] {
  const all: { box: DOMRect; layers: HTMLCanvasElement[] }[] = [];
  for (const el of roots().flatMap((root) => Array.from(root.querySelectorAll("canvas")))) {
    const box = el.getBoundingClientRect();
    if (box.width < LEAST.width || box.height < LEAST.height || box.width * box.height > LEAST.all) continue;
    if (!rendered(el) || el.closest(SECRET)) continue;
    const under = all.find((one) => same(one.box, box));
    if (under) under.layers.push(el);
    else all.push({ box, layers: [el] });
  }
  return all.map(({ layers }) => layers);
}

/** `instrument-canvas` and `pianoRoll` in words. Nothing of an id with more in it than words, as `layer2`. */
export const wordsOf = (id: string) =>
  /^[a-z]+(?:[-_ ][a-z]+)*$/i.test(id) ? id.replace(/(?<=[a-z])(?=[A-Z])|[-_]+/g, " ").toLowerCase() : "";
/** What the page calls it, or the part of the page that it is in. */
function called(layers: HTMLCanvasElement[]): string {
  const own = layers.map((el) => el.getAttribute("aria-label") || el.title || wordsOf(el.id)).find(Boolean);
  return clean(own || layers[0]?.closest("[aria-label]")?.getAttribute("aria-label")).slice(0, 60) || "drawing";
}

function backgroundOf(el: Element | null): string {
  for (let up = el; up; up = up.parentElement) {
    const colour = getComputedStyle(up).backgroundColor;
    if (!/^transparent$|[,/]\s*0\)$/.test(colour)) return colour;
  }
  return "white";
}

/** As it is seen. None: it holds a picture of another site's, which no script may look at. */
function pictureOf(layers: HTMLCanvasElement[], { left, top, width, height }: DOMRect): Pixels | undefined {
  const sheet = document.createElement("canvas");
  [sheet.width, sheet.height] = [Math.round(width), Math.round(height)];
  const pen = sheet.getContext("2d", { willReadFrequently: true });
  if (!pen) return;
  pen.fillStyle = backgroundOf(layers[0] ?? null);
  pen.fillRect(0, 0, sheet.width, sheet.height);
  try {
    for (const layer of layers) {
      const box = layer.getBoundingClientRect();
      pen.drawImage(layer, box.left - left, box.top - top, box.width, box.height);
    }
    return pen.getImageData(0, 0, sheet.width, sheet.height);
  } catch {
    return undefined;
  }
}

export class Drawings<By> {
  private known = new WeakMap<HTMLCanvasElement, Seen<By>>();

  /** Those of the page that show a grid. `fresh`: as they are now, and not as they were a moment ago. */
  all(fresh = false): Drawing<By>[] {
    const all = drawn().flatMap((layers) => {
      const [el] = layers;
      if (!el) return [];
      const [box, now] = [el.getBoundingClientRect(), performance.now()];
      const was = this.known.get(el);
      const age = fresh ? FRESH_MS : Math.max(LOOKS_MS, LOOKS_SHARE * (was?.took ?? 0));
      const size = [box.width, box.height, el.width, el.height].map(Math.round).join();
      const seen = was && was.size === size && now - was.at < age ? was : this.look(layers, box, size, now, was);
      this.known.set(el, seen);
      const { grid } = seen;
      return grid ? [{ ...seen, grid, el, name: called(layers), box }] : [];
    });
    const names = all.map(({ name }) => name);
    return all.map((one, i) => {
      const nth = names.slice(0, i + 1).filter((name) => name === one.name).length;
      return names.indexOf(one.name) === names.lastIndexOf(one.name) ? one : { ...one, name: `${one.name} ${nth}` };
    });
  }

  private look(layers: HTMLCanvasElement[], box: DOMRect, size: string, now: number, was?: Seen<By>): Seen<By> {
    const picture = pictureOf(layers, box);
    const old = was?.size === size ? was : undefined;
    // With most of it filled its lines aren't seen any more.
    const grid = (picture && gridOf(picture)) ?? old?.grid;
    const shape = ({ across, down }: Grid) => `${across.length},${down.length}`;
    const known = grid && old?.grid && shape(grid) === shape(old.grid) ? old : undefined;
    const papers = known?.papers ?? (picture && grid ? papersOf(picture) : []);
    const filled = new Set(picture && grid ? filledIn(picture, grid, papers).map(String) : []);
    const doubts = new Map<string, number>();
    const used = known?.used ?? new Map();
    for (const cell of known ? new Set([...known.filled, ...used.keys()]) : []) {
      if (!known || filled.has(cell) || !holds(known, cell)) continue;
      const since = known.doubts.get(cell) ?? now;
      if (now - since >= FLASH_MS) continue;
      doubts.set(cell, since);
      filled.add(cell);
    }
    const sure = !!known && !doubts.size;
    return { at: now, took: performance.now() - now, size, grid, papers, filled, doubts, sure, used };
  }

  /** The one that this is the name of. */
  called(name: string): Drawing<By> | undefined {
    const plain = (words: string) => clean(words).toLowerCase();
    const all = this.all();
    const [part, more] = all.filter((one) => plain(one.name).includes(plain(name)));
    return all.find((one) => plain(one.name) === plain(name)) ?? (more ? undefined : part);
  }
}

/** Whether a cell holds something, by the last look or by what was done to it since. */
export function holds<By>({ filled, used, at }: Seen<By>, cell: string): boolean {
  const last = used.get(cell);
  return last && last.at > at ? last.full : filled.has(cell);
}

/** The middle of a cell, in the window. None: it has no such cell. */
export function middleOf<By>({ el, grid: { across, down }, box: seen }: Drawing<By>, cell: string): Point | undefined {
  const [column = 0, row = 0] = cell.split(",").map(Number);
  const [left, right, top, bottom] = [across[column - 1], across[column], down[row - 1], down[row]];
  if (left === undefined || right === undefined || top === undefined || bottom === undefined) return;
  const box = el.getBoundingClientRect();
  return [
    box.left + ((left + right) / 2) * (box.width / seen.width),
    box.top + ((top + bottom) / 2) * (box.height / seen.height),
  ];
}

/** What hears a hand there: the drawing, or what a page lays over all of it for that. A dialog above it doesn't. */
export function hearsAt(el: HTMLCanvasElement, at: Point, not: Element): HTMLElement {
  const there = elementAt(at, not);
  const lies = there && (there.contains(el) || same(there.getBoundingClientRect(), el.getBoundingClientRect()));
  return lies ? there : el;
}
