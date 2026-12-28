import type { DiffLine } from "@agenteschat/ui/diff";
import { useTranslation } from "react-i18next";
import { DiffView } from "@/ui";
import { MessageText } from "../chat/MessageText";

/**
 * A change to words people read, as the web draws it: Markdown blocks, what came in on green and what went on red, and a
 * long stretch nothing touched folded to the lines beside each change.
 */
export function ProseDiff({ lines }: { lines: DiffLine[] }) {
  const { t } = useTranslation();
  return (
    <DiffView
      prose
      lines={lines}
      render={(text, kind) => <MessageText body={text} small muted={kind === "del"} selectable={false} />}
      folded={(count) => t("proposals.sameLines", { count })}
    />
  );
}
