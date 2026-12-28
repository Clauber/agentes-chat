import {
  AGENT_ARROW,
  CURSOR_MARKS,
  type CursorSpot,
  cursorTagFlips,
  cursorTagLifts,
  glidePoint,
  glideStart,
  pixelCells,
} from "@agenteschat/client";
import { actionTone } from "@agenteschat/ui/agent/engine";
import style from "../../web/src/components/browser/agent-cursor.css?inline";
import type { Point } from "./drag";

export type Gesture = "click" | "type" | "read" | "up" | "down" | "wait";
/** What it goes to: a control, or a point of the window. */
export type Goal = HTMLElement | Point;
const isPoint = (goal: Goal): goal is Point => Array.isArray(goal);
const MARKS: Partial<Record<Gesture, keyof typeof CURSOR_MARKS>> = {
  type: "caret",
  up: "scroll",
  down: "scroll",
  wait: "spin",
};
/**
 * After it acted: its gesture is over, then it stays in full sight for as long as an agent thinks between two calls, so
 * whoever works here is seen at work, and then it rests, quiet, before it leaves.
 */
const OVER_MS = 900;
const WORKS_MS = 8_000;
const REST_MS = 14_000;
/** On its way to act: a hand's pace for one step alone, quicker with more waiting behind it, as down a row of buttons. */
const pace = (distance: number, behind: number) =>
  Math.max(24, Math.min(210, 70 + distance * 420) * (behind > 6 ? 0.35 : behind ? 0.6 : 1));
/** What its way is drawn with: straight lines between this many points of the curve. */
const POINTS = 10;
const SKIM = { most: 5, move: 620, stop: 380 };
/** From one key of an instrument to the next a hand goes in an arc, higher the more time it has. */
const LEAP = { least: 12, more: 26, each: 0.08 };
const BOB = { height: 7, ms: 220 };
const SAID = { ms: 5_000, most: 64 };
/** One line beside a cursor. */
const short = (text: string) =>
  text.length > SAID.most ? `${text.slice(0, SAID.most).replace(/[\s,.;:]+\S*$/, "")}…` : text;

/**
 * The web app's cursor, drawn in the same closed shadow tree as the takeover button. The action happens as it lands:
 * what a person sees is what is being done, and nothing waits for a drawing nobody sees. `place`: this agent's among
 * those on the page, so two of them never start on the same spot.
 */
