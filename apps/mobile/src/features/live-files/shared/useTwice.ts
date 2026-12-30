import { useCallback, useRef } from "react";

/** Two taps this close in time (ms) and place (points) are one double tap. */
const TWICE_MS = 300;
const TWICE_NEAR = 32;

/**
 * Tells of each tap whether it is the second of two quick ones at one place. `other`: it was for something there, so no
 * tap before or after it makes it one of two. The first one acts at once: it never waits to see whether another comes.
 */
export function useTwice(): (p: { x: number; y: number }, other: boolean) => boolean {
  const last = useRef<{ x: number; y: number; when: number } | null>(null);
  return useCallback(({ x, y }, other) => {
    const was = last.current;
    const when = Date.now();
    const twice = !other && was !== null && when - was.when < TWICE_MS && Math.hypot(x - was.x, y - was.y) < TWICE_NEAR;
    last.current = other || twice ? null : { x, y, when };
    return twice;
  }, []);
}
