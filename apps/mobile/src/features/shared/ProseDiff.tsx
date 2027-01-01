import { tableFill } from "@agenteschat/client/lib/markdown";
import { blockTexts, type DiffLine, diffBlocks, diffProse } from "@agenteschat/ui/diff";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DiffView } from "@/ui";
import { blocksOf } from "../chat/logic";
import { MessageText } from "../chat/MessageText";

/**
 * A change to words people read, as the web draws it: Markdown blocks, what came in on green and what went on red, and a
 * long stretch nothing touched folded to the lines beside each change.
 */
export function ProseDiff({ lines }: { lines: DiffLine[] }) {
  const { t } = useTranslation();
  // The blocks are one text in parts: their tables share what they may fill in.
  const fill = useMemo(() => tableFill(blockTexts(diffBlocks(lines)), blocksOf), [lines]);
  return (
    <DiffView
      prose
      lines={lines}
      render={(text, kind) => <MessageText body={text} small muted={kind === "del"} selectable={false} fill={fill} />}
      folded={(count) => t("proposals.sameLines", { count })}
    />
  );
}

/** The whole text as it reads, with what a change takes out and puts in marked where it happens. */
export function MarkedProse({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffProse(before, after), [before, after]);
  const fill = useMemo(() => tableFill(blockTexts(diffBlocks(lines, 1, Number.POSITIVE_INFINITY)), blocksOf), [lines]);
  return (
    <DiffView lines={lines} render={(text, kind) => <MessageText body={text} muted={kind === "del"} fill={fill} />} />
  );
}