export function pageCursor(root: ShadowRoot, name: string, face: HTMLCanvasElement, color: string, place = 0) {
  const css = new CSSStyleSheet();
  css.replaceSync(style);
  root.adoptedStyleSheets = [css];
  const layer = document.createElement("span");
  layer.className = "brw-cur-layer";
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = `position:fixed;inset:0;pointer-events:none;--cursor:${actionTone(color)};--site-paper:white;--text-xs:12px;--space-1:4px;font-family:system-ui,sans-serif;direction:ltr`;
  const pointer = document.createElement("span");
  pointer.className = "brw-cur";
  pointer.style.cssText = "left:0;top:0;will-change:transform";
  const who = document.createElement("span");
  who.className = "brw-cur__who";
  const portrait = document.createElement("span");
  portrait.className = "brw-cur__face";
  const small = document.createElement("canvas");
  small.width = small.height = face.width;
  small.getContext("2d")?.drawImage(face, 0, 0);
  small.className = "brw-cur__look";
  portrait.append(small);
  const label = document.createElement("b");
  label.textContent = name;
  who.append(portrait, label);
  const pixels = (rows: readonly string[]) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(rows[0]?.length || 0));
    svg.setAttribute("height", String(rows.length));
    svg.setAttribute("shape-rendering", "crispEdges");
    for (const { x, y, kind } of pixelCells(rows)) {
      const cell = document.createElementNS(svg.namespaceURI, "rect");
      cell.setAttribute("x", String(x));
      cell.setAttribute("y", String(y));
      cell.setAttribute("width", "1.02");
      cell.setAttribute("height", "1.02");
      cell.setAttribute("class", `brw-cur__${kind}`);
      svg.append(cell);
    }
    return svg;
  };
  const arrow = pixels(AGENT_ARROW);
  arrow.classList.add("brw-cur__arrow");
  const mark = document.createElement("span");
  pointer.append(arrow, mark, who);
  /** Around the field it writes in. */
  const outline = document.createElement("span");
  outline.style.cssText =
    "position:absolute;left:0;top:0;border:2px solid var(--cursor);border-radius:10px;box-sizing:border-box;opacity:0;transition:opacity .2s";
  layer.append(outline, pointer);
  root.append(layer);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const home = { x: 0.86 - (place % 3) * 0.09, y: 0.3 + (place % 5) * 0.12 };
  let previous: CursorSpot | null = null;
  let timer = 0;
  let words = 0;
  /** How much room its words take beside it: more than its name, for which the web app's rule is. */
  let wide = 0;
  /** Counts what it was told to do: the last one is what it does. */
  let turn = 0;
  /** Ends the way it is on: there, or given up for another one. */
  let arrive: ((there: boolean) => void) | undefined;
  /** It plays an instrument: nothing takes it from there but what its agent does itself. */
  let plays = false;
  const stop = () => {
    turn++;
    arrive?.(false);
    clearTimeout(timer);
  };
  const clear = () => {
    stop();
    outline.style.opacity = "0";
    layer.style.display = "none";
  };
  clear();

  /** On the element or at the point, or at the edge of the window nearest to it. */
  function spotOf(goal: Goal): CursorSpot | null {
    let [x, y]: Point = [0, 0];
    if (isPoint(goal)) [x, y] = goal;
    else {
      const { left, top, width, height } = goal.getBoundingClientRect();
      if (!goal.isConnected || !width || !height) return null;
      [x, y] = [left + Math.min(width * 0.78, width - 8), top + height * 0.68];
    }
    return {
      x: Math.min(innerWidth - 12, Math.max(2, x)) / Math.max(1, innerWidth),
      y: Math.min(innerHeight - 18, Math.max(2, y)) / Math.max(1, innerHeight),
    };
  }
  const pixel = (spot: CursorSpot) => [Math.round(spot.x * innerWidth), Math.round(spot.y * innerHeight)] as const;
  const shift = (spot: CursorSpot) => {
    const [x, y] = pixel(spot);
    return `translate(${x}px,${y}px)`;
  };
  function put(spot: CursorSpot) {
    previous = spot;
    const [x, y] = pixel(spot);
    pointer.style.transform = shift(spot);
    pointer.classList.toggle("is-flip", cursorTagFlips(x, innerWidth) || (x > wide && x + wide > innerWidth));
    pointer.classList.toggle("is-lift", cursorTagLifts(y, innerHeight));
    return [x, y] as const;
  }
  /**
   * Resolves once it is there: true when it took time, in which the page may have moved on. The browser draws the way by
   * itself and whoever acts there waits for no frame: a page at work draws few, and a window behind others none.
   * `leap`: how high it goes on its way, in pixels.
   */
  function go(target: Goal | null, end: CursorSpot, ms: number, leap?: number): Promise<boolean> {
    const from = glideStart(previous, end);
    if (ms <= 0) {
      put(end);
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const start = performance.now();
      const at = (progress: number) => {
        if (leap === undefined) return glidePoint(from, end, progress, innerHeight / Math.max(1, innerWidth));
        const [far, up] = [progress * progress * (3 - 2 * progress), 4 * leap * progress * (1 - progress)];
        return {
          x: from.x + (end.x - from.x) * far,
          y: from.y + (end.y - from.y) * far - up / Math.max(1, innerHeight),
        };
      };
      const points = Array.from({ length: POINTS + 1 }, (_, i) => ({ transform: shift(at(i / POINTS)) }));
      const way = pointer.animate(points, { duration: ms, fill: "forwards" });
      arrive = (there) => {
        arrive = undefined;
        clearTimeout(timer);
        put(there ? ((target && spotOf(target)) ?? end) : at(Math.min(1, (performance.now() - start) / ms)));
        way.cancel();
        resolve(true);
      };
      timer = window.setTimeout(() => arrive?.(true), ms);
    });
  }
  const far = (end: CursorSpot) => {
    const from = glideStart(previous, end);
    return Math.hypot(end.x - from.x, ((end.y - from.y) * innerHeight) / Math.max(1, innerWidth));
  };
  const drawn = () => !reduced.matches && !document.hidden;

  function show(gesture: Gesture) {
    const icon = MARKS[gesture];
    mark.className = icon ? `brw-cur__mark is-${icon}` : "";
    mark.replaceChildren(...(icon ? [pixels(CURSOR_MARKS[icon])] : []));
    mark.style.rotate = gesture === "up" ? "180deg" : "";
    pointer.classList.remove("is-idle", "is-press");
    layer.style.display = "block";
  }
  function rest(ms = OVER_MS) {
    if (plays) return;
    clearTimeout(timer);
    const quiet = () => {
      pointer.classList.add("is-idle");
      timer = window.setTimeout(clear, REST_MS);
    };
    timer = window.setTimeout(() => {
      outline.style.opacity = "0";
      mark.replaceChildren();
      timer = window.setTimeout(quiet, WORKS_MS);
    }, ms);
  }
  /** A click, or fingers on so many keys: a ring at each. */
  function presses(points: (readonly [x: number, y: number])[]) {
    if (!drawn()) return;
    for (const [x, y] of points) {
      const ring = document.createElement("span");
      ring.className = "brw-cur-ring";
      ring.style.left = `${x}px`;
      ring.style.top = `${y}px`;
      layer.append(ring);
      setTimeout(() => ring.remove(), 600);
    }
    pointer.classList.add("is-press");
    setTimeout(() => pointer.classList.remove("is-press"), 130);
  }
  /** On its way to where the agent acts next, with `behind` steps waiting after this one. */
  async function travel(target: Goal | null, gesture: Gesture, behind = 0): Promise<boolean> {
    stop();
    const mine = turn;
    show(gesture);
    outline.style.opacity = "0";
    const end = (target && spotOf(target)) ?? previous ?? home;
    const distance = far(end);
    const took = await go(target, end, drawn() && distance > 0.004 ? pace(distance, behind) : 0);
    // Given up for another way, which has the cursor and its clock now.
    if (turn !== mine) return took;
    if (gesture === "click") presses([put(previous ?? end)]);
    if (gesture === "type" && target && !isPoint(target)) {
      const box = target.getBoundingClientRect();
      outline.style.width = `${box.width + 8}px`;
      outline.style.height = `${box.height + 8}px`;
      outline.style.transform = `translate(${box.left - 4}px,${box.top - 4}px)`;
      outline.style.opacity = box.width && box.height ? "1" : "0";
    }
    rest();
    return took;
  }
  /** Where a drag has taken it. */
  function carry(at: Point) {
    const spot = spotOf(at);
    if (spot) put(spot);
  }
  /** Stays on a control until the person decided, or where it is until its colleagues are there. */
  async function hold(target: Goal | null, gesture: Gesture) {
    if (plays) return;
    const way = travel(target, gesture);
    const mine = turn;
    await way;
    // Even if the worker is interrupted, neither owns the page indefinitely.
    if (turn === mine) rest(600_000);
  }
  /** While its agent reads what it was just given of the page, it goes over it. */
  async function skim(targets: HTMLElement[]) {
    if (plays) return;
    if (!drawn()) return rest();
    stop();
    // What it did before is over, a wait too, whether or not there is anything new to go over.
    if (layer.style.display !== "none") show("read");
    const mine = turn;
    for (const target of targets.slice(0, SKIM.most)) {
      const end = spotOf(target);
      if (!end) continue;
      show("read");
      await go(target, end, far(end) > 0.004 ? SKIM.move : 0);
      if (turn === mine) await new Promise((resolve) => setTimeout(resolve, SKIM.stop));
      if (turn !== mine) return;
    }
    rest();
  }
  /** To the next keys it plays, to land on them in so many milliseconds: in their middle, or on the nearer of two. */
  function leap(keys: Point[], ms: number) {
    const was = (previous?.x ?? 0) * innerWidth;
    const [low, high] = keys.length === 2 ? keys : [];
    const lower = low && high && Math.abs(low[0] - was) < Math.abs(high[0] - was);
    const to = lower ? low : keys[keys.length >> 1];
    const end = to && spotOf(to);
    if (!end) return;
    stop();
    plays = true;
    outline.style.opacity = "0";
    if (mark.childElementCount || layer.style.display === "none" || pointer.classList.contains("is-idle"))
      show("click");
    void go(to, end, drawn() ? ms : 0, LEAP.least + Math.min(LEAP.more, ms * LEAP.each));
  }
  /** It counts a beat with the others, where it is. */
  function bob() {
    if (!drawn()) return;
    const up = `0 ${-BOB.height}px`;
    pointer.animate({ translate: ["0 0", up, "0 0"] }, { duration: BOB.ms, easing: "ease-out" });
  }
  /** It played its last note. */
  function played() {
    plays = false;
    rest();
  }
  /** Its own words for the others and for whoever watches, in place of its name for a moment. */
  function say(text: string) {
    clearTimeout(words);
    label.textContent = short(text);
    label.className = "is-words";
    words = window.setTimeout(() => {
      label.textContent = name;
      label.className = "";
      wide = 0;
    }, SAID.ms);
    if (layer.style.display === "none") void travel(null, "read");
    wide = who.offsetWidth + 14;
    if (previous) put(previous);
  }
  /** Out of a picture of the page, and back where it was. */
  const veil = (on: boolean) => {
    layer.style.visibility = on ? "hidden" : "";
  };
  const remove = () => {
    clearTimeout(words);
    clear();
    layer.remove();
  };
  return { travel, carry, hold, skim, leap, presses, bob, played, say, veil, clear, remove };
}
