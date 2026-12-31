import { parsePatch } from "@agenteschat/client/lib/artifacts";
import type { DiffLine } from "@agenteschat/ui/diff";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { DiffView, GroupedHeader } from "@/ui";

/** A unified patch as the app's diff lines: its hunks run on (the view folds what stays the same). */
function patchLines(patch: string): DiffLine[] {
  return parsePatch(patch).flatMap((l) => (l.kind === "hunk" ? [] : [{ kind: l.kind, text: l.text }]));
}

/** One file's change under its path and its size, added lines green and removed ones red and struck. */
export const FilePatch = memo(function FilePatch({ path, patch }: { path: string; patch: string }) {
  const lines = useMemo(() => patchLines(patch), [patch]);
  const count = (kind: DiffLine["kind"]) => lines.filter((l) => l.kind === kind).length;
  return (
    <View>
      <GroupedHeader>{`${path}  +${count("add")} −${count("del")}`}</GroupedHeader>
      <DiffView lines={lines} />
    </View>
  );
});
