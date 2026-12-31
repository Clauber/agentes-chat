import { matchesWords } from "@agenteschat/ui/search";
import type { PickOption } from "./PickerSheet";

/** The rows a sheet shows without being scrolled, and how many of them stand over the chosen one where it is. */
const IN_SIGHT = 6;
const OVER = 2;

/** Where a list of `count` rows, `height` tall, begins so the chosen one (`at`) is in sight: at its top when it is. */
export const startOf = (at: number, count: number, height: number): number =>
  at < IN_SIGHT ? 0 : Math.round(((at - OVER) * height) / count);

/** A run of options, under its header when it has one. */
export interface PickGroup {
  key: string;
  title?: string;
  options: PickOption[];
}

/** Options in runs under their `section`'s header; one run with no header when none says one. */
export function sectionsOf(options: readonly PickOption[]): PickGroup[] {
  const out: PickGroup[] = [];
  for (const o of options) {
    const last = out.at(-1);
    if (last && (o.section === undefined || o.section === last.title)) last.options.push(o);
    else out.push({ key: o.section || o.key, ...(o.section ? { title: o.section } : {}), options: [o] });
  }
  return out;
}

/** In each group, the options picked before the others, both as they stood. */
export const pickedFirst = (groups: readonly PickGroup[], values: readonly string[]): PickGroup[] =>
  groups.map((g) => ({
    ...g,
    options: [...g.options.filter((o) => values.includes(o.key)), ...g.options.filter((o) => !values.includes(o.key))],
  }));

/** Every typed word, accents and case aside, in an option's name or its line, each still under its own header. */
export const groupsMatching = (groups: readonly PickGroup[], typed: string): PickGroup[] =>
  groups.flatMap((g) => {
    const options = g.options.filter((o) => matchesWords(`${o.label} ${o.sub ?? ""} ${o.keywords ?? ""}`, typed));
    return options.length > 0 ? [{ ...g, options }] : [];
  });
