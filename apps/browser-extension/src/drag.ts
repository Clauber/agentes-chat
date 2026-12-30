import type { Side } from "@agenteschat/adapters/browser-script";
import { focusOn } from "./dom";

/** What a hand does as it takes a thing from one place of a page to another, as the events it makes there. */

/** A place in the window, in its own pixels. */
export type Point = readonly [x: number, y: number];

/** The innermost element there, through the page's own components. `not`: what the extension itself draws. */
export function elementAt([x, y]: Point, not?: Element): HTMLElement | undefined {
  let el: Element | undefined;
  for (let root: DocumentOrShadowRoot | null | undefined = document; root; root = el?.shadowRoot) {
    const inner: Element | undefined = root.elementsFromPoint(x, y).find((one) => one !== not);
    if (!inner || inner === el) break;
    el = inner;
  }
  // The parts of a drawing hear a hand as any element does.
  return el as HTMLElement | undefined;
}

/** Its middle, or the middle of one of its edges, `inside` it by so much. */
export function pointOn(el: HTMLElement, side?: Side, inside = 0): Point {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  const [across, down] = [Math.min(inside, (right - left) / 2), Math.min(inside, (bottom - top) / 2)];
  if (side === "left") return [left + across, y];
  if (side === "right") return [right - across, y];
  if (side === "top") return [x, top + down];
  return side === "bottom" ? [x, bottom - down] : [x, y];
}

const DRAG_MS = 180;
/** In a tab nobody sees no frame is drawn, and this many moves are as good. */
const MOVES = 8;
const FRAME_MS = 40;
/** The page has drawn what it heard. Most take a thing further only as they draw. */
export const frame = () =>
  new Promise<void>((resolve) => {
    if (document.hidden) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      return port2.postMessage(0);
    }
    setTimeout(resolve, FRAME_MS);
    requestAnimationFrame(() => resolve());
  });

const mouse = ([x, y]: Point, [fromX, fromY]: Point = [x, y]) => ({
  ...{ bubbles: true, cancelable: true, composed: true, view: window },
  ...{ clientX: x, clientY: y, movementX: x - fromX, movementY: y - fromY },
});
/** The pointer's event and then the mouse's. False: the page keeps the browser from doing more with it. */
function fire(on: Element, type: "down" | "move" | "up", at: Point, from?: Point) {
  const init = { ...mouse(at, from), buttons: type === "up" ? 0 : 1 };
  const pointer = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "move" ? -1 : 0 };
  on.dispatchEvent(new PointerEvent(`pointer${type}`, { ...init, ...pointer }));
  return on.dispatchEvent(new MouseEvent(`mouse${type}`, { ...init, detail: type === "move" ? 0 : 1 }));
}

/** From one element onto another, as the pointer goes. */
function cross(from: Element | undefined, to: Element | undefined, at: Point) {
  if (from === to) return;
  for (const [kind, Made] of [["pointer", PointerEvent] as const, ["mouse", MouseEvent] as const]) {
    from?.dispatchEvent(new Made(`${kind}out`, { ...mouse(at), relatedTarget: to }));
    to?.dispatchEvent(new Made(`${kind}over`, { ...mouse(at), relatedTarget: from }));
  }
}

type Under = (at: Point) => HTMLElement | undefined;
/** The browser's own way with what a page calls draggable. None: the page keeps it for itself. */
function lift(source: HTMLElement, at: Point, under: Under) {
  const dataTransfer = new DataTransfer();
  const tell = (on: Element, type: string, at: Point, relatedTarget: Element | null = null) =>
    on.dispatchEvent(new DragEvent(type, { ...mouse(at), dataTransfer, relatedTarget }));
  if (!tell(source, "dragstart", at)) return;
  source.dispatchEvent(new PointerEvent("pointercancel", { ...mouse(at), pointerId: 1, pointerType: "mouse" }));
  let over: HTMLElement | undefined;
  let takes = false;
  const move = (to: Point) => {
    tell(source, "drag", to);
    const next = under(to);
    if (next !== over) {
      if (next) tell(next, "dragenter", to, over);
      if (over) tell(over, "dragleave", to, next);
    }
    over = next;
    takes = !!next && !tell(next, "dragover", to);
  };
  const drop = (to: Point) => {
    move(to);
    if (over) tell(over, takes ? "drop" : "dragleave", to);
    if (!takes) dataTransfer.dropEffect = "none";
    tell(source, "dragend", to);
    return takes;
  };
  return { move, drop };
}

/**
 * Pressed on `el`, moved a little at each frame and let go. `goes`: hears where it is. `clicks`: what is let go on what
 * it was pressed on is clicked, as a browser does. False: the page's own drag ended where nothing takes it.
 */
export async function drag(
  el: HTMLElement,
  {
    from,
    to,
    under,
    goes,
    clicks,
  }: { from: Point; to: Point; under: Under; goes: (at: Point) => void; clicks: boolean },
): Promise<boolean> {
  // The person's own mouse would take it elsewhere.
  const theirs = (event: Event) => {
    if (event.isTrusted) event.stopImmediatePropagation();
  };
  const moves = ["pointermove", "mousemove"];
  for (const type of moves) window.addEventListener(type, theirs, true);
  try {
    fire(under(from) ?? el, "move", from);
    const free = fire(el, "down", from);
    if (free) focusOn(el);
    const source = free ? el.closest<HTMLElement>('[draggable="true"]') : null;
    let native: ReturnType<typeof lift>;
    let lifted = !source;
    /** What a page that took the pointer listens on, whatever is under it, unless that is in there. */
    const own = (there?: HTMLElement) => (el.isConnected && !(there && el.contains(there)) ? el : undefined);
    const start = performance.now();
    let at = from;
    let over = under(from);
    for (let done = 0; done < 1; ) {
      await frame();
      done = Math.min(1, document.hidden ? done + 1 / MOVES : (performance.now() - start) / DRAG_MS);
      const eased = done * done * (3 - 2 * done);
      const next: Point = [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased];
      goes(next);
      if (!lifted && source) {
        native = lift(source, next, under);
        lifted = true;
      }
      if (native) native.move(next);
      else {
        const there = under(next);
        cross(over, there, next);
        over = there;
        if (there) fire(there, "move", next, at);
        const mine = own(there);
        if (mine) fire(mine, "move", next, there ? next : at);
      }
      at = next;
    }
    await frame();
    if (native) return native.drop(to);
    const there = under(to);
    if (there) fire(there, "up", to);
    // By the next frame a page that heard it anywhere has let go, and this one is only for those that listen here.
    if (there) await frame();
    const mine = own(there);
    if (mine) fire(mine, "up", to);
    let both: Element | null = el;
    while (both && !(there && both.contains(there))) both = both.parentElement;
    if (clicks && both?.isConnected)
      both.dispatchEvent(new PointerEvent("click", { ...mouse(to), detail: 1, pointerId: 1 }));
    return true;
  } finally {
    for (const type of moves) window.removeEventListener(type, theirs, true);
  }
}
