import type { LiveRun, Message } from "@agenteschat/client";
import { activityText } from "@agenteschat/client/lib/activity";
import { textOrMedia } from "@agenteschat/client/lib/media";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/ui";
import { nameInk, workingEntries } from "../chat/logic";
import { dockLine } from "../live-files/talk/dock";
import { AskRests } from "./AskGlass";
import { useDirectory, useMeId } from "./hooks";
import { agentLook } from "./logic";

/**
 * A page's glass over the conversation of what the page shows (a file's, a task's), with nothing in one's hands
 * (`dockLine`): one's own words not sent yet, what an agent is doing there, what was said and not read, else what one
 * may do; then the conversation, once something was said in it. Each page draws it in a part of its own that reads the
 * conversation, so its news never draws the page again.
 */
export function TalkRests({
  agentId,
  hint,
  short,
  writes,
  draft,
  runs,
  messages,
  count,
  unread,
  mentions,
  end,
  onWrite,
  onOpen,
}: {
  /** Whom it asks; null: it only talks about what the page shows. */
  agentId: string | null;
  /** "Ask Flor for a change", "Talk about this document"; and in less room. */
  hint: string;
  short: string;
  /** I may write there. */
  writes: boolean;
  /** The words left in the glass, or in the conversation's own field. */
  draft: string;
  runs: LiveRun[];
  messages: Message[];
  /** What was said there, as the page was last read: the conversation may hold more by now. */
  count: number;
  unread: number;
  mentions: number;
  end?: ReactNode;
  onWrite: () => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { colors, scheme } = useTheme();
  const meId = useMeId();
  const dir = useDirectory();
  const line = useMemo(() => {
    const entries = workingEntries(runs, [], (id) => dir.anyAgent(id)?.name ?? "");
    const worker = entries.find((e) => e.type === "agent");
    const said = unread > 0 ? messages.findLast((m) => !m.deleted && m.author.id !== meId) : undefined;
    return dockLine({
      draft,
      working: worker ? { agentId: worker.id, text: activityText(t, entries) } : null,
      unread: said ? { name: dir.nameOf(said.author), text: textOrMedia(t, said.body, said.meta) } : null,
    });
  }, [draft, runs, unread, messages, meId, dir, t]);
  const words = line.kind === "hint" ? hint : line.text;
  const color =
    line.kind === "working"
      ? nameInk(agentLook(dir.anyAgent(line.agentId)).color, scheme === "dark")
      : line.kind === "hint"
        ? colors.muted
        : colors.ink;
  const reads = line.kind === "unread" || !writes;
  return (
    <AskRests
      agentId={line.kind === "working" ? line.agentId : agentId}
      works={line.kind === "working"}
      words={words}
      short={line.kind === "hint" ? short : words}
      strong={line.kind === "unread" || line.kind === "working"}
      color={color}
      said={line.kind === "draft" ? `${t("mobile.chats.draft")} ${words}` : words}
      reads={reads}
      onPress={reads ? onOpen : onWrite}
      talk={{ count: Math.max(count, messages.length), mentions, onOpen }}
      end={end}
    />
  );
}
