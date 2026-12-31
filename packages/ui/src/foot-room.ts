import { useSyncExternalStore } from "react";

/** What stands at the window's foot (a message box, a bar of actions), and how far up from it each reaches, in px: 0
 *  while nothing of it shows. */
const held = new Map<HTMLElement, number>();
const listeners = new Set<() => void>();
/** A box that grows in a glide (the line at work over a message box) is read once, when it rests. */
const REST_MS = 120;

/** By its layout, so a pane still sliding in counts where it lands. Its sides are less its padding: a message box's is
 *  the air around it. */
function reach(el: HTMLElement) {
  let top = 0;
  let left = 0;
  for (let at: Element | null = el; at instanceof HTMLElement; at = at.offsetParent) {
    top += at.offsetTop;
    left += at.offsetLeft;
  }
  const { paddingLeft, paddingRight } = getComputedStyle(el);
  return {
    up: el.offsetHeight ? Math.max(0, window.innerHeight - top) : 0,
    left: left + (Number.parseFloat(paddingLeft) || 0),
    right: left + el.offsetWidth - (Number.parseFloat(paddingRight) || 0),
  };
}

function tellAll() {
  for (const tell of listeners) tell();
}

/** A `ref` for what stands at the window's foot: what floats in its corners (the notices, a call's small window) keeps
 *  above it while it is mounted. */
export function holdFoot(el: HTMLElement | null) {
  // A call's own window (popped out) has a foot of its own.
  if (!el || el.ownerDocument !== document) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = () => {
    held.set(el, reach(el).up);
    tellAll();
  };
  const ro = new ResizeObserver(() => {
    clearTimeout(timer);
    if (held.has(el)) timer = setTimeout(read, REST_MS);
    else read();
  });
  ro.observe(el);
  // Its column too: a keyboard or a resized window moves the box without changing its size.
  if (el.parentElement) ro.observe(el.parentElement);
  return () => {
    clearTimeout(timer);
    ro.disconnect();
    held.delete(el);
    tellAll();
  };
}

/**
 * How far up from the window's foot what stands there reaches, in px, between two of its sides (all of it, with none
 * given); 0 with nothing there. The topmost one's: a thread's message box over the conversation's behind it, which
 * comes earlier in the page. The sides are read as asked: kept, they would be the old ones while the window resizes.
 */
export function footRoom(from = Number.NEGATIVE_INFINITY, to = Number.POSITIVE_INFINITY) {
  let top: HTMLElement | null = null;
  for (const [el, up] of held) {
    if (!up || (top && !(top.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))) continue;
    const { left, right } = reach(el);
    if (left < to && right > from) top = el;
  }
  return (top && held.get(top)) ?? 0;
}

/** `footRoom`, read again as it changes. */
export const useFootRoom = (from?: number, to?: number) =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => footRoom(from, to),
    () => 0,
  );
