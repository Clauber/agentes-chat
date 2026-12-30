import type { ArtifactDetail, ArtifactDiffFile } from "@agenteschat/client";
import { SCREEN_X } from "@/ui";
import { FilePatch } from "../../coding/FilePatch";
import { PaperList } from "../../shared/PaperList";
import { useFilePage } from "./useFilePage";

const NONE: ArtifactDiffFile[] = [];

/** A change of code, file by file. */
export function DiffFile({ detail }: { detail: ArtifactDetail }) {
  const [page] = useFilePage(detail);
  return (
    <PaperList
      {...page}
      side={SCREEN_X}
      data={detail.content.kind === "diff" ? detail.content.files : NONE}
      // One path may come twice, a change after another.
      keyExtractor={(file, i) => `${i}:${file.path}`}
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      windowSize={5}
      renderItem={({ item }) => <FilePatch path={item.path} patch={item.patch} />}
    />
  );
}
