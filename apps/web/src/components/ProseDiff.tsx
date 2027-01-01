import { tableFill } from "@agenteschat/client/lib/markdown";
import { Diff, type DiffLine, diffBlocks, diffProse } from "@agenteschat/ui";
import { blockTexts } from "@agenteschat/ui/diff";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Markdown, parsedMarkdown } from "@/lib/markdown";

/**
 * A change to words in Markdown (an agent's instructions, the workspace's context), as GitHub shows a rendered one:
 * each run of lines drawn as the Instructions tab draws them, added on green, removed on red, long unchanged runs
 * folded to the line beside each change.
 */
export function ProseDiff({ lines, label }: { lines: DiffLine[]; label: string }) {
  const { t } = useTranslation();
  // The blocks are one text in parts: their tables share what they may fill in.
  const fill = useMemo(() => tableFill(blockTexts(diffBlocks(lines)), (text) => parsedMarkdown(text, true)), [lines]);
  return (
    <Diff
      aria-label={label}
      addedLabel={t("proposals.added")}
      removedLabel={t("proposals.removed")}
      lines={lines}
      prose={{
        render: (text) => <Markdown source={text} variant="message" fill={fill} />,
        folded: (count) => t("proposals.sameLines", { count }),
      }}
    />
  );
}

/** The whole text as it reads, with what a change takes out and puts in marked where it happens. */
export function MarkedProse({ before, after, label }: { before: string; after: string; label: string }) {
  const { t } = useTranslation();
  const lines = useMemo(() => diffProse(before, after), [before, after]);
  const fill = useMemo(
    () => tableFill(blockTexts(diffBlocks(lines, 1, Number.POSITIVE_INFINITY)), (text) => parsedMarkdown(text, false)),
    [lines],
  );
  return (
    <Diff
      aria-label={label}
      addedLabel={t("skills.change.marksAdded")}
      removedLabel={t("skills.change.marksRemoved")}
      lines={lines}
      prose={{ render: (text) => <Markdown source={text} fill={fill} /> }}
    />
  );
}
