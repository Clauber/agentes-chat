import { prefersReducedMotion } from "@agenteschat/ui";
import { useCallback, useLayoutEffect, useRef } from "react";

const SLIDE_MS = 220;
const EASE = "cubic-bezier(.2,.8,.2,1)";

interface Place {
  x: number;
  y: number;
  width: number;
}

/** Where each block sits in the layout, whatever slide it is in the middle of. */
const placesOf = (root: HTMLElement) =>
  new Map(
    [...root.querySelectorAll<HTMLElement>(":scope > [data-part]")].map((el): [HTMLElement, Place] => [
      el,
      { x: el.offsetLeft - root.offsetLeft, y: el.offsetTop - root.offsetTop, width: el.offsetWidth },
    ]),
  );

/**
 * Slides a page's blocks (each `[data-part]` in the element that takes the ref) to their new places when `layout`
 * changes: the person hid one or moved it, or one has something to show now. They move and never stretch, words and
 * all; one that takes another width fades in where it is. One that comes in is the page's own CSS, which the element's
 * `data-settled` tells from the first ones: it comes a frame after them.
 */
export function useSlide(layout: string) {
  const box = useRef<HTMLElement | null>(null);
  const seen = useRef({ layout, places: new Map<HTMLElement, Place>() });

  // On every render: what a block holds changes its height, and with it where the ones under it slide from.
  useLayoutEffect(() => {
    if (!box.current) return;
    const { layout: was, places: from } = seen.current;
    const places = placesOf(box.current);
    seen.current = { layout, places };
    if (was === layout || prefersReducedMotion()) return;
    for (const [el, to] of places) {
      const at = from.get(el);
      if (!at || typeof el.animate !== "function") continue;
      const timing = { duration: SLIDE_MS, easing: EASE };
      if (at.width !== to.width) el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      // Added to the slide it may be in, so a second change goes on from where it is.
      else if (at.x !== to.x || at.y !== to.y)
        el.animate([{ transform: `translate(${at.x - to.x}px, ${at.y - to.y}px)` }, { transform: "none" }], {
          ...timing,
          composite: "add",
        });
    }
  });

  return useCallback((el: HTMLElement | null) => {
    box.current = el;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      el.dataset.settled = "";
    });
    // The window, or a block by itself, took another size.
    const size =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            seen.current.places = placesOf(el);
          });
    size?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      size?.disconnect();
      box.current = null;
    };
  }, []);
}
