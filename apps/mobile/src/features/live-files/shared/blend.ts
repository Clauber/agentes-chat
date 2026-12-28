import { hexRgb } from "@agenteschat/live";

/** `part` of a colour laid over another, as the one colour it reads as. */
export function blend(ground: string, over: string, part: number): string {
  const under = hexRgb(ground);
  const top = hexRgb(over);
  if (!under || !top) return ground;
  const mixed = under.map((v, i) => Math.round(v + ((top[i] ?? v) - v) * part));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
