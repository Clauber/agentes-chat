import { memo, useMemo } from "react";
import { PageOfWords } from "../files/FilePreview";
import { ThumbGround, ThumbPaper } from "../files/FileThumb";
import type { PageLine } from "../files/page";

/**
 * A wiki page's picture before its title in a list, as a file's is in the Drive (ADR 0339): the page itself, small, with
 * its title and how it begins (`excerpt`). The title beside it says what it is.
 */
export const WikiThumb = memo(function WikiThumb({
  title,
  excerpt,
  size,
  radius,
}: {
  title: string;
  excerpt?: string | undefined;
  size: number;
  radius: number;
}) {
  const lines = useMemo<PageLine[]>(
    () => [{ kind: "title", text: title }, ...(excerpt ? [{ kind: "text" as const, text: excerpt }] : [])],
    [title, excerpt],
  );
  return (
    <ThumbGround tone="words" size={size} radius={radius}>
      <ThumbPaper size={size}>{(at) => <PageOfWords lines={lines} {...at} />}</ThumbPaper>
    </ThumbGround>
  );
});
