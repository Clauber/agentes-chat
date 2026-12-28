import type { PickOption } from "./PickerSheet";

/** The rows a sheet shows without being scrolled, and how many of them stand over the chosen one where it is. */
const IN_SIGHT = 6;
const OVER = 2;

/** Where a list of `count` rows, `height` tall, begins so the chosen one (`at`) is in sight: at its top when it is. */
export const startOf = (at: number, count: number, height: number): number =>
  at < IN_SIGHT ? 0 : Math.round(((at - OVER) * height) / count);

/** Options in runs under their `section`'s header; one run with no header when none says one. */
export function sectionsOf(options: readonly PickOption[]): { key: string; title?: string; options: PickOption[] }[] {
  const out: { key: string; title?: string; options: PickOption[] }[] = [];
  for (const o of options) {
    const last = out.at(-1);
    if (last && (o.section === undefined || o.section === last.title)) last.options.push(o);
    else out.push({ key: o.section || o.key, ...(o.section ? { title: o.section } : {}), options: [o] });
  }
  return out;
}
