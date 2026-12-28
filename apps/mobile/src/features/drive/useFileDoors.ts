import type { Artifact } from "@agenteschat/client";
import { useMemo } from "react";
import { useOpenFile } from "../files/open";
import { useLatest } from "../shared/parts";
import type { FileDoors } from "./DriveRow";
import { driveRef } from "./logic";

/**
 * What a press and a hold do on each of these files: a press opens it as every file opens, a picture or a video among
 * the others of the list, to swipe through; a hold brings its menu (`menu`). The same object for good, so a memoized
 * row isn't drawn again for it.
 */
export function useFileDoors(files: readonly Artifact[], menu: (a: Artifact, open: () => void) => unknown): FileDoors {
  const openFile = useOpenFile();
  const open = useLatest((a: Artifact) => void openFile(driveRef(a), files.map(driveRef)));
  const hold = useLatest((a: Artifact) => void menu(a, () => open(a)));
  return useMemo(() => ({ open, hold }), [open, hold]);
}
