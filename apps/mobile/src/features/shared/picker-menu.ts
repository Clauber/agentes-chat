import type { FingerMenuRow } from "@/ui";
import type { PickAsk, PickLeading } from "./PickerSheet";
import { sectionsOf } from "./picker-sections";

/** The most rows a menu holds, and the most letters of a line it shows whole; past them the choice takes a sheet. */
const MOST = 8;
const LONGEST = 44;

/** What leads a row of a menu, as the system's menu can draw it. */
type Lead = Pick<FingerMenuRow, "icon" | "lead" | "image">;

/**
 * The rows of the menu a choice opens as at the finger, or null when it takes the app's sheet: a question of its own, a
 * line to read first, a search, a switch, a tree, facts at the rows' ends, a sentence under one, people or logos.
 */
export function menuOf(
  { options, value, question, note, search, toggle }: PickAsk,
  leadOf: (leading: PickLeading | undefined) => Lead | null,
): FingerMenuRow[] | null {
  if (question || note || search || toggle || options.length === 0 || options.length > MOST) return null;
  const rows: FingerMenuRow[] = [];
  for (const { title, options: group } of sectionsOf(options)) {
    for (const [i, o] of group.entries()) {
      const lead = leadOf(o.leading);
      if (!lead || o.depth || o.value || o.label.length > LONGEST || (o.sub?.length ?? 0) > LONGEST) return null;
      rows.push({
        ...lead,
        key: o.key,
        label: o.label,
        sub: o.sub,
        checked: value == null ? undefined : o.key === value,
        destructive: o.destructive,
        disabled: o.disabled,
        starts: i === 0,
        heading: i === 0 ? title : undefined,
      });
    }
  }
  return rows;
}
