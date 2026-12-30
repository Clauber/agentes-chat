import { calloutOf } from "./markdown";

/**
 * A wiki page's own word that it, or one part of it, is no longer what holds: an Obsidian callout, so it goes wherever
 * the text goes (its history, an export, its file in Git) and any app that knows none of this still shows a quote.
 *
 *     > [!replaced] Delivery time
 *     > [[Minutes of December 12]] · 2026-12-28 · Ana Lima
 */
export interface Replaced {
  /** The part another page settles now, as whoever confirmed it named it. "" = the whole page. */
  part: string;
  /** The page that holds, as its link names it. */
  target: string;
  /** What the link shows. */
  title: string;
  /** `YYYY-MM-DD`. */
  on: string | null;
  confirmedBy: string | null;
}

const KIND = "replaced";
const HOLDS = /^\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\](?: · (\d{4}-\d\d-\d\d))?(?: · (.+))?$/;

/** What a quote's lines (without their `>`) say was replaced, or null when they are any other quote. */
export function replacedOf(lines: readonly string[]): Replaced | null {
  const callout = calloutOf((lines[0] ?? "").trim());
  if (callout?.kind !== KIND) return null;
  const said = HOLDS.exec(lines.slice(1).join(" ").trim());
  const target = said?.[1]?.trim();
  if (!target) return null;
  return {
    part: callout.title,
    target,
    title: said?.[2]?.trim() || (target.split("/").pop()?.trim() ?? target),
    on: said?.[3] ?? null,
    confirmedBy: said?.[4]?.trim() || null,
  };
}

/** The callout that says it. */
export const replacedCallout = ({ part, target, title, on, confirmedBy }: Replaced) =>
  [
    `> [!${KIND}]${part ? ` ${part}` : ""}`,
    `> ${[`[[${title && title !== target ? `${target}|${title}` : target}]]`, on, confirmedBy].filter(Boolean).join(" · ")}`,
  ].join("\n");

const FENCE = /^\s*(```|~~~)/;

/** Every one in a page's text, each with its lines (`[first, end)`). Code is only text. */
export function replacedIn(body: string): (Replaced & { lines: [number, number] })[] {
  if (!body.includes(`[!${KIND}]`)) return [];
  const lines = body.split("\n");
  const found: (Replaced & { lines: [number, number] })[] = [];
  let code = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i] ?? "")) code = !code;
    if (code || !lines[i]?.startsWith(">")) continue;
    let end = i;
    while (lines[end]?.startsWith(">")) end++;
    const one = replacedOf(lines.slice(i, end).map((line) => line.replace(/^>\s?/, "")));
    if (one) found.push({ ...one, lines: [i, end] });
    i = end - 1;
  }
  return found;
}
