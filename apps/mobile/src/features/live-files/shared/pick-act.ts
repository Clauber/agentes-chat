import type { IconName } from "@/ui";
import { pickOne } from "../../shared/PickerSheet";

/**
 * What may be done to a part of a live file, as a menu at the finger (ADR 0339): to ask the file's agent about it, by
 * its face, then the rest by their marks. Answers with what was picked, or null; with nothing that may be done there is
 * no menu.
 */
export async function pickAct<A extends string>({
  title,
  acts,
  words,
  icons,
  agentId,
}: {
  /** What it is done to. */
  title: string;
  /** Group by group. */
  acts: readonly (readonly A[])[];
  words: Readonly<Record<A, string>>;
  /** Every one but to ask has a mark. */
  icons: Readonly<Partial<Record<A, IconName>>>;
  agentId: string | undefined;
}): Promise<A | null> {
  if (acts.flat().length === 0) return null;
  const picked = await pickOne({
    acts: true,
    title,
    options: acts.flatMap((group, i) =>
      group.map((act) => {
        const name = icons[act];
        return {
          key: act,
          label: words[act],
          leading: name ? { kind: "icon", name } : agentId ? { kind: "agent", agentId } : undefined,
          destructive: act.startsWith("delete"),
          // Each group stands apart from the one before it, with no words over it.
          section: i > 0 && act === group[0] ? "" : undefined,
        };
      }),
    ),
  });
  return acts.flat().find((act) => act === picked) ?? null;
}
