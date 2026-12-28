import type { IssueStatus } from "@agenteschat/client";
import { StyleSheet, View } from "react-native";
import { withAlpha } from "@/ui/palette";
import { useColors } from "../shared/hooks";

/** A square of the mark, the air between two of them, and the mark's side. */
const CELL = 6;
const AIR = 2;
export const STATE_MARK = 2 * CELL + AIR;

/** How many of its squares are full. A third one of a task being done is on its way. */
const FULL: Readonly<Record<IssueStatus, number>> = { todo: 0, in_progress: 2, in_review: 3, done: 4, canceled: 0 };
const CELLS = [0, 1, 2, 3] as const;

/**
 * How far a task is, in four pixels that fill as it goes: none to do, two being done, three in review, all of them done.
 * It stands beside the word that says it, so a screen reader hears nothing of it, and it never moves: what works there
 * is a face.
 */
export function StateMark({ status }: { status: IssueStatus }) {
  const c = useColors();
  const colorOf = (cell: number) =>
    cell < FULL[status] ? c.ok : status === "in_progress" && cell === 2 ? withAlpha(c.ok, 0.4) : withAlpha(c.ink, 0.1);
  return (
    <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {CELLS.map((cell) => (
        <View
          key={cell}
          style={[
            styles.cell,
            { left: (cell % 2) * (CELL + AIR), top: cell < 2 ? 0 : CELL + AIR, backgroundColor: colorOf(cell) },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { width: STATE_MARK, height: STATE_MARK },
  cell: { position: "absolute", width: CELL, height: CELL, borderRadius: 1.5 },
});
