import type { OS } from "@/ui/type-scale";

/**
 * The scale (points a unit) at which words of this size are laid out to be drawn at `k`. Android takes a letter's size
 * in whole pixels alone, rounded up: laid out at the size they are drawn at, words would be wider the smaller they are,
 * and their lines would end at other words at each zoom. There they are laid out at no less than the drawing's own
 * size, at a whole number of pixels, and drawn smaller. An iPhone takes any size.
 */
export function wordsAt(size: number, k: number, os: OS, density: number): number {
  if (os !== "android") return k;
  const pixels = Math.ceil(size * Math.max(1, k) * density - 0.02);
  // A hair under, so that it is rounded up to that number whatever is lost of it on its way.
  return (pixels - 0.01) / (size * density);
}
