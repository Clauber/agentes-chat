import { type Box, boundsOf, type CanvasView, wholeOf } from "@agenteschat/live/canvas";

/*
 * A canvas gone through one thing after another, as a screen reader does (ADR 0339): in rows, each from its start, a
 * section before what is in it, and what holds together as one. Pure.
 */

interface Placed {
  ids: string[];
  box: Box;
}

/** As one reads: whatever begins over the middle of a row's first thing is in that row. */
function inRows<P extends Placed>(things: readonly P[]): P[] {
  const down = [...things].sort((a, b) => a.box.y - b.box.y);
  const rows: P[][] = [];
  let ends = Number.NEGATIVE_INFINITY;
  for (const one of down) {
    const row = rows.at(-1);
    if (row && one.box.y < ends) row.push(one);
    else {
      rows.push([one]);
      ends = one.box.y + Math.max(1, one.box.h / 2);
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x));
}

/** What there is on a canvas in that order: the ids of each thing, or of all that holds together. */
export function readingOrder(view: CanvasView): string[][] {
  const { list, byId } = view;
  const seen = new Set<string>();
  /** What stands in each section, and, under "", in none. */
  const inside = new Map<string, Placed[]>();
  for (const { id, hidden } of list) {
    if (hidden || seen.has(id)) continue;
    const whole = wholeOf(id, view);
    for (const one of whole) seen.add(one);
    const pieces = inRows(
      whole.flatMap((one) => {
        const box = boundsOf([one], byId);
        return box ? [{ ids: [one], box }] : [];
      }),
    );
    const ids = pieces.flatMap((piece) => piece.ids);
    const box = boundsOf(ids, byId);
    if (!box) continue;
    const section = byId.get(ids.map((one) => byId.get(one)?.parent).find((on) => on && !ids.includes(on)) ?? "");
    const on = section && !section.hidden ? section.id : "";
    const there = inside.get(on);
    if (there) there.push({ ids, box });
    else inside.set(on, [{ ids, box }]);
  }
  const goes = (section: string): string[][] =>
    inRows(inside.get(section) ?? []).flatMap(({ ids }) => [ids, ...ids.flatMap((id) => goes(id))]);
  return goes("");
}

/** What comes after what is chosen, or before it. A piece of what holds together goes to its others first. */
export function nextInOrder(order: readonly string[][], chosen: readonly string[], by: 1 | -1): string[] | null {
  const [first = ""] = chosen;
  const at = order.findIndex((ids) => ids.includes(first));
  if (at < 0) return order.at(by > 0 ? 0 : -1) ?? null;
  const whole = order[at] ?? [];
  const piece = chosen.length === 1 && whole.length > 1 ? whole[whole.indexOf(first) + by] : undefined;
  return piece ? [piece] : (order[at + by] ?? null);
}
