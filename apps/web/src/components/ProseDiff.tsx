import { Diff, type DiffLine, diffProse } from "@agenteschat/ui";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Markdown } from "@/lib/markdown";

/**
 * A change to words in Markdown (an agent's instructions, the workspace's context), as GitHub shows a rendered one:
 * each run of lines drawn as the Instructions tab draws them, added on green, removed on red, long unchanged runs
 * folded to the line beside each change.
 */
export function ProseDiff({ lines, label }: { lines: DiffLine[]; label: string }) {
  const { t } = useTranslation();
  return (
    <Diff
      aria-label={label}
      addedLabel={t("proposals.added")}
      removedLabel={t("proposals.removed")}
      lines={lines}
      prose={{
        render: (text) => <Markdown source={text} variant="message" />,
        folded: (count) => t("proposals.sameLines", { count }),
      }}
    />
  );
}

/** The whole text as it reads, with what a change takes out and puts in marked where it happens. */
export function MarkedProse({ before, after, label }: { before: string; after: string; label: string }) {
  const { t } = useTranslation();
  const lines = useMemo(() => diffProse(before, after), [before, after]);
  return (
    <Diff
      aria-label={label}
      addedLabel={t("skills.change.marksAdded")}
      removedLabel={t("skills.change.marksRemoved")}
      lines={lines}
      prose={{ render: (text) => <Markdown source={text} /> }}
    />
  );
}
