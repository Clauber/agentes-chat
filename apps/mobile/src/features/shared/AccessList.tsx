import type { ReactNode } from "react";
import { GroupedHeader, GroupedList, GroupedRow, type IconName } from "@/ui";
import { pickOne } from "./PickerSheet";

export interface AccessListRow<L extends string = string> {
  key: string;
  icon: IconName;
  /** Drawn in the icon's place: a cargo's mark. */
  leading?: ReactNode;
  label: string;
  hint?: string;
  level: L;
  /** The levels this row may have, in order: a tap lists them, the current one checked. */
  levels: L[];
  onChange: (level: L) => void;
  /** Words on the right instead of the level's name ("Adicionar"): a tap gives the level after its own at once. */
  action?: string;
}

/**
 * Who has access to something, the phone's `AccessDialog`: a row per person, role or agent with its level on the right.
 * It knows nothing of what it guards: the caller gives the rows and their levels.
 */
export function AccessList<L extends string>({
  title,
  rows,
  levelName,
}: {
  title?: string;
  rows: AccessListRow<L>[];
  levelName: (level: L) => string;
}) {
  if (rows.length === 0) return null;
  const choose = (r: AccessListRow<L>) =>
    void pickOne({
      title: r.label,
      value: r.level,
      options: r.levels.map((l) => ({ key: l, label: levelName(l) })),
    }).then((key) => {
      const level = r.levels.find((l) => l === key);
      if (level !== undefined && level !== r.level) r.onChange(level);
    });
  return (
    <>
      {title ? <GroupedHeader>{title}</GroupedHeader> : null}
      <GroupedList>
        {rows.map((r) => {
          const next = r.levels[(r.levels.indexOf(r.level) + 1) % r.levels.length];
          const picks = !r.action && r.levels.length > 1;
          return (
            <GroupedRow
              key={r.key}
              {...(r.leading ? { leading: r.leading } : { icon: r.icon })}
              label={r.label}
              {...(r.hint ? { sub: r.hint } : {})}
              value={r.action ?? levelName(r.level)}
              menu={picks}
              {...(picks
                ? { onPress: () => choose(r) }
                : r.action && next !== undefined
                  ? { onPress: () => r.onChange(next) }
                  : {})}
            />
          );
        })}
      </GroupedList>
    </>
  );
}
